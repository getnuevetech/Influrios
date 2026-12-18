/**
 * Subscriptions on any gateway, in either of two modes chosen per gateway by admin:
 *   - gateway: the gateway's own subscription service keeps the payment method and renews by itself;
 *   - pay_link: no card is saved anywhere. Influrios opens the gateway's payment page for each period and
 *     sends the subscriber a link a week before renewal; an unpaid period ends the plan after a short grace.
 * Every paid period is split the same way on every gateway: the amount before tax goes to the Subscription
 * account and the tax to the Tax account. Nothing here names a gateway; providers.ts maps a gateway code to
 * its operations.
 */
import { prisma } from "@/lib/db";

export type BillingInterval = "month" | "year";

/** Days before the period end that the renewal payment page is opened and sent. */
export const RENEWAL_LINK_DAYS = 7;
/** Days after the period end that an unpaid plan stays usable (shown as payment due) before it ends. */
export const RENEWAL_GRACE_DAYS = 3;

const DAY = 24 * 60 * 60 * 1000;

/** The same day of the next month or year, clamped to the month's last day (Jan 31 → Feb 28/29). */
export function addInterval(start: Date, interval: BillingInterval) {
  const next = new Date(start.getTime());
  const day = next.getUTCDate();
  next.setUTCDate(1);
  if (interval === "year") next.setUTCFullYear(next.getUTCFullYear() + 1);
  else next.setUTCMonth(next.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

/** What the payer is charged for one period: the price with extras, tax, and the passed-on gateway fee (not taxed). */
export function chargeTotalCents(charge: { amountCents: number; taxCents: number; feeCents?: number | null }) {
  return charge.amountCents + charge.taxCents + Math.max(0, charge.feeCents ?? 0);
}

/** Renewal tax at the same rate as the first period, on the full price (a first-period code does not repeat). */
export function renewalTaxCents(input: { chargedCents: number; taxCents: number; baseCents: number }) {
  if (input.chargedCents <= 0 || input.taxCents <= 0) return 0;
  return Math.round((input.taxCents * input.baseCents) / input.chargedCents);
}

export type PaidChargeSplit = {
  /** The charge or invoice the money came from; also the idempotency reference for both transfers. */
  ref: string;
  /** To the Subscription account. */
  netCents: number;
  /** Named extras to the Operations account (Pricing table). The passed-on fee is in neither and stays. */
  operationsCents?: number;
  taxCents: number;
  currency: string;
  details: Record<string, unknown>;
};

export type SubscriptionGatewayOps = {
  /** Open (or reuse) the gateway's hosted page for one charge: amount before tax plus tax. */
  openChargePage(charge: {
    id: string;
    checkoutRef: string;
    totalCents: number;
    currency: string;
    title: string;
    email: string;
  }): Promise<{ ok: true; ref: string; url: string } | { ok: false; error: string }>;
  /** Amount before tax to Subscription, tax to Tax. Safe to call again. */
  splitPaid(split: PaidChargeSplit): Promise<{ ok: true } | { ok: false; error: string }>;
};

async function opsFor(gateway: string) {
  const { subscriptionGatewayOps } = await import("@/lib/providers");
  const ops = await subscriptionGatewayOps(gateway);
  if (!ops) throw new Error("This gateway does not take subscriptions. Nothing was charged.");
  return ops;
}

async function planName(sku: string) {
  const { getProduct } = await import("@/lib/billing");
  const product = getProduct(sku);
  if (product) return product.name;
  const plan = await prisma.entitlementPlan.findUnique({ where: { code: sku }, select: { name: true } });
  return plan?.name ?? sku;
}

/**
 * First period of a pay-link subscription. Stores the charge, then opens the gateway's page. The plan
 * starts only when the gateway reports the payment.
 */
export async function startPayLinkSubscription(input: {
  gateway: string;
  userId: string;
  email: string;
  creatorSlug?: string;
  sku: string;
  interval: BillingInterval;
  /** The plan price per period, before any first-period code. */
  baseCents: number;
  /** What this first period costs before tax (the base less any code). */
  amountCents: number;
  taxCents: number;
  /** Pricing table: the passed-on gateway fee per period (added after tax) and the part of amountCents for Operations. */
  feeCents?: number;
  opsCents?: number;
  currency: string;
  discountCode?: string;
  /** Runs after the charge is stored and before the page opens (e.g. reserve a code use); an error stops it. */
  beforeOpen?: (chargeId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const ops = await opsFor(input.gateway);
  const now = new Date();
  // Only the page for the plan chosen last can be paid: an earlier unpaid page (e.g. for another plan) is
  // closed. A payment that still lands on a closed page is kept for a refund and changes no plan.
  await prisma.subscriptionCharge.updateMany({ where: { userId: input.userId, kind: "first", status: "open" }, data: { status: "cancelled" } });
  const charge = await prisma.subscriptionCharge.create({
    data: {
      userId: input.userId,
      creatorSlug: input.creatorSlug ?? "",
      gateway: input.gateway,
      kind: "first",
      sku: input.sku,
      billingInterval: input.interval,
      amountCents: input.amountCents,
      taxCents: input.taxCents,
      feeCents: Math.max(0, input.feeCents ?? 0),
      opsCents: Math.max(0, input.opsCents ?? 0),
      baseCents: input.baseCents,
      currency: input.currency,
      periodStart: now,
      periodEnd: addInterval(now, input.interval),
      discountCode: input.discountCode ?? "",
    },
  });
  if (input.beforeOpen) {
    const ready = await input.beforeOpen(charge.id);
    if (!ready.ok) {
      await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { status: "cancelled" } });
      return ready;
    }
  }
  const opened = await ops.openChargePage({
    id: charge.id,
    checkoutRef: "",
    totalCents: chargeTotalCents({ amountCents: input.amountCents, taxCents: input.taxCents, feeCents: input.feeCents }),
    currency: input.currency,
    title: `Influrios ${await planName(input.sku)} (${input.interval === "year" ? "yearly" : "monthly"})`,
    email: input.email,
  });
  if (!opened.ok) {
    await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { status: "cancelled" } });
    return opened;
  }
  await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { checkoutRef: opened.ref, url: opened.url } });
  return { ok: true as const, chargeId: charge.id, url: opened.url, baseCents: input.baseCents };
}

/** The payment page for an open charge, reopened when the gateway's page has expired. Only its subscriber may open it. */
export async function payChargePage(input: { chargeId: string; userId: string }) {
  const charge = await prisma.subscriptionCharge.findUnique({ where: { id: input.chargeId } });
  if (!charge || charge.userId !== input.userId) return { ok: false as const, error: "This payment link is not yours." };
  if (charge.status === "paid") return { ok: false as const, error: "This period is already paid." };
  if (charge.status !== "open") return { ok: false as const, error: "This payment link has expired. Choose a plan again from Billing & plan." };
  const user = await prisma.user.findUnique({ where: { id: charge.userId }, select: { email: true } });
  const ops = await opsFor(charge.gateway);
  const opened = await ops.openChargePage({
    id: charge.id,
    checkoutRef: charge.checkoutRef,
    totalCents: chargeTotalCents(charge),
    currency: charge.currency,
    title: `Influrios ${await planName(charge.sku)} (${charge.billingInterval === "year" ? "yearly" : "monthly"})`,
    email: user?.email ?? "",
  });
  if (!opened.ok) return opened;
  if (opened.ref !== charge.checkoutRef) {
    await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { checkoutRef: opened.ref, url: opened.url } });
  }
  return { ok: true as const, url: opened.url };
}

async function applyBusinessPlan(sku: string, userId: string) {
  const { getProduct } = await import("@/lib/billing");
  const product = getProduct(sku);
  const plan = product ? null : await prisma.entitlementPlan.findUnique({ where: { code: sku }, select: { audience: true, code: true } });
  const businessPlan = product?.businessPlan ?? (plan?.audience === "business" ? plan.code : undefined);
  if (!businessPlan) return;
  const { getWorkspace, setBusinessPlan } = await import("@/lib/business");
  const workspace = await getWorkspace(userId);
  await setBusinessPlan(businessPlan, workspace.businessId);
}

type ChargeRow = NonNullable<Awaited<ReturnType<typeof prisma.subscriptionCharge.findUnique>>>;

/** The plan side of a paid charge: start the plan, move its period on, or switch it to another plan. */
async function applyPaidCharge(charge: ChargeRow, paidAt: Date) {
  const { applyPlanOnce } = await import("@/lib/webhook-idempotency");
  // One plan event per charge, whichever confirmation (webhook or return page) gets here first.
  const eventId = `charge_${charge.id}`;
  if (charge.kind === "first") {
    const baseCents = charge.baseCents || charge.amountCents;
    const periodEnd = addInterval(paidAt, charge.billingInterval === "year" ? "year" : "month");
    const externalId = `paylink_${charge.id}`;
    await applyPlanOnce({
      provider: charge.gateway,
      eventId,
      eventType: "subscription.active",
      sku: charge.sku,
      userId: charge.userId,
      creatorSlug: charge.creatorSlug || null,
      externalId,
      billingInterval: charge.billingInterval === "year" ? "year" : "month",
      currentPeriodStart: paidAt,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: false,
    });
    const state = await prisma.subscriptionState.update({
      where: { provider_externalId: { provider: charge.gateway, externalId } },
      data: {
        billingMode: "pay_link",
        amountCents: baseCents,
        taxCents: renewalTaxCents({ chargedCents: charge.amountCents, taxCents: charge.taxCents, baseCents }),
        feeCents: charge.feeCents,
        opsCents: charge.opsCents,
        currency: charge.currency,
      },
    });
    await prisma.subscriptionCharge.update({
      where: { id: charge.id },
      data: { subscriptionId: state.id, periodStart: paidAt, periodEnd },
    });
    return;
  }
  const state = charge.subscriptionId ? await prisma.subscriptionState.findUnique({ where: { id: charge.subscriptionId } }) : null;
  if (!state) throw new Error("The subscription for this charge is missing.");
  if (charge.kind === "change") {
    // An upgrade paid now: the new plan starts today with a fresh period; the unused part of the old one was credited.
    const interval = charge.billingInterval === "year" ? "year" : "month";
    const periodEnd = addInterval(paidAt, interval);
    const baseCents = charge.baseCents || charge.amountCents;
    await applyPlanOnce({
      provider: state.provider,
      eventId,
      eventType: "subscription.active",
      sku: charge.sku,
      userId: state.userId,
      creatorSlug: state.creatorSlug,
      externalId: state.externalId,
      billingInterval: interval,
      currentPeriodStart: paidAt,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: false,
    });
    await prisma.subscriptionState.update({
      where: { id: state.id },
      data: {
        sku: charge.sku,
        billingInterval: interval,
        amountCents: baseCents,
        taxCents: renewalTaxCents({ chargedCents: charge.amountCents, taxCents: charge.taxCents, baseCents }),
        pendingInterval: "",
        pendingPriceId: "",
        pendingEffectiveAt: null,
      },
    });
    // The old plan's renewal link no longer applies.
    await prisma.subscriptionCharge.updateMany({ where: { subscriptionId: state.id, kind: "renewal", status: "open" }, data: { status: "cancelled" } });
    await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { periodStart: paidAt, periodEnd } });
    return;
  }
  const switching = Boolean(charge.sku && charge.sku !== state.sku) || charge.billingInterval !== state.billingInterval;
  await applyPlanOnce({
    provider: state.provider,
    eventId,
    eventType: switching ? "subscription.active" : "subscription.renewed",
    sku: charge.sku || state.sku,
    userId: state.userId,
    creatorSlug: state.creatorSlug,
    externalId: state.externalId,
    billingInterval: charge.billingInterval === "year" ? "year" : "month",
    currentPeriodStart: charge.periodStart,
    currentPeriodEnd: charge.periodEnd,
  });
  if (switching) {
    // A change scheduled for this renewal (a downgrade or a switch to annual) takes effect with it.
    await prisma.subscriptionState.update({
      where: { id: state.id },
      data: {
        sku: charge.sku,
        billingInterval: charge.billingInterval === "year" ? "year" : "month",
        amountCents: charge.baseCents || charge.amountCents,
        taxCents: charge.taxCents,
        pendingInterval: "",
        pendingPriceId: "",
        pendingEffectiveAt: null,
      },
    });
  }
  await prisma.accountNotice
    .updateMany({ where: { userId: charge.userId, kind: "subscription_renewal", sourceId: charge.id }, data: { readAt: new Date() } })
    .catch(() => undefined);
}

/**
 * The gateway reported a charge paid. Checked against the charge (amount with tax, currency), then the
 * plan starts or its period moves on, and the money is split to Subscription and Tax.
 */
export async function chargePaid(input: { chargeId: string; eventId: string; paymentId: string; totalCents: number; currency: string; paidAt?: Date }) {
  const charge = await prisma.subscriptionCharge.findUnique({ where: { id: input.chargeId } });
  if (!charge) return { ok: false as const, result: "unknown_charge" };
  if (chargeTotalCents(charge) !== input.totalCents || charge.currency.toUpperCase() !== input.currency.toUpperCase()) {
    await prisma.auditLog
      .create({ data: { actor: charge.gateway, action: "subscription_payment_mismatch", objectType: "SubscriptionCharge", objectId: charge.id, after: input as never } })
      .catch(() => undefined);
    return { ok: false as const, result: "mismatch" };
  }
  if (charge.status === "paid") {
    await splitCharge(charge.id).catch(() => undefined);
    return { ok: true as const, result: "duplicate" };
  }
  if (charge.status !== "open") {
    // Paid after the link was closed (the plan had already ended): keep the money traceable for a refund.
    await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { status: "paid", paymentId: input.paymentId, paidAt: input.paidAt ?? new Date() } });
    await prisma.auditLog
      .create({ data: { actor: charge.gateway, action: "subscription_paid_after_close", objectType: "SubscriptionCharge", objectId: charge.id, after: { paymentId: input.paymentId } } })
      .catch(() => undefined);
    await splitCharge(charge.id).catch(() => undefined);
    return { ok: true as const, result: "paid_after_close" };
  }
  const paidAt = input.paidAt ?? new Date();
  // Claim the charge first: the webhook and the return-page confirmation can arrive together.
  const claimed = await prisma.subscriptionCharge.updateMany({
    where: { id: charge.id, status: "open" },
    data: { status: "paid", paymentId: input.paymentId, paidAt },
  });
  if (claimed.count === 0) return { ok: true as const, result: "duplicate" };
  try {
    await applyPaidCharge(charge, paidAt);
  } catch (error) {
    // Nothing applied: reopen so the webhook retry or the hourly confirmation applies it.
    await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { status: "open", paidAt: null } }).catch(() => undefined);
    throw error;
  }
  await applyBusinessPlan(charge.sku, charge.userId).catch(() => undefined);
  if (charge.discountCode) {
    const { consumeDiscountReservation } = await import("@/lib/discount-store");
    await consumeDiscountReservation({ idempotencyKey: `subscription:${charge.id}`, settlementId: input.paymentId || charge.id, providerConfirmed: true }).catch(() => null);
  }
  await splitCharge(charge.id).catch(() => undefined);
  const settled = await prisma.subscriptionCharge.findUnique({ where: { id: charge.id }, select: { periodStart: true, periodEnd: true } });
  const { sendPlanReceipt } = await import("@/lib/plan-receipts");
  await sendPlanReceipt({
    userId: charge.userId,
    sku: charge.sku,
    reference: input.paymentId || charge.id,
    totalCents: chargeTotalCents(charge),
    currency: charge.currency,
    periodStart: settled?.periodStart ?? charge.periodStart,
    periodEnd: settled?.periodEnd ?? charge.periodEnd,
  }).catch(() => undefined);
  return { ok: true as const, result: charge.kind === "first" ? "started" : charge.kind === "change" ? "changed" : "renewed" };
}

/** Subscription and Tax transfers for one paid charge, with the tax details on the movement. */
export async function splitCharge(chargeId: string) {
  const charge = await prisma.subscriptionCharge.findUnique({ where: { id: chargeId } });
  if (!charge || charge.status !== "paid") return { ok: false as const, error: "Not a paid charge." };
  const ops = await opsFor(charge.gateway);
  const { subscriptionShares } = await import("@/lib/pricing/subscription");
  // The fee was collected on top of amountCents, so it is not in it; only the Operations extras come out.
  const shares = subscriptionShares({ netCents: charge.amountCents, opsCents: charge.opsCents, feeCents: 0 });
  return ops.splitPaid({
    ref: `charge_${charge.id}`,
    netCents: shares.subscriptionCents,
    operationsCents: shares.operationsCents,
    taxCents: charge.taxCents,
    currency: charge.currency,
    details: {
      taxType: "subscription_tax",
      liableParty: "subscriber",
      chargeId: charge.id,
      paymentId: charge.paymentId,
      sku: charge.sku,
      period: `${charge.periodStart.toISOString().slice(0, 10)} to ${charge.periodEnd.toISOString().slice(0, 10)}`,
      taxableBaseCents: charge.amountCents,
      taxCents: charge.taxCents,
      rateBps: charge.amountCents > 0 ? Math.round((charge.taxCents * 10_000) / charge.amountCents) : null,
    },
  });
}

async function remind(input: { userId: string; chargeId: string; planName: string; dueOn: Date; totalCents: number; currency: string }) {
  const { getAppOrigin } = await import("@/lib/billing");
  const href = `/billing/pay/${input.chargeId}`;
  const due = input.dueOn.toISOString().slice(0, 10);
  const money = `${(input.totalCents / 100).toFixed(2)} ${input.currency}`;
  const created = await prisma.accountNotice
    .upsert({
      where: { userId_kind_sourceId: { userId: input.userId, kind: "subscription_renewal", sourceId: input.chargeId } },
      create: {
        userId: input.userId,
        kind: "subscription_renewal",
        sourceId: input.chargeId,
        title: `Renew your ${input.planName} plan by ${due}`,
        detail: `Pay ${money} to keep your plan. No card is saved, so the plan ends if this period is not paid.`,
        href,
      },
      update: {},
    })
    .catch(() => null);
  if (!created) return;
  const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { email: true } });
  if (!user?.email) return;
  const { emailPreference } = await import("@/lib/email-live");
  const preference = await emailPreference(user.email).catch(() => ({ billing: true }));
  if (!preference.billing) return;
  const { sendMail } = await import("@/lib/mail");
  const link = `${getAppOrigin()}${href}`;
  await sendMail({
    to: user.email,
    subject: `Renew your Influrios ${input.planName} plan by ${due}`,
    text: `Your ${input.planName} plan renews on ${due}. Pay ${money} here to keep it: ${link}\n\nInflurios does not save your card, so the plan ends a few days after ${due} if this period is not paid.`,
  }).catch(() => undefined);
}

/**
 * Hourly. Opens next period's charge a week before a pay-link period ends and sends the link; marks a
 * period that ended unpaid as payment due; ends the plan once the grace days pass (or at the period end
 * when renewal was turned off).
 */
export async function runPayLinkRenewals(now = new Date()) {
  const { applyPlanOnce } = await import("@/lib/webhook-idempotency");
  const rows = await prisma.subscriptionState.findMany({
    where: { billingMode: "pay_link", status: { in: ["active", "past_due"] }, currentPeriodEnd: { not: null } },
  });
  let opened = 0;
  let ended = 0;
  for (const state of rows) {
    const end = state.currentPeriodEnd!;
    const lapse = async (reason: string) => {
      await applyPlanOnce({
        provider: state.provider,
        eventId: `lapse_${state.id}_${end.toISOString()}`,
        eventType: "subscription.lapsed",
        sku: state.sku,
        userId: state.userId,
        creatorSlug: state.creatorSlug,
        externalId: state.externalId,
      });
      await prisma.subscriptionCharge.updateMany({ where: { subscriptionId: state.id, status: "open" }, data: { status: "expired" } });
      await prisma.auditLog
        .create({ data: { actor: "system", action: "subscription_ended", objectType: "SubscriptionState", objectId: state.id, after: { reason, periodEnd: end.toISOString() } } })
        .catch(() => undefined);
      ended += 1;
    };
    if (state.cancelAtPeriodEnd) {
      if (end.getTime() <= now.getTime()) await lapse("renewal turned off");
      continue;
    }
    if (end.getTime() + RENEWAL_GRACE_DAYS * DAY <= now.getTime()) {
      await lapse("renewal not paid");
      continue;
    }
    if (end.getTime() <= now.getTime() && state.status === "active") {
      await applyPlanOnce({
        provider: state.provider,
        eventId: `due_${state.id}_${end.toISOString()}`,
        eventType: "subscription.unpaid",
        sku: state.sku,
        userId: state.userId,
        creatorSlug: state.creatorSlug,
        externalId: state.externalId,
      });
    }
    if (end.getTime() - RENEWAL_LINK_DAYS * DAY > now.getTime() || !state.userId) continue;
    const existing = await prisma.subscriptionCharge.findUnique({
      where: { subscriptionId_kind_periodStart: { subscriptionId: state.id, kind: "renewal", periodStart: end } },
    });
    const next = existing ? null : await renewalTerms(state);
    const charge =
      existing ??
      (next
        ? await prisma.subscriptionCharge
            .create({
              data: {
                subscriptionId: state.id,
                userId: state.userId,
                creatorSlug: state.creatorSlug ?? "",
                gateway: state.provider,
                kind: "renewal",
                sku: next.sku,
                billingInterval: next.interval,
                amountCents: next.amountCents,
                taxCents: next.taxCents,
                feeCents: next.feeCents,
                opsCents: next.opsCents,
                baseCents: next.amountCents,
                currency: state.currency,
                periodStart: end,
                periodEnd: addInterval(end, next.interval),
              },
            })
            .catch(() => null)
        : null);
    if (!charge || charge.status !== "open") continue;
    if (!existing) opened += 1;
    await remind({
      userId: state.userId,
      chargeId: charge.id,
      planName: await planName(state.sku),
      dueOn: end,
      totalCents: chargeTotalCents(charge),
      currency: charge.currency,
    });
  }
  return { checked: rows.length, opened, ended };
}

/** A pay-link change waiting for the next renewal: the plan code is kept in pendingPriceId with a "plan:" prefix. */
export const PAY_LINK_PENDING_PREFIX = "plan:";

export function pendingPayLinkPlan(state: { pendingPriceId: string; pendingInterval: string }) {
  if (!state.pendingPriceId.startsWith(PAY_LINK_PENDING_PREFIX)) return null;
  const sku = state.pendingPriceId.slice(PAY_LINK_PENDING_PREFIX.length);
  if (!sku) return null;
  return { sku, interval: (state.pendingInterval === "year" ? "year" : "month") as BillingInterval };
}

/** Tax for a new price at the same rate the subscriber already pays. */
export function sameRateTaxCents(input: { currentAmountCents: number; currentTaxCents: number; nextAmountCents: number }) {
  if (input.currentAmountCents <= 0 || input.currentTaxCents <= 0) return 0;
  return Math.round((input.currentTaxCents * input.nextAmountCents) / input.currentAmountCents);
}

/** What the next renewal charges: the current plan, or the plan scheduled for this renewal. */
async function renewalTerms(state: { sku: string; billingInterval: string; amountCents: number; taxCents: number; feeCents: number; opsCents: number; pendingPriceId: string; pendingInterval: string }) {
  const current = { sku: state.sku, interval: (state.billingInterval === "year" ? "year" : "month") as BillingInterval, amountCents: state.amountCents, taxCents: state.taxCents, feeCents: state.feeCents, opsCents: state.opsCents };
  const pending = pendingPayLinkPlan(state);
  if (!pending) return current;
  const { recurringOfferFor } = await import("@/lib/billing");
  const offer = await recurringOfferFor(pending.sku, pending.interval).catch(() => null);
  if (!offer?.ok) return current;
  return {
    sku: pending.sku,
    interval: pending.interval,
    amountCents: offer.offer.amountCents,
    taxCents: sameRateTaxCents({ currentAmountCents: state.amountCents, currentTaxCents: state.taxCents, nextAmountCents: offer.offer.amountCents }),
    // A switch to another plan renews at that plan's own price.
    feeCents: 0,
    opsCents: 0,
  };
}

/**
 * Proration for a pay-link plan change. The unused part of the paid period is credited against the new
 * plan's full price, and the new plan starts today with a fresh period. When the credit covers the new
 * price (a downgrade), nothing is charged now and the change waits for the next renewal instead.
 */
export function payLinkChangeQuote(input: {
  paidCents: number;
  periodStart: Date | null;
  periodEnd: Date | null;
  targetCents: number;
  now: Date;
}) {
  let creditCents = 0;
  if (input.periodStart && input.periodEnd && input.paidCents > 0) {
    const total = input.periodEnd.getTime() - input.periodStart.getTime();
    const left = input.periodEnd.getTime() - input.now.getTime();
    if (total > 0 && left > 0) creditCents = Math.min(input.paidCents, Math.round((input.paidCents * left) / total));
  }
  const dueCents = input.targetCents - creditCents;
  if (dueCents <= 0) return { kind: "at_renewal" as const, creditCents, dueCents: 0 };
  return { kind: "now" as const, creditCents, dueCents };
}

/**
 * Upgrade a pay-link subscription now: a "change" charge for the new price less the unused credit, on the
 * subscription's own gateway. The plan switches only when the gateway reports the payment.
 */
export async function startPayLinkChange(input: {
  subscriptionId: string;
  email: string;
  sku: string;
  interval: BillingInterval;
  /** The new plan's price per period before tax. */
  baseCents: number;
  /** Due now before tax: the new price less the credit. */
  amountCents: number;
  taxCents: number;
}) {
  const state = await prisma.subscriptionState.findUnique({ where: { id: input.subscriptionId } });
  if (!state?.userId) return { ok: false as const, error: "Resolve the subscription reference before changing it. Nothing was changed." };
  const ops = await opsFor(state.provider);
  const now = new Date();
  // One open change at a time: an earlier unpaid change page is closed.
  await prisma.subscriptionCharge.updateMany({ where: { subscriptionId: state.id, kind: "change", status: "open" }, data: { status: "cancelled" } });
  const charge = await prisma.subscriptionCharge.create({
    data: {
      subscriptionId: state.id,
      userId: state.userId,
      creatorSlug: state.creatorSlug ?? "",
      gateway: state.provider,
      kind: "change",
      sku: input.sku,
      billingInterval: input.interval,
      amountCents: input.amountCents,
      taxCents: input.taxCents,
      baseCents: input.baseCents,
      currency: state.currency || "USD",
      periodStart: now,
      periodEnd: addInterval(now, input.interval),
    },
  });
  const opened = await ops.openChargePage({
    id: charge.id,
    checkoutRef: "",
    totalCents: input.amountCents + input.taxCents,
    currency: charge.currency,
    title: `Influrios ${await planName(input.sku)} (${input.interval === "year" ? "yearly" : "monthly"}), change from ${await planName(state.sku)}`,
    email: input.email,
  });
  if (!opened.ok) {
    await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { status: "cancelled" } });
    return opened;
  }
  await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { checkoutRef: opened.ref, url: opened.url } });
  return { ok: true as const, chargeId: charge.id, url: opened.url };
}

/** Schedule a pay-link change for the next renewal (a downgrade, or the same plan switching to annual). */
export async function schedulePayLinkChange(input: { subscriptionId: string; sku: string; interval: BillingInterval }) {
  const state = await prisma.subscriptionState.findUnique({ where: { id: input.subscriptionId } });
  if (!state?.currentPeriodEnd) return { ok: false as const, error: "Resolve the subscription reference before changing it. Nothing was changed." };
  await prisma.subscriptionState.update({
    where: { id: state.id },
    data: { pendingPriceId: `${PAY_LINK_PENDING_PREFIX}${input.sku}`, pendingInterval: input.interval, pendingEffectiveAt: state.currentPeriodEnd },
  });
  await refreshOpenRenewal(state.id);
  return { ok: true as const, effectiveAt: state.currentPeriodEnd };
}

/** Clear a scheduled pay-link change; the renewal goes back to the current plan. */
export async function clearPayLinkChange(subscriptionId: string) {
  await prisma.subscriptionState.update({ where: { id: subscriptionId }, data: { pendingPriceId: "", pendingInterval: "", pendingEffectiveAt: null } });
  await refreshOpenRenewal(subscriptionId);
}

/** A renewal link already sent is re-priced to the plan that will renew; its old payment page is dropped. */
async function refreshOpenRenewal(subscriptionId: string) {
  const state = await prisma.subscriptionState.findUnique({ where: { id: subscriptionId } });
  if (!state?.currentPeriodEnd) return;
  const open = await prisma.subscriptionCharge.findUnique({
    where: { subscriptionId_kind_periodStart: { subscriptionId: state.id, kind: "renewal", periodStart: state.currentPeriodEnd } },
  });
  if (!open || open.status !== "open") return;
  const next = await renewalTerms(state);
  await prisma.subscriptionCharge.update({
    where: { id: open.id },
    data: {
      sku: next.sku,
      billingInterval: next.interval,
      amountCents: next.amountCents,
      taxCents: next.taxCents,
      feeCents: next.feeCents,
      opsCents: next.opsCents,
      baseCents: next.amountCents,
      periodEnd: addInterval(state.currentPeriodEnd, next.interval),
      checkoutRef: "",
      url: "",
    },
  });
}

/** Pay-link renewal on or off. Off: no further link is sent and the plan ends at the period end. */
export async function setPayLinkRenewal(input: { subscriptionId: string; renew: boolean }) {
  await prisma.subscriptionState.update({ where: { id: input.subscriptionId }, data: { cancelAtPeriodEnd: !input.renew } });
  await prisma.subscriptionCharge.updateMany({
    where: { subscriptionId: input.subscriptionId, kind: "renewal", status: input.renew ? "cancelled" : "open" },
    data: { status: input.renew ? "open" : "cancelled" },
  });
  return { ok: true as const };
}
