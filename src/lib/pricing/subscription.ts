/**
 * Subscription prices from the Pricing table. A plan's price per period in a country is its country row,
 * else the default row, else the plan's own price. Named extras are taxed like the price and move to their
 * account (Operations by default); the passed-on gateway fee is added after tax, is not taxed, and stays in
 * the main account where the gateway takes its own fee.
 *
 * Tax for subscriptions is still worked out by the existing subscription tax flow (it can need a postal
 * code), so this module gives the parts before tax and the fee once the tax is known.
 */
import { gatewayFeeCents, type FeeRate, type PricePeriod, type QuoteElement } from "@/lib/pricing/quote";

export type SubscriptionPricing = {
  productKey: string;
  period: PricePeriod;
  countryCode: string;
  /** The plan price per period for this country, before extras and tax. */
  baseCents: number;
  baseSource: "country" | "default" | "product";
  /** Named extras per period, at full price, each with its account and whether the buyer sees it. */
  extras: { key: "extra1" | "extra2"; label: string; cents: number; account: string; shown: boolean }[];
  /** The fee rate of the country's gateway; null adds no fee. */
  feeRate: FeeRate | null;
  showFee: boolean;
};

export function extrasCents(pricing: Pick<SubscriptionPricing, "extras">) {
  return pricing.extras.reduce((sum, e) => sum + e.cents, 0);
}

/** Extras that move to Operations rather than staying with the subscription. */
export function operationsCents(pricing: Pick<SubscriptionPricing, "extras">) {
  return pricing.extras.filter((e) => e.account === "OPERATIONS").reduce((sum, e) => sum + e.cents, 0);
}

/** True when the Pricing table changes nothing for this plan here: the plan's own price, no extras, no fee. */
export function pricingIsPlain(pricing: SubscriptionPricing, offerCents: number) {
  return pricing.baseCents === offerCents && extrasCents(pricing) === 0 && !pricing.feeRate;
}

/** The fee on what the gateway collects (the amount with tax). */
export function subscriptionFeeCents(pricing: Pick<SubscriptionPricing, "feeRate">, totalWithTaxCents: number) {
  return gatewayFeeCents(pricing.feeRate, totalWithTaxCents);
}

/**
 * The lines the buyer sees for one period: hidden extras and a hidden fee fold into the price line; tax is
 * always its own line. `discountCents` lowers the price line's charge for a first period.
 */
export function subscriptionLines(input: { pricing: SubscriptionPricing; discountCents: number; taxCents: number; feeCents: number; labels?: { base?: string; discount?: string; tax?: string; fee?: string } }) {
  const { pricing } = input;
  const label = { base: "Price", discount: "Discount", tax: "Tax", fee: "Transaction fee", ...input.labels };
  const hiddenExtras = pricing.extras.filter((e) => !e.shown).reduce((sum, e) => sum + e.cents, 0);
  const hiddenFee = pricing.showFee ? 0 : input.feeCents;
  const lines: { key: string; label: string; amountCents: number }[] = [{ key: "base", label: label.base, amountCents: pricing.baseCents + hiddenExtras + hiddenFee }];
  if (input.discountCents > 0) lines.push({ key: "discount", label: label.discount, amountCents: -input.discountCents });
  for (const e of pricing.extras) if (e.shown && e.cents > 0) lines.push({ key: e.key, label: e.label, amountCents: e.cents });
  lines.push({ key: "tax", label: label.tax, amountCents: input.taxCents });
  if (pricing.showFee && input.feeCents > 0) lines.push({ key: "fee", label: label.fee, amountCents: input.feeCents });
  return lines;
}

/** Split one paid period: what goes to Subscription, what goes to Operations, and the fee kept back. */
export function subscriptionShares(input: { netCents: number; opsCents: number; feeCents: number }) {
  const net = Math.max(0, Math.round(input.netCents));
  const fee = Math.min(Math.max(0, Math.round(input.feeCents)), net);
  const ops = Math.min(Math.max(0, Math.round(input.opsCents)), net - fee);
  return { subscriptionCents: net - fee - ops, operationsCents: ops, feeCents: fee };
}

/** Plan code from a sku or plan code, for the Pricing table's product key. */
export function planProductKey(planCode: string) {
  return `plan:${planCode.trim().toUpperCase()}`;
}

/** Read the parts for one plan, period and country (server only). */
export async function subscriptionPricing(input: { planCode: string; interval: "month" | "year"; countryCode: string | null | undefined; offerCents: number }): Promise<SubscriptionPricing> {
  const { loadPriceRows, loadPriceSettings, primaryFeeRate } = await import("@/lib/pricing/store");
  const { quotePrice } = await import("@/lib/pricing/quote");
  const countryCode = (input.countryCode ?? "").trim().toUpperCase();
  const productKey = planProductKey(input.planCode);
  const [rows, settings, feeRate] = await Promise.all([loadPriceRows(productKey, countryCode), loadPriceSettings(), primaryFeeRate(countryCode)]);
  const quote = quotePrice({
    rows,
    settings,
    countryCode,
    productKey,
    period: input.interval,
    productPriceCents: input.offerCents,
    feeRate: null,
    tax: () => ({ ok: true, taxCents: 0, reason: "" }),
    baseAccount: "SUBSCRIPTION",
  });
  if (!quote.ok) {
    return { productKey, period: input.interval, countryCode, baseCents: input.offerCents, baseSource: "product", extras: [], feeRate, showFee: false };
  }
  const row = rows.find((r) => r.id === quote.rowId);
  const extras = quote.elements
    .filter((e): e is QuoteElement & { key: "extra1" | "extra2" } => e.key === "extra1" || e.key === "extra2")
    .map((e) => ({ key: e.key, label: e.label, cents: e.amountCents, account: e.account === "SUBSCRIPTION" ? "SUBSCRIPTION" : "OPERATIONS", shown: e.shown }));
  return { productKey, period: input.interval, countryCode, baseCents: quote.baseCents, baseSource: quote.baseSource, extras, feeRate, showFee: row?.showFee ?? false };
}

/**
 * Plan cards for one country: each paid plan's monthly and annual price from the Pricing table (price with
 * extras, before tax and the transaction fee, which checkout adds). Plans and annual offers keep their own
 * price where the table sets nothing.
 */
export async function countryPlanCards<P extends { code: string; sku: string; amountCents: number; priceLabel: string }>(input: {
  plans: P[];
  annualBySku: Record<string, number>;
  countryCode: string | null | undefined;
}): Promise<{ plans: P[]; annualBySku: Record<string, number> }> {
  const { formatOfferAmount } = await import("@/lib/billing-interval");
  const annualBySku = { ...input.annualBySku };
  const plans = await Promise.all(
    input.plans.map(async (plan) => {
      if (plan.amountCents <= 0) return plan;
      const month = await subscriptionPricing({ planCode: plan.code, interval: "month", countryCode: input.countryCode, offerCents: plan.amountCents }).catch(() => null);
      const annual = input.annualBySku[plan.sku];
      if (annual && annual > 0) {
        const year = await subscriptionPricing({ planCode: plan.code, interval: "year", countryCode: input.countryCode, offerCents: annual }).catch(() => null);
        if (year) annualBySku[plan.sku] = year.baseCents + extrasCents(year);
      }
      if (!month) return plan;
      const cents = month.baseCents + extrasCents(month);
      return cents === plan.amountCents ? plan : { ...plan, amountCents: cents, priceLabel: `${formatOfferAmount(cents)}/mo` };
    }),
  );
  return { plans, annualBySku };
}

/** New per-period terms for a subscriber moved to the current Pricing table price. Tax keeps its rate. */
export function movedSubscriberTerms(input: { amountCents: number; taxCents: number; pricing: SubscriptionPricing }) {
  const amountCents = input.pricing.baseCents + extrasCents(input.pricing);
  const taxCents = input.amountCents > 0 ? Math.round((input.taxCents * amountCents) / input.amountCents) : 0;
  return { amountCents, taxCents, feeCents: subscriptionFeeCents(input.pricing, amountCents + taxCents), opsCents: operationsCents(input.pricing) };
}

/**
 * "Apply to existing subscribers" for one country: pay-link subscribers renew at the new price from their
 * next renewal (an open renewal link is re-priced). Subscriptions renewed by a gateway's own service
 * are counted and keep their price until their next plan change.
 */
export async function applyPricesToExisting(input: { countryCode: string; actor: string }) {
  const { prisma } = await import("@/lib/db");
  const { accountBillingCountry } = await import("@/lib/tax-settings");
  const { getProduct, recurringOfferFor } = await import("@/lib/billing");
  const country = input.countryCode.trim().toUpperCase();
  const states = await prisma.subscriptionState.findMany({ where: { status: { in: ["active", "trialing", "past_due"] }, userId: { not: null } } });
  let moved = 0;
  let unchanged = 0;
  let gatewayKept = 0;
  for (const state of states) {
    const userCountry = await accountBillingCountry(state.userId!).catch(() => "");
    if (userCountry !== country) continue;
    const interval = state.billingInterval === "year" ? "year" : "month";
    const offer = await recurringOfferFor(state.sku, interval).catch(() => null);
    if (!offer?.ok) continue;
    const product = getProduct(state.sku);
    const planCode = product?.creatorPlan || product?.businessPlan || state.sku;
    const pricing = await subscriptionPricing({ planCode, interval, countryCode: country, offerCents: offer.offer.amountCents });
    const next = movedSubscriberTerms({ amountCents: state.amountCents, taxCents: state.taxCents, pricing });
    if (next.amountCents === state.amountCents && next.feeCents === state.feeCents && next.opsCents === state.opsCents) {
      unchanged += 1;
      continue;
    }
    if (state.billingMode !== "pay_link") {
      gatewayKept += 1;
      continue;
    }
    await prisma.subscriptionState.update({ where: { id: state.id }, data: next });
    await prisma.subscriptionCharge.updateMany({
      where: { subscriptionId: state.id, kind: "renewal", status: "open", sku: state.sku },
      data: { ...next, baseCents: next.amountCents, checkoutRef: "", url: "" },
    });
    await prisma.auditLog
      .create({ data: { actor: input.actor, action: "pricing.subscriber_moved", objectType: "SubscriptionState", objectId: state.id, before: { amountCents: state.amountCents, taxCents: state.taxCents, feeCents: state.feeCents, opsCents: state.opsCents }, after: next } })
      .catch(() => null);
    moved += 1;
  }
  return { moved, unchanged, gatewayKept };
}
