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

/** Renewal tax at the same rate as the first period, on the full price (a first-period code does not repeat). */
export function renewalTaxCents(input: { chargedCents: number; taxCents: number; baseCents: number }) {
  if (input.chargedCents <= 0 || input.taxCents <= 0) return 0;
  return Math.round((input.taxCents * input.baseCents) / input.chargedCents);
}

export type PaidChargeSplit = {
  /** The charge or invoice the money came from; also the idempotency reference for both transfers. */
  ref: string;
  netCents: number;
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
  currency: string;
  discountCode?: string;
  /** Runs after the charge is stored and before the page opens (e.g. reserve a code use); an error stops it. */
  beforeOpen?: (chargeId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const ops = await opsFor(input.gateway);
  const now = new Date();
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
    totalCents: input.amountCents + input.taxCents,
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
    totalCents: charge.amountCents + charge.taxCents,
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

/**
 * The gateway reported a charge paid. Checked against the charge (amount with tax, currency), then the
 * plan starts or its period moves on, and the money is split to Subscription and Tax.
 */
export async function chargePaid(input: { chargeId: string; eventId: string; paymentId: string; totalCents: number; currency: string; paidAt?: Date }) {
  const charge = await prisma.subscriptionCharge.findUnique({ where: { id: input.chargeId } });
  if (!charge) return { ok: false as const, result: "unknown_charge" };
  if (charge.amountCents + charge.taxCents !== input.totalCents || charge.currency.toUpperCase() !== input.currency.toUpperCase()) {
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
  const { applyPlanOnce } = await import("@/lib/webhook-idempotency");
  if (charge.kind === "first") {
    const baseCents = charge.baseCents || charge.amountCents;
    const periodEnd = addInterval(paidAt, charge.billingInterval === "year" ? "year" : "month");
    const externalId = `paylink_${charge.id}`;
    await applyPlanOnce({
      provider: charge.gateway,
      eventId: input.eventId,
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
        currency: charge.currency,
      },
    });
    await prisma.subscriptionCharge.update({
      where: { id: charge.id },
      data: { status: "paid", paymentId: input.paymentId, paidAt, subscriptionId: state.id, periodStart: paidAt, periodEnd },
    });
  } else {
    const state = charge.subscriptionId ? await prisma.subscriptionState.findUnique({ where: { id: charge.subscriptionId } }) : null;
    if (!state) return { ok: false as const, result: "unknown_subscription" };
    await applyPlanOnce({
      provider: state.provider,
      eventId: input.eventId,
      eventType: "subscription.renewed",
      sku: state.sku,
      userId: state.userId,
      creatorSlug: state.creatorSlug,
      externalId: state.externalId,
      billingInterval: state.billingInterval === "year" ? "year" : "month",
      currentPeriodStart: charge.periodStart,
      currentPeriodEnd: charge.periodEnd,
    });
    await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { status: "paid", paymentId: input.paymentId, paidAt } });
    await prisma.accountNotice
      .updateMany({ where: { userId: charge.userId, kind: "subscription_renewal", sourceId: charge.id }, data: { readAt: new Date() } })
      .catch(() => undefined);
  }
  await applyBusinessPlan(charge.sku, charge.userId).catch(() => undefined);
  if (charge.discountCode) {
    const { consumeDiscountReservation } = await import("@/lib/discount-store");
    await consumeDiscountReservation({ idempotencyKey: `subscription:${charge.id}`, settlementId: input.paymentId || charge.id, providerConfirmed: true }).catch(() => null);
  }
  await splitCharge(charge.id).catch(() => undefined);
  return { ok: true as const, result: charge.kind === "first" ? "started" : "renewed" };
}

/** Subscription and Tax transfers for one paid charge, with the tax details on the movement. */
export async function splitCharge(chargeId: string) {
  const charge = await prisma.subscriptionCharge.findUnique({ where: { id: chargeId } });
  if (!charge || charge.status !== "paid") return { ok: false as const, error: "Not a paid charge." };
  const ops = await opsFor(charge.gateway);
  return ops.splitPaid({
    ref: `charge_${charge.id}`,
    netCents: charge.amountCents,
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
    const interval: BillingInterval = state.billingInterval === "year" ? "year" : "month";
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
    const charge =
      existing ??
      (await prisma.subscriptionCharge
        .create({
          data: {
            subscriptionId: state.id,
            userId: state.userId,
            creatorSlug: state.creatorSlug ?? "",
            gateway: state.provider,
            kind: "renewal",
            sku: state.sku,
            billingInterval: interval,
            amountCents: state.amountCents,
            taxCents: state.taxCents,
            baseCents: state.amountCents,
            currency: state.currency,
            periodStart: end,
            periodEnd: addInterval(end, interval),
          },
        })
        .catch(() => null));
    if (!charge || charge.status !== "open") continue;
    if (!existing) opened += 1;
    await remind({
      userId: state.userId,
      chargeId: charge.id,
      planName: await planName(state.sku),
      dueOn: end,
      totalCents: charge.amountCents + charge.taxCents,
      currency: charge.currency,
    });
  }
  return { checked: rows.length, opened, ended };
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
