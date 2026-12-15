import { BillingActivity } from "@/app/admin/billing/billing-activity";
import { SubscriptionsShell } from "@/app/admin/subscriptions/shell";
import { requireAdminPage } from "@/app/admin/guard";
import { canAccessModule, hasPermission } from "@/lib/admin-auth";
import { presentCheckoutSession, presentPlanCharge } from "@/lib/admin-subscription-view";
import { BILLING_CATALOG, getBillingStore, getProduct, listAnnualOffers, listBillingPriceIds, planMonthlyPriceId } from "@/lib/billing";
import { annualCodesMissingPrice, annualOfferViews, dollarInputFromCents } from "@/lib/billing-interval";
import { prisma } from "@/lib/db";
import { listDiscountOffers } from "@/lib/discount-store";
import { listPlanCatalog } from "@/lib/entitlements-db";
import { AGENCY_DEFERRED } from "@/lib/plan-matrix";
import { productSwitch } from "@/lib/product-switches";
import { stripeBillingMode } from "@/lib/stripe-admin";
import { gatewayConfirmsCharges } from "@/lib/providers";
import { airwallexEnvironment, loadAirwallexConfig } from "@/lib/providers/airwallex-config";

export const dynamic = "force-dynamic";
export const metadata = { title: "Billing activity · Admin" };

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

export default async function AdminBillingPage({ searchParams }: Props) {
  const session = await requireAdminPage("billing");
  const canEdit = hasPermission(session, "billing.edit");
  const showPlans = canAccessModule(session, "plans");
  const params = await searchParams;
  const store = await getBillingStore();
  const [portalOn, paidMentoringOn, prices, stripeMode, plans, annual, discounts, charges, airwallex] = await Promise.all([
    productSwitch("customer_portal"),
    productSwitch("paid_mentoring"),
    listBillingPriceIds(),
    stripeBillingMode(),
    listPlanCatalog().catch(() => []),
    listAnnualOffers().catch(() => ({})),
    listDiscountOffers().catch(() => ({ ok: false as const, offers: [] })),
    // Plan payments on every gateway other than Stripe checkout: pay-link periods, renewals and plan changes.
    prisma.subscriptionCharge.findMany({ orderBy: { createdAt: "desc" }, take: 100 }).catch(() => []),
    loadAirwallexConfig().catch(() => null),
  ]);
  const airwallexMode = airwallex ? (airwallexEnvironment(airwallex.baseUrl) === "sandbox" ? "Sandbox" : "Live") : "Not configured";
  // Monthly price per catalog plan: the price created from the plan amount, else the older saved mapping.
  for (const product of BILLING_CATALOG) {
    const code = product.creatorPlan ?? product.businessPlan;
    const auto = code ? await planMonthlyPriceId(product.sku, product.stripePriceEnv, code).catch(() => "") : "";
    if (auto) prices[product.sku] = auto;
  }
  const views = annualOfferViews(annual);
  const unpricedAnnualCodes = annualCodesMissingPrice({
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
  const userIds = [
    ...new Set([...store.sessions.map((item) => item.userId), ...charges.map((item) => item.userId)].filter((id): id is string => Boolean(id))),
  ];
  const slugs = [...new Set(store.sessions.map((item) => item.creatorSlug).filter((id): id is string => Boolean(id)))];
  const [users, creators] = await Promise.all([
    userIds.length
      ? prisma.user
          .findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true, creator: { select: { displayName: true } } } })
          .catch(() => [])
      : [],
    slugs.length
      ? prisma.creator.findMany({ where: { slug: { in: slugs } }, select: { slug: true, displayName: true } }).catch(() => [])
      : [],
  ]);
  const userById = new Map(users.map((user) => [user.id, user]));
  const creatorBySlug = new Map(creators.map((creator) => [creator.slug, creator]));
  const stripeSessions = store.sessions.map((item) => {
    const user = item.userId ? userById.get(item.userId) : undefined;
    const creator = item.creatorSlug ? creatorBySlug.get(item.creatorSlug) : undefined;
    const product = getProduct(item.sku);
    return presentCheckoutSession({
      ...item,
      accountName: creator?.displayName || user?.name || "",
      planName: product?.name ?? planName.get(item.sku) ?? item.sku,
      stripeMode,
    });
  });
  const chargeRows = charges.map((charge) => {
    const user = userById.get(charge.userId);
    const product = getProduct(charge.sku);
    return presentPlanCharge({
      ...charge,
      accountName: user?.creator?.displayName || user?.name || "",
      email: user?.email ?? "",
      planName: product?.name ?? planName.get(charge.sku) ?? charge.sku,
      environment: gatewayConfirmsCharges(charge.gateway) ? airwallexMode : "",
      confirmable: gatewayConfirmsCharges(charge.gateway),
    });
  });
  const sessions = [...stripeSessions, ...chargeRows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const gateways = [
    { name: "Stripe", mode: stripeMode === "sandbox" ? "Sandbox" : stripeMode === "live" ? "Live" : stripeMode === "rejected" ? "Key unreadable" : "Not configured" },
    { name: "Airwallex", mode: airwallexMode },
  ];

  return (
    <SubscriptionsShell active="billing" showPlans={showPlans} showBilling>
      {params.saved ? (
        <p className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">Saved.</p>
      ) : null}
      {params.error ? (
        <p className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{params.error}</p>
      ) : null}
      <BillingActivity
        canEdit={canEdit}
        canConfirmCharges={hasPermission(session, "billing.confirm_charges")}
        canPauseCodes={hasPermission(session, "discounts.manage")}
        canSyncPrices={hasPermission(session, "plans.edit")}
        stripeMode={stripeMode}
        gateways={gateways}
        portalOn={portalOn}
        paidMentoringOn={paidMentoringOn}
        prices={prices}
        annual={Object.fromEntries(Object.entries(annual).flatMap(([sku, offer]) => offer ? [[sku, { amount: dollarInputFromCents(offer.amountCents), priceId: offer.priceId }]] : []))}
        unpricedAnnualCodes={unpricedAnnualCodes}
        catalog={BILLING_CATALOG.filter((product) => !(AGENCY_DEFERRED && product.businessPlan === "AGENCY")).map((product) => {
          // Show the saved Influrios price (Admin → Plans & features), which is what checkout charges.
          const code = product.creatorPlan ?? product.businessPlan ?? "";
          const saved = plans.find((plan) => plan.code === code);
          return {
            sku: product.sku,
            name: saved?.name || product.name,
            audience: product.audience,
            priceLabel: saved && saved.amountCents > 0 ? `$${(saved.amountCents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}/mo` : product.priceLabel,
            mapsTo: code,
          };
        })}
        sessions={sessions}
        overrides={store.creatorOverrides}
        webhookSecretSet={Boolean(process.env.STRIPE_WEBHOOK_SECRET)}
        stripeSecretSet={Boolean(process.env.STRIPE_SECRET_KEY)}
        lastWebhookAt={store.lastWebhookAt}
      />
    </SubscriptionsShell>
  );
}
