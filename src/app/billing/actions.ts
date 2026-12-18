"use server";

import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";
import { prisma } from "@/lib/db";
import { clearScheduledInterval, getAppOrigin, isBillingSku, recordScheduledInterval, recurringOfferFor, startCheckout } from "@/lib/billing";
import { findActivePlan } from "@/lib/entitlements-db";
import { planPageReturn } from "@/lib/plan-presentation";
import { openCreatorConnectOnboarding, openCustomerPortal } from "@/lib/stripe-admin";
import { billingAddressReady } from "@/lib/tax-configuration";
import { annualCodeOnMonthly, displayedPriceBreakdown, formatOfferAmount, formatRenewalDate, parseBillingInterval, samePlan, type BillingInterval } from "@/lib/billing-interval";
import { discountCents, ineligibilityReason, normalizeDiscountCode, renewalOn, type DiscountOffer } from "@/lib/discount-codes";
import { customerUseCount, findDiscountOffer } from "@/lib/discount-store";
import { accountBillingCountry, countryRegions, notifyTaxGap, planTaxForCountry, previewConfiguredTax, subscriptionCheckoutContext, taxMethodNeedsLocation } from "@/lib/tax-settings";
import { GATEWAY_ACCOUNT_SELECT, gatewayAccountId } from "@/lib/payout-gateway-accounts";
import { startGatewayModeSubscription, subscriptionRouteForCountry } from "@/lib/providers";
import { startPayLinkSubscription } from "@/lib/subscription-charges";
import { extrasCents, operationsCents, pricingIsPlain, subscriptionFeeCents, subscriptionLines, subscriptionPricing } from "@/lib/pricing/subscription";

function subscriptionCodeQuote(input: {
  typedCode: string;
  offer: DiscountOffer | null;
  planCode: string;
  planName: string;
  amountCents: number;
  interval: BillingInterval;
  countryCode: string;
  accountId: string;
  priorUses: number;
  now: string;
}) {
  if (!input.offer || input.offer.normalizedCode !== normalizeDiscountCode(input.typedCode)) {
    return { ok: false as const, reason: "This code is not valid." };
  }
  const reason = ineligibilityReason(input.offer, {
    charge: "subscription",
    countryCode: input.countryCode,
    currency: "USD",
    planCode: input.planCode,
    planName: input.planName,
    billingInterval: input.interval,
    accountId: input.accountId,
    now: input.now,
    priorUses: input.priorUses,
  });
  if (reason) return { ok: false as const, reason };
  const discount = discountCents({
    kind: input.offer.kind,
    percentBps: input.offer.percentBps,
    fixedCents: input.offer.fixedCents,
    baseCents: input.amountCents,
  });
  if (!discount.ok) return { ok: false as const, reason: discount.error };
  return {
    ok: true as const,
    code: input.offer.normalizedCode,
    discountCents: discount.discountCents,
    subtotalCents: input.amountCents - discount.discountCents,
    renewalOn: renewalOn(input.now, input.interval),
    renewalPriceCents: input.amountCents,
  };
}


/** A plan's price for a Stripe subscription change, creating its Stripe price first if the plan has none yet. */
async function stripeOfferFor(sku: string, interval: BillingInterval) {
  const offer = await recurringOfferFor(sku, interval);
  if (!offer.ok || offer.offer.priceId) return offer;
  const { ensurePlanStripePrices } = await import("@/lib/stripe-plan-prices");
  await ensurePlanStripePrices("plan_change").catch(() => null);
  return recurringOfferFor(sku, interval);
}

type SubscriptionRow = NonNullable<Awaited<ReturnType<typeof prisma.subscriptionState.findFirst>>>;

/** Swaps a saved Stripe checkout id for the subscription id before Stripe is asked about it. */
async function stripeRefRepaired<T extends { id: string; provider: string; externalId: string }>(found: Promise<T | null>) {
  const row = await found;
  if (!row) return row;
  const { repairStripeSubscriptionRef } = await import("@/lib/billing");
  return repairStripeSubscriptionRef(row).catch(() => row);
}

function gatewayName(provider: string) {
  const code = provider.trim().toLowerCase();
  if (code.startsWith("airwallex")) return "Airwallex";
  if (code.startsWith("stripe")) return "Stripe";
  return provider;
}

/**
 * A plan change on a subscription that Influrios renews with a payment link (any gateway but Stripe).
 * Upgrades are paid now (new price less the unused part of the paid period); downgrades wait for renewal.
 */
async function quotePayLinkChange(subscription: SubscriptionRow, sku: string, interval: BillingInterval) {
  if (subscription.billingMode !== "pay_link") {
    return { ok: false as const, error: `Plan changes for subscriptions renewed by ${gatewayName(subscription.provider)} itself are not available yet. Turn off renewal and choose the new plan when it ends. Nothing was changed.` };
  }
  if (subscription.sku === sku && subscription.billingInterval === interval) {
    return { ok: false as const, error: "This is already your plan. Nothing was changed." };
  }
  const target = await recurringOfferFor(sku, interval);
  if (!target.ok) return { ok: false as const, error: `${target.reason} Nothing was changed.` };
  const lastPaid = await prisma.subscriptionCharge.findFirst({
    where: { subscriptionId: subscription.id, status: "paid" },
    orderBy: { paidAt: "desc" },
    select: { amountCents: true },
  });
  const { payLinkChangeQuote } = await import("@/lib/subscription-charges");
  const quote = payLinkChangeQuote({
    paidCents: lastPaid?.amountCents ?? subscription.amountCents,
    periodStart: subscription.currentPeriodStart,
    periodEnd: subscription.currentPeriodEnd,
    targetCents: target.offer.amountCents,
    now: new Date(),
  });
  // Same plan to annual, or a cheaper plan: no charge now, the change starts at the next renewal.
  const atRenewal = quote.kind === "at_renewal" || (subscription.sku === sku && interval === "year");
  if (atRenewal) {
    return { ok: true as const, atRenewal: true as const, baseCents: target.offer.amountCents, creditCents: 0, amountCents: 0, taxCents: 0 };
  }
  const country = (subscription.userId ? await accountBillingCountry(subscription.userId) : "") || "US";
  const tax = await planTaxForCountry({ sku, countryCode: country, amountCents: quote.dueCents });
  if (!tax.ok) return { ok: false as const, error: tax.error };
  return { ok: true as const, atRenewal: false as const, baseCents: target.offer.amountCents, creditCents: quote.creditCents, amountCents: quote.dueCents, taxCents: tax.taxCents };
}

export async function actionStartCheckout(formData: FormData) {
  const sku = String(formData.get("sku") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim() || undefined;
  const returnTo = planPageReturn(formData.get("returnTo"));

  if (!isBillingSku(sku)) {
    const plan = await findActivePlan(sku);
    if (!plan) redirect(`${returnTo}?error=${encodeURIComponent("That plan is not available. Nothing was charged.")}`);
  }
  if (formData.get("acceptSubscription") !== "on") {
    redirect(`${returnTo}?error=` + encodeURIComponent("Agree to the subscription terms at checkout."));
  }
  // The profile's country decides tax; the form's country is used only when the profile has none.
  const signedIn = await getAccountSession();
  // A signed-in member confirms with two-step verification before paying (security review M8).
  if (signedIn) await requireSensitiveStepUp({ returnTo });
  const profileCountry = signedIn ? await accountBillingCountry(signedIn.id) : "";
  const address = {
    country: (profileCountry || String(formData.get("country") ?? "")).trim().toUpperCase(),
    region: String(formData.get("region") ?? ""),
    postalCode: String(formData.get("postalCode") ?? ""),
    line1: "",
    city: "",
    requireStreet: false,
  };
  if (!/^[A-Z]{2}$/.test(address.country)) {
    redirect(`${returnTo}?error=` + encodeURIComponent("Choose your country to see the price with tax. Nothing was charged."));
  }
  // Plans can be bought only in a Live launch country.
  const { moneyGateFor } = await import("@/lib/launch-countries");
  const gate = await moneyGateFor(address.country);
  if (!gate.ok) {
    const { countryByCode } = await import("@/lib/countries");
    const { wordingText } = await import("@/lib/wording/store");
    const message =
      gate.status === "soon"
        ? await wordingText("availability.paymentsSoon", { country: countryByCode(address.country)?.name ?? address.country })
        : gate.error;
    redirect(`${returnTo}?error=` + encodeURIComponent(message));
  }
  const tax = await subscriptionCheckoutContext(sku, address.country);
  // A set tax rate only needs the country. Automatic (location) tax also needs the postal code and state.
  if (taxMethodNeedsLocation(tax.rule?.method ?? tax.policy?.calculationMethod) && !billingAddressReady(address)) {
    redirect(`${returnTo}?error=` + encodeURIComponent("Add your postal code to calculate tax. Nothing was charged."));
  }
  if (tax.gate.kind === "free") {
    redirect(`${returnTo}?error=` + encodeURIComponent("This plan has no charge. Cancelling a paid subscription is a separate billing step. Nothing was charged."));
  }
  if (tax.gate.kind === "unavailable") {
    await notifyTaxGap({ planCode: tax.plan?.code || sku, missing: tax.gate.missing });
    redirect(`${returnTo}?error=` + encodeURIComponent(tax.gate.message));
  }
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(returnTo)}&gate=checkout`);
  const policy = tax.policy;
  if (!policy) {
    await notifyTaxGap({ planCode: tax.plan?.code || sku, missing: "Tax configuration for this plan" });
    redirect(`${returnTo}?error=` + encodeURIComponent("This plan is temporarily unavailable."));
  }
  const interval = parseBillingInterval(formData.get("interval"));
  const offerForInterval = await recurringOfferFor(sku, interval);
  if (!offerForInterval.ok) {
    redirect(`${returnTo}?interval=${interval}&error=${encodeURIComponent(`${offerForInterval.reason} Nothing was charged.`)}&discount=${encodeURIComponent(String(formData.get("discountCode") ?? ""))}`);
  }
  const subscription = await prisma.subscriptionState.findFirst({ where: { userId: account.id }, orderBy: { updatedAt: "desc" } });
  if (subscription && (subscription.status === "active" || subscription.status === "trialing" || subscription.status === "past_due")) {
    const message = subscription.status === "past_due"
      ? "Update the payment method before changing this plan. Nothing was charged."
      : subscription.externalId
        ? "This account already has a subscription. Confirm the change on Billing & plan. Nothing was charged."
        : "Resolve the subscription reference before starting another subscription. Nothing was changed.";
    redirect(`${returnTo}?interval=${interval}&error=${encodeURIComponent(message)}`);
  }
  const typedDiscount = String(formData.get("discountCode") ?? "");
  const discountCode = normalizeDiscountCode(typedDiscount);
  // The plan price for the payer's country from Payment settings > Pricing (country row, else default, else the plan's own).
  const pricing = await subscriptionPricing({ planCode: tax.plan?.code || sku, interval, countryCode: address.country, offerCents: offerForInterval.offer.amountCents });
  const extraCents = extrasCents(pricing);
  let chargeCents = pricing.baseCents;
  let checkoutDiscount: {
    code: string;
    discountCents: number;
    baseCents: number;
    countryCode: string;
    planCode: string;
    billingInterval: BillingInterval;
    percentBps: number | null;
    amountOffCents: number | null;
    version: number;
  } | null = null;
  if (discountCode) {
    const offer = await findDiscountOffer(discountCode);
    const planCode = tax.plan?.code || sku;
    const planName = tax.plan?.name || sku;
    if (offer && offer.billingInterval === "year" && interval === "month" && samePlan(offer.planCode, planCode)) {
      redirect(`${returnTo}?interval=month&discount=${encodeURIComponent(typedDiscount)}&error=${encodeURIComponent(`${typedDiscount.trim()} is valid for ${planName} annual. Review annual billing or continue monthly without the code. Nothing was charged.`)}`);
    }
    const prior = offer ? await customerUseCount(offer.id, account.id) : 0;
    const quoted = subscriptionCodeQuote({
      typedCode: typedDiscount,
      offer,
      planCode: offer && samePlan(offer.planCode, planCode) ? offer.planCode : planCode,
      planName,
      amountCents: pricing.baseCents,
      interval,
      countryCode: address.country,
      accountId: account.id,
      priorUses: prior,
      now: new Date().toISOString(),
    });
    if (!quoted.ok || !offer) {
      redirect(`${returnTo}?error=${encodeURIComponent(quoted.ok ? "This code is not valid." : quoted.reason)}&discount=${encodeURIComponent(typedDiscount)}`);
    }
    chargeCents = quoted.subtotalCents;
    checkoutDiscount = {
      code: quoted.code,
      discountCents: quoted.discountCents,
      baseCents: pricing.baseCents,
      countryCode: address.country,
      planCode: tax.plan?.code || sku,
      billingInterval: interval,
      percentBps: offer.kind === "percentage" ? offer.percentBps : null,
      amountOffCents: offer.kind === "fixed" ? quoted.discountCents : null,
      version: offer.version,
    };
  }
  const preview = await previewConfiguredTax({
    audience: "customer",
    phase: "calculate",
    method: tax.rule?.method ?? policy.calculationMethod,
    // Named extras are taxed like the plan price.
    amountCents: chargeCents + extraCents,
    inclusive: tax.rule?.inclusive ?? policy.inclusive,
    taxCategory: policy.taxCategory,
    rateBps: tax.rule?.method === "percentage" && tax.rule.ratePercent != null ? Math.round(tax.rule.ratePercent * 100) : policy.rateBps,
    jurisdiction: policy.jurisdiction,
    liableEntity: policy.liableEntity,
    country: address.country,
    region: address.region,
    postalCode: address.postalCode,
    line1: address.line1,
    city: address.city,
    requireStreet: false,
    subjectSelected: true,
  });
  if (!preview.ok || preview.taxCents == null) {
    redirect(`${returnTo}?error=` + encodeURIComponent(preview.customerMessage || "We couldn't calculate tax. Nothing was charged."));
  }

  const { recordLegalEvent } = await import("@/lib/legal");
  await recordLegalEvent({
    trigger: "subscription_checkout",
    context: `subscription_checkout:${sku}`,
    userId: account.id,
    userRole: "CREATOR",
  });
  const creator = await prisma.creator.findUnique({ where: { userId: account.id }, select: { slug: true } }).catch(() => null);
  // The payer's country decides the gateway; admin decides how that gateway renews subscriptions.
  const route = await subscriptionRouteForCountry(address.country);
  if (!route.ok) redirect(`${returnTo}?error=${encodeURIComponent(route.error)}`);
  // The passed-on gateway fee, on the amount with tax; not taxed, and it stays in the main account.
  const feeCents = subscriptionFeeCents(pricing, (preview.subtotalCents ?? chargeCents + extraCents) + (preview.taxCents ?? 0));
  const opsCents = operationsCents(pricing);
  if (route.code !== "stripe") {
    const subtotalCents = preview.subtotalCents ?? chargeCents + extraCents;
    const taxCents = preview.taxCents ?? 0;
    // The plan price (with extras) per period before tax and before a first-period code.
    const fullCents = pricing.baseCents + extraCents;
    const baseCents = chargeCents + extraCents > 0 ? Math.round((fullCents * subtotalCents) / (chargeCents + extraCents)) : subtotalCents;
    const planName = tax.plan?.name || sku;
    if (route.mode === "gateway") {
      if (checkoutDiscount) {
        redirect(`${returnTo}?error=${encodeURIComponent("Codes cannot be used with automatic renewal on this payment route. Remove the code to continue. Nothing was charged.")}&discount=${encodeURIComponent(typedDiscount)}`);
      }
      const started = await startGatewayModeSubscription(route.code, {
        userId: account.id,
        email: email || account.email,
        name: account.name ?? "",
        countryCode: address.country,
        business: account.role === "BUSINESS",
        creatorSlug: creator?.slug,
        sku,
        planName,
        interval,
        // The gateway adds tax as a percent of the amount, so the untaxed fee is inside it and the percent is
        // set to give the same tax.
        amountCents: baseCents + feeCents,
        taxPercent: subtotalCents + feeCents > 0 ? Math.round((taxCents * 10_000) / (subtotalCents + feeCents)) / 100 : 0,
        feeCents,
        opsCents,
        currency: "USD",
      });
      if (!started.ok) redirect(`${returnTo}?error=${encodeURIComponent(started.error)}`);
      redirect(started.url);
    }
    const discount = checkoutDiscount;
    const started = await startPayLinkSubscription({
      gateway: route.code,
      userId: account.id,
      email: email || account.email,
      creatorSlug: creator?.slug,
      sku,
      interval,
      baseCents,
      amountCents: subtotalCents,
      taxCents,
      feeCents,
      opsCents,
      currency: "USD",
      discountCode: discount?.code,
      beforeOpen: discount
        ? async (chargeId) => {
            const offer = await findDiscountOffer(discount.code);
            if (!offer || offer.version !== discount.version) return { ok: false as const, error: "This code is not valid. Nothing was charged." };
            const { reserveDiscountUse } = await import("@/lib/discount-store");
            const reserved = await reserveDiscountUse({
              offer,
              accountId: account.id,
              idempotencyKey: `subscription:${chargeId}`,
              now: new Date().toISOString(),
              amountCents: discount.discountCents,
              baseCents: discount.baseCents,
              subjectKind: "subscription_checkout",
              subjectId: chargeId,
              context: { charge: "subscription", countryCode: discount.countryCode, currency: "USD", planCode: discount.planCode, billingInterval: discount.billingInterval },
            });
            return reserved.ok ? { ok: true as const } : { ok: false as const, error: reserved.reason };
          }
        : undefined,
    }).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : "Could not open the payment page. Nothing was charged." }));
    if (!started.ok) redirect(`${returnTo}?error=${encodeURIComponent(started.error)}&discount=${encodeURIComponent(typedDiscount)}`);
    redirect(started.url);
  }
  const result = await startCheckout({
    sku,
    customerEmail: email || account.email,
    creatorSlug: creator?.slug,
    userId: account.id,
    interval,
    automaticTax: (tax.rule?.method ?? policy.calculationMethod) === "location" || (tax.rule?.method ?? policy.calculationMethod) === "automatic",
    taxPercent: (tax.rule?.method ?? policy.calculationMethod) === "percentage" ? tax.rule?.ratePercent ?? null : null,
    discount: checkoutDiscount,
    pricing: pricingIsPlain(pricing, offerForInterval.offer.amountCents)
      ? null
      : {
          unitCents: pricing.baseCents + extraCents,
          // On Stripe the fee is a fixed line per period, worked out on the full price with tax.
          feeCents: subscriptionFeeCents(pricing, Math.round(((pricing.baseCents + extraCents) * ((preview.subtotalCents ?? 0) + (preview.taxCents ?? 0))) / Math.max(1, preview.subtotalCents ?? 1))),
          feeName: "Transaction fee",
          opsCents,
        },
  });
  if (!result.ok) {
    redirect(`${returnTo}?error=${encodeURIComponent(result.error)}&discount=${encodeURIComponent(typedDiscount)}`);
  }
  redirect(result.url);
}

export async function actionCountryRegions(countryCode: string) {
  return countryRegions(countryCode);
}

export async function actionPreviewSubscriptionTax(formData: FormData) {
  const account = await getAccountSession();
  if (!account) {
    return { ok: false as const, kind: "configuration" as const, message: "Sign in to calculate tax. Nothing was charged.", taxCents: null, totalCents: null, subtotalCents: null, reason: "" };
  }
  const sku = String(formData.get("sku") ?? "").trim();
  const country = ((await accountBillingCountry(account.id)) || String(formData.get("country") ?? "")).trim().toUpperCase();
  const tax = await subscriptionCheckoutContext(sku, country);
  if (tax.gate.kind === "free") {
    return { ok: true as const, kind: "free" as const, message: "This plan has no charge.", taxCents: null, totalCents: null, subtotalCents: null, reason: "" };
  }
  if (tax.gate.kind === "unavailable" || !tax.policy) {
    const missing = tax.gate.kind === "unavailable" ? tax.gate.missing : "Tax configuration for this plan";
    await notifyTaxGap({ planCode: tax.plan?.code || sku, missing });
    return { ok: false as const, kind: "configuration" as const, message: "This plan is temporarily unavailable.", taxCents: null, totalCents: null, subtotalCents: null, reason: "" };
  }
  const needsAddress = taxMethodNeedsLocation(tax.rule?.method ?? tax.policy.calculationMethod);
  const typedDiscount = String(formData.get("discountCode") ?? "");
  const interval = parseBillingInterval(formData.get("interval"));
  const priced = await recurringOfferFor(sku, interval);
  if (!priced.ok) {
    return { ok: false as const, kind: "configuration" as const, message: `${priced.reason} Nothing was charged.`, taxCents: null, totalCents: null, subtotalCents: null, reason: "", typedDiscount, discountReason: priced.reason, recovery: null };
  }
  const pricing = await subscriptionPricing({ planCode: tax.plan?.code || sku, interval, countryCode: country, offerCents: priced.offer.amountCents });
  const extraCents = extrasCents(pricing);
  let previewAmountCents = pricing.baseCents;
  let discountCents: number | null = null;
  let discountReason = "";
  let renewalOnDate = "";
  let renewalPriceCents: number | null = null;
  let recovery: { typedCode: string; message: string; offerReviewAnnual: boolean; offerContinueMonthly: boolean } | null = null;
  const planCode = tax.plan?.code || sku;
  const planName = tax.plan?.name || sku;
  if (normalizeDiscountCode(typedDiscount)) {
    const offer = await findDiscountOffer(typedDiscount);
    const annual = await recurringOfferFor(sku, "year");
    const annualForPlan = Boolean(offer && offer.productCharge === "subscription" && offer.billingInterval === "year" && samePlan(offer.planCode, planCode));
    const annualBlock = annualForPlan && offer
      ? ineligibilityReason(offer, {
          charge: "subscription",
          countryCode: country,
          currency: "USD",
          planCode: offer.planCode,
          planName: offer.planName || planName,
          billingInterval: "year",
          accountId: account.id,
          now: new Date().toISOString(),
          priorUses: await customerUseCount(offer.id, account.id),
        })
      : null;
    const choice = annualCodeOnMonthly({
      typedCode: typedDiscount,
      planCode,
      planName,
      annualPurchasable: annual.ok,
      offer: offer && offer.productCharge === "subscription"
        ? { planCode: offer.planCode, planName: offer.planName, billingInterval: offer.billingInterval === "year" ? "year" : "month", eligible: annualForPlan ? !annualBlock : true }
        : null,
      choice: null,
    });
    if (annualForPlan && annualBlock && interval === "month") {
      discountReason = annualBlock;
    } else if (interval === "month" && (choice.offerReviewAnnual || choice.offerContinueMonthly)) {
      recovery = {
        typedCode: choice.typedCode,
        message: choice.message,
        offerReviewAnnual: choice.offerReviewAnnual,
        offerContinueMonthly: choice.offerContinueMonthly,
      };
    } else {
      const prior = offer ? await customerUseCount(offer.id, account.id) : 0;
      const quoted = subscriptionCodeQuote({
        typedCode: typedDiscount,
        offer,
        planCode: offer && samePlan(offer.planCode, planCode) ? offer.planCode : planCode,
        planName,
        amountCents: pricing.baseCents,
        interval,
        countryCode: country,
        accountId: account.id,
        priorUses: prior,
        now: new Date().toISOString(),
      });
      if (!quoted.ok) discountReason = quoted.reason;
      else {
        previewAmountCents = quoted.subtotalCents;
        discountCents = quoted.discountCents;
        renewalOnDate = quoted.renewalOn;
        renewalPriceCents = quoted.renewalPriceCents;
      }
    }
  }
  const preview = await previewConfiguredTax({
    audience: "customer",
    phase: "calculate",
    method: tax.rule?.method ?? tax.policy.calculationMethod,
    amountCents: previewAmountCents + extraCents,
    inclusive: tax.rule?.inclusive ?? tax.policy.inclusive,
    taxCategory: tax.policy.taxCategory,
    rateBps: tax.rule?.method === "percentage" && tax.rule.ratePercent != null ? Math.round(tax.rule.ratePercent * 100) : tax.policy.rateBps,
    jurisdiction: tax.policy.jurisdiction,
    liableEntity: tax.policy.liableEntity,
    country: country,
    region: String(formData.get("region") ?? ""),
    postalCode: String(formData.get("postalCode") ?? ""),
    line1: String(formData.get("line1") ?? ""),
    city: String(formData.get("city") ?? ""),
    requireStreet: false,
    subjectSelected: true,
  });
  if (!preview.ok || preview.taxCents == null || preview.kind !== "calculated") {
    return {
      ok: false as const,
      kind: preview.kind,
      needsAddress,
      message: preview.customerMessage,
      taxCents: null,
      totalCents: null,
      subtotalCents: null,
      reason: "",
    };
  }
  const { determineSaleTax } = await import("@/lib/tax-determination");
  const determined = determineSaleTax({
    event: "subscription_invoice",
    subjectId: sku || tax.plan?.code || "subscription",
    baseCents: preview.subtotalCents ?? previewAmountCents + extraCents,
    inclusive: tax.policy.inclusive,
    result: { state: "calculated", taxCents: preview.taxCents, reason: preview.reason },
  });
  if (!determined.ok) {
    return {
      ok: false as const,
      kind: "provider" as const,
      message: determined.error,
      taxCents: null,
      totalCents: null,
      subtotalCents: null,
      reason: "",
    };
  }
  const configuredRate = tax.rule && typeof tax.rule.ratePercent === "number" ? tax.rule.ratePercent : null;
  const breakdown = displayedPriceBreakdown({
    locationKnown: true,
    baseCents: preview.subtotalCents ?? previewAmountCents + extraCents,
    taxCents: determined.line.taxCents,
    ratePercent: configuredRate,
    inclusive: determined.line.collection !== "added",
    inclusiveTotalCents: determined.line.collection === "added" ? undefined : determined.line.collectedCents,
  });
  if (breakdown.kind === "unknown" || breakdown.kind === "unavailable") {
    return { ok: false as const, kind: "provider" as const, message: breakdown.note, taxCents: null, totalCents: null, subtotalCents: null, reason: "", typedDiscount, discountReason, recovery };
  }
  // The passed-on gateway fee on the amount with tax, and the lines the buyer sees (Payment settings > Pricing).
  const feeCents = subscriptionFeeCents(pricing, breakdown.totalCents);
  const plain = pricingIsPlain(pricing, priced.offer.amountCents);
  const priceLines = plain ? null : subscriptionLines({ pricing, discountCents: discountCents ?? 0, taxCents: breakdown.taxCents, feeCents });
  return {
    ok: true as const,
    kind: "calculated" as const,
    needsAddress,
    message: breakdown.taxCents === 0 ? "Tax $0.00" : preview.customerMessage,
    taxCents: breakdown.taxCents,
    totalCents: breakdown.totalCents + feeCents,
    feeCents,
    priceLines,
    subtotalCents: breakdown.baseCents,
    ratePercent: breakdown.ratePercent,
    reason: determined.line.reason,
    typedDiscount,
    discountCents,
    discountReason,
    renewalOn: renewalOnDate,
    renewalPriceCents: renewalPriceCents != null && !plain ? pricing.baseCents + extraCents : renewalPriceCents,
    interval,
    recovery,
  };
}

export async function actionScheduleIntervalChange(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const returnTo = planPageReturn(formData.get("returnTo"));
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(`${returnTo}?interval=year`)}`);
  if (formData.get("acceptSubscription") !== "on") {
    redirect(`${returnTo}?interval=year&error=${encodeURIComponent("Agree to the subscription terms before scheduling the change. Nothing was changed.")}`);
  }
  const sku = String(formData.get("sku") ?? "").trim();
  const subscription = await stripeRefRepaired(prisma.subscriptionState.findFirst({
    where: { userId: account.id, status: { in: ["active", "trialing"] } },
    orderBy: { updatedAt: "desc" },
  }));
  if (!subscription?.externalId) {
    redirect(`${returnTo}?interval=year&error=${encodeURIComponent("Resolve the subscription reference before changing it. Nothing was changed.")}`);
  }
  if (subscription.sku !== sku) {
    redirect(`${returnTo}?interval=year&error=${encodeURIComponent("Confirm a same-plan annual switch here. Nothing was changed.")}`);
  }
  if (subscription.billingInterval === "year") {
    redirect(`${returnTo}?interval=year&error=${encodeURIComponent("This subscription is already annual. Nothing was changed.")}`);
  }
  if (gatewayName(subscription.provider) !== "Stripe") {
    const annualOffer = await recurringOfferFor(sku, "year");
    if (!annualOffer.ok) redirect(`${returnTo}?interval=year&error=${encodeURIComponent("Annual billing is not available for this plan. Nothing was changed.")}`);
    const quote = await quotePayLinkChange(subscription, sku, "year");
    if (!quote.ok) redirect(`${returnTo}?interval=year&error=${encodeURIComponent(quote.error)}`);
    const { schedulePayLinkChange } = await import("@/lib/subscription-charges");
    const scheduled = await schedulePayLinkChange({ subscriptionId: subscription.id, sku, interval: "year" });
    if (!scheduled.ok) redirect(`${returnTo}?interval=year&error=${encodeURIComponent(scheduled.error)}`);
    const when = formatRenewalDate(scheduled.effectiveAt.toISOString()) ?? "the next renewal";
    redirect(`${returnTo}?interval=year&notice=${encodeURIComponent(`Scheduled. Due today is $0. Annual billing starts ${when} at ${formatOfferAmount(annualOffer.offer.amountCents)} plus tax. Nothing is charged today.`)}`);
  }
  const annual = await stripeOfferFor(sku, "year");
  if (!annual.ok || !annual.offer.priceId) {
    redirect(`${returnTo}?interval=year&error=${encodeURIComponent("Annual billing is not available for this plan. Nothing was changed.")}`);
  }
  const { schedulePriceAtRenewal, stripeCredentials } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials();
  if (!creds.ok) redirect(`${returnTo}?interval=year&error=${encodeURIComponent("Stripe is not ready. Nothing was changed.")}`);
  const scheduled = await schedulePriceAtRenewal({
    secret: creds.secret,
    subscriptionId: subscription.externalId,
    nextPriceId: annual.offer.priceId,
    idempotencyKey: `interval-switch:${subscription.externalId}:${annual.offer.priceId}`,
  });
  if (!scheduled.ok) redirect(`${returnTo}?interval=year&error=${encodeURIComponent(scheduled.error)}`);
  const recorded = await recordScheduledInterval({
    providerConfirmed: true,
    externalId: subscription.externalId,
    pendingPriceId: annual.offer.priceId,
    pendingEffectiveAt: scheduled.effectiveAt,
    scheduleId: scheduled.scheduleId,
  });
  if (!recorded.recorded) {
    redirect(`${returnTo}?interval=year&error=${encodeURIComponent("Stripe scheduled the change, but it was not recorded. Nothing is marked paid.")}`);
  }
  const when = formatRenewalDate(scheduled.effectiveAt) ?? "the next renewal";
  redirect(`${returnTo}?interval=year&notice=${encodeURIComponent(`Scheduled. Due today is $0. Annual billing starts ${when} at ${formatOfferAmount(annual.offer.amountCents)} plus tax. Nothing is charged today.`)}`);
}

export async function actionCancelScheduledChange(formData: FormData) {
  const returnTo = planPageReturn(formData.get("returnTo"));
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  const subscription = await stripeRefRepaired(prisma.subscriptionState.findFirst({
    where: { userId: account.id },
    orderBy: { updatedAt: "desc" },
  }));
  if (subscription?.externalId && gatewayName(subscription.provider) !== "Stripe" && subscription.pendingPriceId) {
    const { clearPayLinkChange } = await import("@/lib/subscription-charges");
    await clearPayLinkChange(subscription.id);
    redirect(`${returnTo}?notice=${encodeURIComponent("The scheduled change is cancelled. The current plan stays in place.")}`);
  }
  if (!subscription?.externalId || !subscription.scheduleId) {
    redirect(`${returnTo}?error=${encodeURIComponent("There is no scheduled change to cancel. Nothing was changed.")}`);
  }
  const { releaseSubscriptionSchedule, stripeCredentials } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials();
  if (!creds.ok) redirect(`${returnTo}?error=${encodeURIComponent("Stripe is not ready. Nothing was changed.")}`);
  const released = await releaseSubscriptionSchedule({ secret: creds.secret, scheduleId: subscription.scheduleId });
  if (!released.ok) redirect(`${returnTo}?error=${encodeURIComponent(released.error)}`);
  const cleared = await clearScheduledInterval({ providerConfirmed: true, externalId: subscription.externalId });
  if (!cleared.recorded) redirect(`${returnTo}?error=${encodeURIComponent("Stripe released the schedule, but the account was not updated. Nothing is marked paid.")}`);
  redirect(`${returnTo}?notice=${encodeURIComponent("The scheduled change is cancelled. The current plan stays in place.")}`);
}

export async function actionPreviewTierChange(formData: FormData) {
  const account = await getAccountSession();
  if (!account) return { ok: false as const, message: "Sign in to review this change. Nothing was changed.", amountDueCents: null };
  const sku = String(formData.get("sku") ?? "").trim();
  const interval = parseBillingInterval(formData.get("interval"));
  const subscription = await stripeRefRepaired(prisma.subscriptionState.findFirst({
    where: { userId: account.id, status: { in: ["active", "trialing"] } },
    orderBy: { updatedAt: "desc" },
  }));
  if (!subscription?.externalId) {
    return { ok: false as const, message: "Resolve the subscription reference before changing it. Nothing was changed.", amountDueCents: null };
  }
  if (subscription.sku === sku && interval === "year" && subscription.billingInterval !== "year") {
    return { ok: false as const, message: "Switching the same plan to annual happens at the next renewal.", amountDueCents: null };
  }
  const gateway = gatewayName(subscription.provider);
  if (gateway !== "Stripe") {
    // The change goes through the gateway the subscription is on, not Stripe.
    const quote = await quotePayLinkChange(subscription, sku, interval);
    if (!quote.ok) return { ok: false as const, message: quote.error, amountDueCents: null };
    return {
      ok: true as const,
      message: "",
      gateway,
      atRenewal: quote.atRenewal,
      renewalOn: subscription.currentPeriodEnd ? formatRenewalDate(subscription.currentPeriodEnd.toISOString()) : null,
      creditCents: quote.creditCents,
      taxCents: quote.taxCents,
      amountDueCents: quote.amountCents + quote.taxCents,
    };
  }
  const target = await stripeOfferFor(sku, interval);
  if (!target.ok || !target.offer.priceId) {
    return { ok: false as const, message: target.ok ? "Stripe is not reachable right now. Try again shortly. Nothing was changed." : `${target.reason} Nothing was changed.`, amountDueCents: null };
  }
  const { previewSubscriptionUpdate, readStripeSubscription, stripeCredentials } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials();
  if (!creds.ok) return { ok: false as const, message: "Stripe is not ready. Nothing was changed.", amountDueCents: null };
  const current = await readStripeSubscription(creds.secret, subscription.externalId);
  if (!current.ok || !current.subscription.itemId) {
    return { ok: false as const, message: current.ok ? "Stripe did not return the subscription item. Nothing was changed." : current.error, amountDueCents: null };
  }
  const preview = await previewSubscriptionUpdate({
    secret: creds.secret,
    subscriptionId: subscription.externalId,
    itemId: current.subscription.itemId,
    priceId: target.offer.priceId,
  });
  if (!preview.ok) return { ok: false as const, message: preview.error, amountDueCents: null };
  return { ok: true as const, message: "", gateway, atRenewal: false, renewalOn: null, creditCents: 0, taxCents: null, amountDueCents: preview.amountDueCents };
}

export async function actionChangeSubscriptionPrice(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const returnTo = planPageReturn(formData.get("returnTo"));
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  if (formData.get("acceptSubscription") !== "on") {
    redirect(`${returnTo}?error=${encodeURIComponent("Agree to the subscription terms before changing the plan. Nothing was changed.")}`);
  }
  const sku = String(formData.get("sku") ?? "").trim();
  const interval = parseBillingInterval(formData.get("interval"));
  const subscription = await stripeRefRepaired(prisma.subscriptionState.findFirst({
    where: { userId: account.id, status: { in: ["active", "trialing"] } },
    orderBy: { updatedAt: "desc" },
  }));
  if (!subscription?.externalId) {
    redirect(`${returnTo}?error=${encodeURIComponent("Resolve the subscription reference before changing it. Nothing was changed.")}`);
  }
  if (subscription.sku === sku && interval === "year" && subscription.billingInterval !== "year") {
    redirect(`${returnTo}?interval=year&error=${encodeURIComponent("Switching the same plan to annual happens at the next renewal. Nothing was changed.")}`);
  }
  if (gatewayName(subscription.provider) !== "Stripe") {
    const quote = await quotePayLinkChange(subscription, sku, interval);
    if (!quote.ok) redirect(`${returnTo}?error=${encodeURIComponent(quote.error)}`);
    const { schedulePayLinkChange, startPayLinkChange } = await import("@/lib/subscription-charges");
    if (quote.atRenewal) {
      const scheduled = await schedulePayLinkChange({ subscriptionId: subscription.id, sku, interval });
      if (!scheduled.ok) redirect(`${returnTo}?error=${encodeURIComponent(scheduled.error)}`);
      const when = formatRenewalDate(scheduled.effectiveAt.toISOString()) ?? "the next renewal";
      redirect(`${returnTo}?notice=${encodeURIComponent(`Scheduled. The new plan starts ${when}, when the current paid period ends. Nothing is charged today.`)}`);
    }
    const started = await startPayLinkChange({
      subscriptionId: subscription.id,
      email: account.email,
      sku,
      interval,
      baseCents: quote.baseCents,
      amountCents: quote.amountCents,
      taxCents: quote.taxCents,
    }).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : "Could not open the payment page. Nothing was charged." }));
    if (!started.ok) redirect(`${returnTo}?error=${encodeURIComponent(started.error)}`);
    redirect(started.url);
  }
  const target = await stripeOfferFor(sku, interval);
  if (!target.ok || !target.offer.priceId) {
    redirect(`${returnTo}?error=${encodeURIComponent("That price is not available. Nothing was changed.")}`);
  }
  const { previewSubscriptionUpdate, readStripeSubscription, stripeCredentials, updateSubscriptionPrice } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials();
  if (!creds.ok) redirect(`${returnTo}?error=${encodeURIComponent("Stripe is not ready. Nothing was changed.")}`);
  const current = await readStripeSubscription(creds.secret, subscription.externalId);
  if (!current.ok || !current.subscription.itemId) {
    redirect(`${returnTo}?error=${encodeURIComponent("Stripe did not return the subscription item. Nothing was changed.")}`);
  }
  const preview = await previewSubscriptionUpdate({
    secret: creds.secret,
    subscriptionId: subscription.externalId,
    itemId: current.subscription.itemId,
    priceId: target.offer.priceId,
  });
  if (!preview.ok) redirect(`${returnTo}?error=${encodeURIComponent(preview.error)}`);
  const updated = await updateSubscriptionPrice({
    secret: creds.secret,
    subscriptionId: subscription.externalId,
    itemId: current.subscription.itemId,
    priceId: target.offer.priceId,
    quantity: current.subscription.quantity,
    idempotencyKey: `tier-change:${subscription.externalId}:${target.offer.priceId}`,
    sku,
  });
  if (!updated.ok) redirect(`${returnTo}?error=${encodeURIComponent(updated.error)}`);
  redirect(`${returnTo}?notice=${encodeURIComponent("Stripe accepted the subscription update. The plan changes when Stripe confirms it. Nothing is marked paid here.")}`);
}

export async function actionOpenPortal(formData?: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const returnTo = planPageReturn(formData?.get("returnTo"));
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(returnTo)}&gate=portal`);
  const user = await prisma.user.findUnique({ where: { id: account.id }, select: { stripeCustomerId: true } });
  if (!user?.stripeCustomerId) {
    redirect(`${returnTo}?error=${encodeURIComponent("Complete a Stripe checkout first. Nothing was opened.")}`);
  }
  const origin = getAppOrigin();
  const result = await openCustomerPortal({
    customerId: user.stripeCustomerId,
    returnUrl: `${origin}${returnTo}`,
  });
  if (!result.ok) redirect(`${returnTo}?error=${encodeURIComponent(result.error)}`);
  redirect(result.url);
}

const PAYOUT_SETUP_PATH = "/creator/earnings";

function payoutSetupErrorRedirect(error: string): never {
  const trimmed = error.trim();
  const safe =
    /^</.test(trimmed) || /<!DOCTYPE/i.test(trimmed) || /<html[\s>]/i.test(trimmed)
      ? "Payout setup could not reach the payment provider. Check Airwallex credentials and base URL on Payment gateways."
      : trimmed.slice(0, 300);

  // Actionable provider/config problems — show on Earnings payout setup.
  if (
    /^Airwallex[:\s]/i.test(safe) ||
    /Airwallex rejected/i.test(safe) ||
    /HTML instead of JSON/i.test(safe) ||
    /hosted onboarding is not configured/i.test(safe) ||
    /hosted flow template/i.test(safe) ||
    /Check the base URL/i.test(safe) ||
    /Check Airwallex credentials/i.test(safe)
  ) {
    redirect(`${PAYOUT_SETUP_PATH}?error=${encodeURIComponent(safe)}#payouts`);
  }

  // Quiet readiness failures stay on #payouts without flashing operator copy.
  if (
    /Stripe Connect is not ready/i.test(safe) ||
    /Stripe is not ready/i.test(safe) ||
    /turned off/i.test(safe) ||
    /does not list Airwallex/i.test(safe) ||
    /is not set to Airwallex/i.test(safe) ||
    /Save and enable the Airwallex/i.test(safe) ||
    /corridor collection route/i.test(safe) ||
    /payout setup is not available for this corridor/i.test(safe) ||
    (/Nothing was opened/i.test(safe) && /Stripe|Connect|portal|jurisdiction|corridor/i.test(safe))
  ) {
    redirect(`${PAYOUT_SETUP_PATH}#payouts`);
  }
  redirect(`${PAYOUT_SETUP_PATH}?error=${encodeURIComponent(safe)}#payouts`);
}

async function creatorPayoutRailGuard(userId: string) {
  const { resolvePayoutOnboardingRail } = await import("@/lib/payout-readiness");
  const { loadAirwallexConfig } = await import("@/lib/providers/airwallex-config");
  const { stripeConnectReady } = await import("@/lib/stripe-admin");
  const creator = await prisma.creator.findUnique({
    where: { userId },
    select: {
      locationCountry: true,
      payoutProfile: { select: { primaryCountryCode: true } },
      payoutGatewayAccounts: { select: GATEWAY_ACCOUNT_SELECT },
    },
  });
  if (!creator) {
    return { ok: false as const, error: "Create your Influencer Card before opening payout setup. Nothing was opened." };
  }
  const rail = await resolvePayoutOnboardingRail({
    locationCountry: creator.locationCountry,
    fallbackCountryCode: creator.payoutProfile?.primaryCountryCode,
    stripeConnectReady: await stripeConnectReady().catch(() => false),
    providerReady: Boolean(await loadAirwallexConfig().catch(() => null)),
    hasStripeConnectAccount: Boolean(gatewayAccountId(creator.payoutGatewayAccounts, "stripe")),
    hasProviderAccount: Boolean(gatewayAccountId(creator.payoutGatewayAccounts, "airwallex") || gatewayAccountId(creator.payoutGatewayAccounts, "kora")),
  });
  return { ok: true as const, rail };
}

export async function actionOpenConnectedAccount() {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(PAYOUT_SETUP_PATH)}&gate=connect`);
  const guard = await creatorPayoutRailGuard(account.id);
  if (!guard.ok) payoutSetupErrorRedirect(guard.error);
  if (!guard.rail.showProvider) {
    payoutSetupErrorRedirect(
      guard.rail.collectionProviderCode
        ? `This corridor collection route is ${guard.rail.collectionProviderCode}. Nothing was opened.`
        : "Connected-account payout setup is not available for this corridor. Nothing was opened.",
    );
  }
  // Kora pays a bank account or mobile money wallet saved on its own payout page.
  if (guard.rail.collectionProviderCode === "kora") redirect("/creator/earnings/kora");
  // Terms, account and bank details are set up step by step on the Airwallex payout page.
  redirect("/creator/earnings/airwallex");
}

export async function actionOpenConnect() {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(PAYOUT_SETUP_PATH)}&gate=connect`);
  const guard = await creatorPayoutRailGuard(account.id);
  if (!guard.ok) payoutSetupErrorRedirect(guard.error);
  if (!guard.rail.showStripe) {
    payoutSetupErrorRedirect(
      guard.rail.collectionProviderCode === "airwallex"
        ? "This corridor collection route is Airwallex. Nothing was opened."
        : "Stripe Connect payout setup is not available for this corridor. Nothing was opened.",
    );
  }
  const origin = getAppOrigin();
  const result = await openCreatorConnectOnboarding({
    userId: account.id,
    email: account.email,
    refreshUrl: `${origin}${PAYOUT_SETUP_PATH}#payouts`,
    returnUrl: `${origin}${PAYOUT_SETUP_PATH}?connected=1#payouts`,
  });
  if (!result.ok) payoutSetupErrorRedirect(result.error);
  redirect(result.url);
}
