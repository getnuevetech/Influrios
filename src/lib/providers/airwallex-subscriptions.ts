/**
 * Subscriptions on Airwallex, in the mode admin chose for Airwallex:
 *   - pay_link (default): a hosted payment page per period; no card or payment consent is saved;
 *   - gateway: Airwallex Billing keeps the payment method and renews by itself.
 * Every paid period (a pay-link charge or an Airwallex invoice) is split from the main wallet: the amount
 * before tax to the Subscription account and the tax to the Tax account.
 */
import { prisma } from "@/lib/db";
import { getAppOrigin } from "@/lib/billing";
import { platformAccountId } from "@/lib/platform-accounts";
import type { PaidChargeSplit, SubscriptionGatewayOps } from "@/lib/subscription-charges";
import {
  airwallexToken,
  checkoutSessionBody,
  createAirwallexBillingCustomer,
  createAirwallexCheckoutSession,
  createAirwallexProduct,
  createAirwallexRecurringPrice,
  fromAirwallexAmount,
  getAirwallexCheckoutSession,
  getAirwallexInvoice,
  captureAirwallexPaymentIntent,
  getAirwallexMainAccountId,
  getAirwallexPaymentIntent,
  getAirwallexSubscription,
  listPaidAirwallexInvoices,
  parseAirwallexBillingEvent,
  recurringPriceBody,
  setAirwallexSubscriptionRenewal,
  subscriptionCheckoutBody,
  type AirwallexSubscription,
} from "@/lib/providers/airwallex";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";
import { walletTransfer } from "@/lib/providers/airwallex-money";

async function auth() {
  const settings = await loadAirwallexConfig();
  if (!settings) return { ok: false as const, error: "Airwallex is not connected. Nothing was charged." };
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  if (!login.ok) return login;
  return { ok: true as const, baseUrl: settings.baseUrl, token: login.token, mode: settings.subscriptionMode };
}

export async function airwallexSubscriptionMode() {
  return (await loadAirwallexConfig())?.subscriptionMode ?? "pay_link";
}

// ---------- money ----------

/** Amount before tax to Subscription, tax to Tax, wallet to wallet from the main wallet. Safe to repeat. */
export async function splitAirwallexSubscriptionPayment(split: PaidChargeSplit): Promise<{ ok: true } | { ok: false; error: string }> {
  const [collection, tax] = await Promise.all([platformAccountId("airwallex", "SUBSCRIPTION"), platformAccountId("airwallex", "TAX")]);
  const problems: string[] = [];
  const key = split.ref.replace(/[^A-Za-z0-9_-]/g, "_");
  if (split.netCents > 0) {
    if (!collection) problems.push("The Airwallex Subscription account is not set.");
    else {
      const sent = await walletTransfer({
        kind: "subscription_transfer",
        fromRole: "PLATFORM",
        toRole: "SUBSCRIPTION",
        destination: collection,
        amountCents: split.netCents,
        currency: split.currency,
        subscriptionRef: split.ref,
        key: `subnet_${key}`.slice(0, 50),
        reason: "transfer_to_own_account",
        reference: `Subscription ${split.ref}`.slice(0, 140),
        details: { chargeId: split.details.chargeId, paymentId: split.details.paymentId, invoiceId: split.details.invoiceId },
      });
      if (!sent.ok) problems.push(sent.error);
    }
  }
  if ((split.operationsCents ?? 0) > 0) {
    const operations = await platformAccountId("airwallex", "OPERATIONS");
    if (!operations) problems.push("The Airwallex Operations account is not set.");
    else {
      const sent = await walletTransfer({
        kind: "fee_transfer",
        fromRole: "PLATFORM",
        toRole: "OPERATIONS",
        destination: operations,
        amountCents: split.operationsCents ?? 0,
        currency: split.currency,
        subscriptionRef: split.ref,
        key: `subops_${key}`.slice(0, 50),
        reason: "transfer_to_own_account",
        reference: `Subscription extras ${split.ref}`.slice(0, 140),
        details: { chargeId: split.details.chargeId, paymentId: split.details.paymentId, invoiceId: split.details.invoiceId },
      });
      if (!sent.ok) problems.push(sent.error);
    }
  }
  if (split.taxCents > 0) {
    if (!tax) problems.push("The Airwallex Tax account is not set.");
    else {
      const sent = await walletTransfer({
        kind: "tax_transfer",
        fromRole: "PLATFORM",
        toRole: "TAX",
        destination: tax,
        amountCents: split.taxCents,
        currency: split.currency,
        subscriptionRef: split.ref,
        key: `subtax_${key}`.slice(0, 50),
        reason: "transfer_to_own_account",
        reference: `Subscription tax ${split.ref}`.slice(0, 140),
        details: split.details,
      });
      if (!sent.ok) problems.push(sent.error);
    }
  }
  if (problems.length) {
    await prisma.auditLog
      .create({ data: { actor: "system", action: "subscription_split_incomplete", objectType: "SubscriptionPayment", objectId: split.ref, after: { problems } as never } })
      .catch(() => undefined);
    return { ok: false, error: problems.join(" ") };
  }
  return { ok: true };
}

// ---------- pay link ----------

export const airwallexSubscriptionOps: SubscriptionGatewayOps = {
  async openChargePage(charge) {
    const session = await auth();
    if (!session.ok) return session;
    if (charge.checkoutRef) {
      const read = await getAirwallexCheckoutSession({ ...session, sessionId: charge.checkoutRef });
      if (read.ok && read.status === "ACTIVE" && read.url.startsWith("https://")) return { ok: true, ref: charge.checkoutRef, url: read.url };
    }
    const attempt = await prisma.auditLog.count({ where: { action: "subscription_page_opened", objectId: charge.id } }).catch(() => 0);
    const main = await getAirwallexMainAccountId(session);
    if (!main.ok) return main;
    const origin = getAppOrigin();
    const base = checkoutSessionBody({
      holdingAccountId: main.accountId,
      requestId: `subpay_${charge.id}_${attempt + 1}`.slice(0, 64),
      fundingId: charge.id,
      amountMinor: charge.totalCents,
      currency: charge.currency,
      title: charge.title,
      successUrl: `${origin}/account?tab=billing&paid=1`,
      backUrl: `${origin}/account?tab=billing`,
    });
    const created = await createAirwallexCheckoutSession({
      ...session,
      body: {
        ...base,
        metadata: { subscriptionChargeId: charge.id },
        payment_intent_data: { merchant_order_id: `sub_${charge.id}`, descriptor: "INFLURIOS" },
      } as unknown as typeof base,
    });
    if (!created.ok) return created;
    await prisma.auditLog
      .create({ data: { actor: "system", action: "subscription_page_opened", objectType: "SubscriptionCharge", objectId: charge.id, after: { sessionId: created.sessionId } } })
      .catch(() => undefined);
    return { ok: true, ref: created.sessionId, url: created.url };
  },
  splitPaid: splitAirwallexSubscriptionPayment,
};

/**
 * Ask Airwallex whether an open pay-link charge was paid, without waiting for the webhook. The hosted
 * page returns the payer to Billing; a missed, late or unmatched webhook must not leave a paid period
 * unapplied. An authorised but uncaptured payment is captured first. Safe to repeat and to race the webhook.
 */
export async function confirmAirwallexCharge(chargeId: string) {
  const charge = await prisma.subscriptionCharge.findUnique({ where: { id: chargeId } });
  if (!charge || charge.gateway !== "airwallex") return { ok: false as const, result: "unknown_charge" };
  if (charge.status !== "open") return { ok: true as const, result: charge.status };
  if (!charge.checkoutRef) return { ok: true as const, result: "not_opened" };
  const session = await auth();
  if (!session.ok) return { ok: false as const, result: "not_connected" };
  const page = await getAirwallexCheckoutSession({ ...session, sessionId: charge.checkoutRef });
  if (!page.ok) return { ok: false as const, result: "unreadable" };
  if (!page.paymentIntentId) return { ok: true as const, result: "unpaid" };
  let intent = await getAirwallexPaymentIntent({ ...session, paymentIntentId: page.paymentIntentId });
  if (!intent.ok) return { ok: false as const, result: "unreadable" };
  const totalCents = charge.amountCents + charge.taxCents;
  if (intent.status === "REQUIRES_CAPTURE") {
    const captured = await captureAirwallexPaymentIntent({
      ...session,
      paymentIntentId: intent.id,
      amountCents: totalCents,
      currency: charge.currency,
      requestId: `subcap_${charge.id}`,
    });
    if (!captured.ok) {
      await prisma.auditLog
        .create({ data: { actor: "airwallex", action: "subscription_capture_failed", objectType: "SubscriptionCharge", objectId: charge.id, after: { paymentIntentId: intent.id, error: captured.error } } })
        .catch(() => undefined);
      return { ok: false as const, result: "capture_failed" };
    }
    intent = await getAirwallexPaymentIntent({ ...session, paymentIntentId: intent.id });
    if (!intent.ok) return { ok: false as const, result: "unreadable" };
  }
  if (intent.status !== "SUCCEEDED") return { ok: true as const, result: intent.status.toLowerCase() || "unpaid" };
  const { chargePaid } = await import("@/lib/subscription-charges");
  const paid = await chargePaid({
    chargeId: charge.id,
    eventId: `confirm_${intent.id}`,
    paymentId: intent.id,
    totalCents: intent.amountCents,
    currency: intent.currency || charge.currency,
  });
  return { ok: paid.ok, result: paid.result };
}

/** A member came back from the hosted page: confirm their open Airwallex plan charges from the last week. */
export async function confirmAirwallexChargesFor(userId: string, now = new Date()) {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const open = await prisma.subscriptionCharge.findMany({
    where: { userId, gateway: "airwallex", status: "open", checkoutRef: { not: "" }, updatedAt: { gte: since } },
    select: { id: true },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  const results: string[] = [];
  for (const row of open) results.push((await confirmAirwallexCharge(row.id).catch(() => ({ result: "error" }))).result);
  return results;
}

// ---------- Airwallex subscriptions (gateway mode) ----------

async function billingCustomer(session: { baseUrl: string; token: string }, input: { userId: string; email: string; name: string; countryCode: string; business: boolean }) {
  const saved = await prisma.gatewayCustomer.findUnique({ where: { gateway_userId: { gateway: "airwallex", userId: input.userId } } });
  if (saved) return { ok: true as const, customerId: saved.customerId };
  const created = await createAirwallexBillingCustomer({ ...session, requestId: `bcus_${input.userId}`.slice(0, 64), ...input });
  if (!created.ok) return created;
  await prisma.gatewayCustomer
    .create({ data: { gateway: "airwallex", userId: input.userId, customerId: created.customerId } })
    .catch(() => undefined);
  return created;
}

async function recurringPrice(session: { baseUrl: string; token: string }, input: { planCode: string; planName: string; interval: "month" | "year"; currency: string; amountCents: number }) {
  const where = {
    gateway_planCode_billingInterval_currency_amountCents: {
      gateway: "airwallex",
      planCode: input.planCode,
      billingInterval: input.interval,
      currency: input.currency,
      amountCents: input.amountCents,
    },
  };
  const saved = await prisma.gatewayPlanPrice.findUnique({ where });
  if (saved) return { ok: true as const, priceId: saved.priceId };
  const earlier = await prisma.gatewayPlanPrice.findFirst({ where: { gateway: "airwallex", planCode: input.planCode, productId: { not: "" } } });
  let productId = earlier?.productId ?? "";
  if (!productId) {
    const product = await createAirwallexProduct({ ...session, requestId: `prd_${input.planCode}`.slice(0, 64), name: `Influrios ${input.planName}`, planCode: input.planCode });
    if (!product.ok) return product;
    productId = product.productId;
  }
  const price = await createAirwallexRecurringPrice({
    ...session,
    body: recurringPriceBody({
      requestId: `price_${input.planCode}_${input.interval}_${input.currency}_${input.amountCents}`.slice(0, 64),
      productId,
      currency: input.currency,
      amountMinor: input.amountCents,
      interval: input.interval,
      planCode: input.planCode,
    }),
  });
  if (!price.ok) return price;
  await prisma.gatewayPlanPrice.create({ data: { ...where.gateway_planCode_billingInterval_currency_amountCents, productId, priceId: price.priceId } }).catch(() => undefined);
  return { ok: true as const, priceId: price.priceId };
}

/** Airwallex's hosted subscription page. The plan starts when Airwallex reports the subscription active. */
export async function startAirwallexGatewaySubscription(input: {
  userId: string;
  email: string;
  name: string;
  countryCode: string;
  business: boolean;
  creatorSlug?: string;
  sku: string;
  planName: string;
  interval: "month" | "year";
  amountCents: number;
  taxPercent: number;
  /** The passed-on gateway fee per period, inside amountCents and not taxed. */
  feeCents?: number;
  /** The part of amountCents that is named extras moving to Operations. */
  opsCents?: number;
  currency: string;
}) {
  const session = await auth();
  if (!session.ok) return session;
  const customer = await billingCustomer(session, input);
  if (!customer.ok) return customer;
  const price = await recurringPrice(session, { planCode: input.sku, planName: input.planName, interval: input.interval, currency: input.currency, amountCents: input.amountCents });
  if (!price.ok) return price;
  const main = await getAirwallexMainAccountId(session);
  if (!main.ok) return main;
  const origin = getAppOrigin();
  const metadata = {
    userId: input.userId,
    sku: input.sku,
    interval: input.interval,
    creatorSlug: input.creatorSlug ?? "",
    // Pricing table parts per period: the passed-on fee stays in the main wallet, extras for Operations move there.
    feeCents: String(Math.max(0, Math.round(input.feeCents ?? 0))),
    opsCents: String(Math.max(0, Math.round(input.opsCents ?? 0))),
  };
  const created = await createAirwallexCheckoutSession({
    ...session,
    body: subscriptionCheckoutBody({
      accountId: main.accountId,
      requestId: `subchk_${input.userId}_${Date.now().toString(36)}`.slice(0, 64),
      billingCustomerId: customer.customerId,
      priceId: price.priceId,
      taxPercent: input.taxPercent,
      successUrl: `${origin}/account?tab=billing&paid=1`,
      backUrl: `${origin}/account?tab=billing`,
      metadata,
    }) as never,
  });
  if (!created.ok) return created;
  return { ok: true as const, url: created.url };
}

function statusEvent(subscription: AirwallexSubscription) {
  if (subscription.status === "ACTIVE" || subscription.status === "IN_TRIAL") return "subscription.active";
  if (subscription.status === "UNPAID") return "subscription.unpaid";
  if (subscription.status === "CANCELLED") return "subscription.cancelled";
  return null;
}

async function applySubscription(eventId: string, subscription: AirwallexSubscription, fallback?: Record<string, string>) {
  const { applyPlanOnce } = await import("@/lib/webhook-idempotency");
  const existing = await prisma.subscriptionState.findUnique({ where: { provider_externalId: { provider: "airwallex", externalId: subscription.id } } });
  const meta = { ...(fallback ?? {}), ...subscription.metadata };
  const userId = existing?.userId ?? meta.userId ?? "";
  const sku = existing?.sku ?? meta.sku ?? "";
  if (!userId || !sku) return { handled: true as const, result: "unknown_subscription" };
  const eventType = statusEvent(subscription);
  if (eventType) {
    await applyPlanOnce({
      provider: "airwallex",
      eventId,
      eventType,
      sku,
      userId,
      creatorSlug: existing?.creatorSlug ?? (meta.creatorSlug || null),
      externalId: subscription.id,
      billingInterval: (existing?.billingInterval ?? meta.interval) === "year" ? "year" : "month",
      currentPeriodStart: subscription.currentPeriodStart,
      currentPeriodEnd: subscription.currentPeriodEnd,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    });
  }
  await prisma.subscriptionState
    .update({
      where: { provider_externalId: { provider: "airwallex", externalId: subscription.id } },
      data: {
        billingMode: "gateway",
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
        ...(meta.feeCents !== undefined ? { feeCents: Math.max(0, Number(meta.feeCents) || 0) } : {}),
        ...(meta.opsCents !== undefined ? { opsCents: Math.max(0, Number(meta.opsCents) || 0) } : {}),
        ...(subscription.currentPeriodStart ? { currentPeriodStart: subscription.currentPeriodStart } : {}),
        ...(subscription.currentPeriodEnd ? { currentPeriodEnd: subscription.currentPeriodEnd } : {}),
      },
    })
    .catch(() => undefined);
  if (eventType === "subscription.active") {
    const { getProduct } = await import("@/lib/billing");
    const product = getProduct(sku);
    const plan = product ? null : await prisma.entitlementPlan.findUnique({ where: { code: sku }, select: { audience: true } });
    const businessPlan = product?.businessPlan ?? (plan?.audience === "business" ? sku : undefined);
    if (businessPlan) {
      const { getWorkspace, setBusinessPlan } = await import("@/lib/business");
      await setBusinessPlan(businessPlan, (await getWorkspace(userId)).businessId).catch(() => undefined);
    }
  }
  return { handled: true as const, result: eventType ?? "noted" };
}

/** One paid Airwallex invoice: amount before tax to Subscription, tax to Tax. */
export async function splitAirwallexInvoice(invoiceId: string) {
  const session = await auth();
  if (!session.ok) return session;
  const read = await getAirwallexInvoice({ ...session, invoiceId });
  if (!read.ok) return read;
  const invoice = read.invoice;
  if (!invoice.paid || !invoice.subscriptionId) return { ok: true as const };
  // The subscription's Pricing table parts: extras for Operations move there, the passed-on fee stays.
  const state = await prisma.subscriptionState
    .findUnique({ where: { provider_externalId: { provider: "airwallex", externalId: invoice.subscriptionId } }, select: { feeCents: true, opsCents: true } })
    .catch(() => null);
  const { subscriptionShares } = await import("@/lib/pricing/subscription");
  const shares = subscriptionShares({ netCents: Math.max(0, invoice.totalCents - invoice.taxCents), opsCents: state?.opsCents ?? 0, feeCents: state?.feeCents ?? 0 });
  return splitAirwallexSubscriptionPayment({
    ref: `inv_${invoice.id}`,
    netCents: shares.subscriptionCents,
    operationsCents: shares.operationsCents,
    taxCents: invoice.taxCents,
    currency: invoice.currency,
    details: {
      taxType: "subscription_tax",
      liableParty: "subscriber",
      invoiceId: invoice.id,
      subscriptionId: invoice.subscriptionId,
      taxableBaseCents: Math.max(0, invoice.totalCents - invoice.taxCents),
      taxCents: invoice.taxCents,
      taxPercent: invoice.taxPercent,
    },
  });
}

/**
 * Subscription webhooks: a pay-link payment, Airwallex subscription status changes, a completed
 * subscription checkout and paid invoices. Returns handled: false for anything else.
 */
export async function applyAirwallexSubscriptionEvent(body: string) {
  let parsed: { id?: unknown; name?: unknown; data?: { object?: Record<string, unknown> } };
  try {
    parsed = JSON.parse(body);
  } catch {
    return { handled: false as const };
  }
  const object = parsed.data?.object ?? {};
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const order = String(object.merchant_order_id ?? "");
  const chargeId = String(metadata.subscriptionChargeId ?? (order.startsWith("sub_") ? order.slice(4) : ""));
  if (String(parsed.name ?? "").startsWith("payment_intent.") && chargeId) {
    if (parsed.name !== "payment_intent.succeeded") return { handled: true as const, result: "ignored" };
    const currency = String(object.currency ?? "").toUpperCase();
    const { chargePaid } = await import("@/lib/subscription-charges");
    const paid = await chargePaid({
      chargeId,
      eventId: String(parsed.id ?? ""),
      paymentId: String(object.id ?? ""),
      totalCents: fromAirwallexAmount(object.amount, currency),
      currency,
    });
    return { handled: true as const, result: paid.result };
  }
  const event = parseAirwallexBillingEvent(body);
  if (!event) return { handled: false as const };
  if (event.kind === "invoice_paid") {
    const split = await splitAirwallexInvoice(event.invoice.id);
    // The paid invoice also moves the period on.
    const session = await auth();
    if (session.ok && event.invoice.subscriptionId) {
      const read = await getAirwallexSubscription({ ...session, subscriptionId: event.invoice.subscriptionId });
      if (read.ok) await applySubscription(`${event.eventId}_period`, read.subscription);
    }
    return { handled: true as const, result: split.ok ? "split" : "split_retry" };
  }
  if (event.kind === "checkout_completed") {
    const session = await auth();
    if (!session.ok) return { handled: true as const, result: "not_connected" };
    const read = await getAirwallexSubscription({ ...session, subscriptionId: event.subscriptionId });
    if (!read.ok) return { handled: true as const, result: "unreadable" };
    return applySubscription(event.eventId, read.subscription, event.metadata);
  }
  return applySubscription(event.eventId, event.subscription);
}

/** Renewal on or off for an Airwallex-renewed subscription; Airwallex must confirm before it is stored. */
export async function setAirwallexGatewayRenewal(input: { externalId: string; renew: boolean }) {
  const session = await auth();
  if (!session.ok) return session;
  const updated = await setAirwallexSubscriptionRenewal({
    ...session,
    subscriptionId: input.externalId,
    renew: input.renew,
    requestId: `renew_${input.externalId}_${input.renew ? "on" : "off"}_${Date.now().toString(36)}`.slice(0, 64),
  });
  if (!updated.ok) return updated;
  if (updated.subscription.cancelAtPeriodEnd === input.renew) {
    return { ok: false as const, error: "Airwallex did not change the renewal. Nothing was changed." };
  }
  await prisma.subscriptionState.update({
    where: { provider_externalId: { provider: "airwallex", externalId: input.externalId } },
    data: { cancelAtPeriodEnd: updated.subscription.cancelAtPeriodEnd },
  });
  return { ok: true as const };
}

/** Hourly: split recent paid invoices and paid pay-link charges whose transfers did not complete. */
export async function sweepAirwallexSubscriptionMoney(now = new Date()) {
  const since = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
  const session = await auth();
  if (session.ok) {
    const paid = await listPaidAirwallexInvoices({ ...session, fromCreatedAt: since });
    if (paid.ok) for (const invoice of paid.invoices) await splitAirwallexInvoice(invoice.id).catch(() => undefined);
  }
  // A page paid while the webhook was missed or unmatched: confirm it with Airwallex.
  const unconfirmed = await prisma.subscriptionCharge.findMany({
    where: { gateway: "airwallex", status: "open", checkoutRef: { not: "" }, updatedAt: { gte: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000) } },
    select: { id: true },
  });
  for (const row of unconfirmed) await confirmAirwallexCharge(row.id).catch(() => undefined);
  const charges = await prisma.subscriptionCharge.findMany({ where: { gateway: "airwallex", status: "paid", paidAt: { gte: since } }, select: { id: true } });
  const { splitCharge } = await import("@/lib/subscription-charges");
  for (const charge of charges) await splitCharge(charge.id).catch(() => undefined);
}
