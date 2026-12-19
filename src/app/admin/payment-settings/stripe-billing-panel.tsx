import { actionCheckStripeSandbox, actionPauseAnnualCode, actionSaveBillingSwitches, actionSyncPlanPrices } from "@/app/admin/billing/actions";
import type { AdminSession } from "@/lib/admin-auth";
import { canAccessModule, hasPermission } from "@/lib/admin-auth";
import { BILLING_CATALOG, getBillingStore, listAnnualOffers, listBillingPriceIds, planMonthlyPriceId } from "@/lib/billing";
import { annualCodesMissingPrice, annualOfferViews, dollarInputFromCents } from "@/lib/billing-interval";
import { listDiscountOffers } from "@/lib/discount-store";
import { listPlanCatalog } from "@/lib/entitlements-db";
import { AGENCY_DEFERRED } from "@/lib/plan-matrix";
import { productSwitch } from "@/lib/product-switches";
import { stripeBillingMode, stripeWebhookSecret } from "@/lib/stripe-admin";

/**
 * Stripe-only billing pieces, kept with the Stripe gateway on Providers: key and webhook status, the Stripe
 * customer portal, and the Stripe prices made from plan amounts. Plan payments themselves go through the payer's
 * country gateway, so nothing here decides who charges.
 */
export async function StripeBillingPanel({ session, params }: { session: AdminSession; params: Record<string, string | string[] | undefined> }) {
  if (!canAccessModule(session, "billing")) return null;
  const canEdit = hasPermission(session, "billing.edit");
  const canPauseCodes = hasPermission(session, "discounts.manage");
  const canSyncPrices = hasPermission(session, "plans.edit");
  const [mode, webhookSecret, store, portalOn, prices, annual, plans, discounts] = await Promise.all([
    stripeBillingMode(),
    stripeWebhookSecret().catch(() => null),
    getBillingStore(),
    productSwitch("customer_portal"),
    listBillingPriceIds(),
    listAnnualOffers().catch(() => ({}) as Awaited<ReturnType<typeof listAnnualOffers>>),
    listPlanCatalog().catch(() => []),
    listDiscountOffers().catch(() => ({ ok: false as const, offers: [] })),
  ]);
  const catalog = BILLING_CATALOG.filter((product) => !(AGENCY_DEFERRED && product.businessPlan === "AGENCY"));
  for (const product of catalog) {
    const code = product.creatorPlan ?? product.businessPlan;
    const auto = code ? await planMonthlyPriceId(product.sku, product.stripePriceEnv, code).catch(() => "") : "";
    if (auto) prices[product.sku] = auto;
  }
  const views = annualOfferViews(annual);
  const unpriced = annualCodesMissingPrice({
    offers: discounts.offers.map((offer) => ({
      id: offer.id,
      code: offer.displayCode,
      planCode: offer.planCode,
      planName: offer.planName,
      billingInterval: offer.billingInterval,
      lifecycle: offer.lifecycle,
    })),
    pricedSkus: Object.keys(views.checkout),
  });
  const planName = new Map(plans.map((plan) => [plan.code, plan.name]));
  const saved = typeof params.stripeBilling === "string" ? params.stripeBilling : "";
  const error = typeof params.stripeBillingError === "string" ? params.stripeBillingError : "";
  const keyLabel =
    mode === "sandbox" ? "sandbox key ready" : mode === "live" ? "live key ready" : mode === "rejected" ? "saved key invalid or unreadable" : "no Stripe key";
  return (
    <section id="stripe-billing" className="mx-auto max-w-5xl rounded-2xl border border-[#E4EBFF] bg-white p-5">
      <h2 className="font-display text-lg font-bold text-indigo">Stripe billing</h2>
      {saved ? <p className="mt-2 text-sm font-semibold text-emerald-700">Saved.</p> : null}
      {error ? <p className="mt-2 text-sm font-semibold text-rose-700">{error}</p> : null}
      <p className="mt-2 text-sm text-muted">
        Stripe: {keyLabel}. Webhook secret: {webhookSecret ? "saved" : "missing (add it on the Stripe card above)"}. Endpoint:
        /api/billing/webhook.{store.lastWebhookAt ? ` Last webhook: ${new Date(store.lastWebhookAt).toLocaleString("en-US", { timeZone: "America/Chicago", timeZoneName: "short" })}.` : " No webhook received yet."}
      </p>
      {canEdit ? (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <form action={actionSaveBillingSwitches} className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="customer_portal" defaultChecked={portalOn} className="accent-violet" />
              Allow the Stripe billing portal (Stripe subscribers only)
            </label>
            <button type="submit" className="btn-primary !py-2 text-sm">Save</button>
          </form>
          <form action={actionCheckStripeSandbox}>
            <button type="submit" className="btn-secondary !py-2 text-sm">Check Stripe sandbox</button>
          </form>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted">Stripe portal on: {portalOn ? "yes" : "no"}. Changing it needs the “Edit billing settings” feature.</p>
      )}
      <div className="mt-4 space-y-2 text-sm">
        <p className="font-semibold text-indigo">Stripe prices for plans</p>
        <p className="text-xs text-muted">
          Plan amounts come from Plans &amp; features, or from Pricing &amp; policies when it sets one. Stripe prices are made from them when a plan is saved, when the site
          starts, and before a Stripe checkout that needs one. Existing subscribers keep their price until they change plan.
        </p>
        {unpriced.length > 0 ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
            <p className="font-semibold">Annual discount codes for plans without a yearly price</p>
            <ul className="mt-2 space-y-2">
              {unpriced.map((code) => (
                <li key={code.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{code.code} applies to {code.planName} yearly, which has no yearly price yet.</span>
                  {canPauseCodes ? (
                    <form action={actionPauseAnnualCode}>
                      <button type="submit" name="offerId" value={code.id} className="rounded-full border border-amber-400 px-3 py-1 text-xs font-semibold">
                        Pause code
                      </button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <ul className="space-y-1 text-xs text-muted">
          {catalog.map((product) => {
            const code = product.creatorPlan ?? product.businessPlan ?? "";
            const yearly = annual[product.sku];
            return (
              <li key={product.sku}>
                {planName.get(code) || product.name}: monthly {prices[product.sku] ? "set up in Stripe" : "not set up yet"}
                {yearly?.amountCents
                  ? ` · yearly ${dollarInputFromCents(yearly.amountCents)} USD ${yearly.priceId ? "set up in Stripe" : "not set up yet"}`
                  : " · no yearly price"}
              </li>
            );
          })}
        </ul>
        {canSyncPrices ? (
          <form action={actionSyncPlanPrices}>
            <button type="submit" className="btn-secondary w-fit !py-2 text-sm">Check Stripe prices now</button>
          </form>
        ) : null}
      </div>
    </section>
  );
}
