import Link from "next/link";
import { listCustomerInvoices } from "@/lib/stripe-admin";
import { redirect } from "next/navigation";
import { MemberPlanPage } from "@/components/plans/member-plan-page";
import { getAccountSession } from "@/lib/accounts";
import { getWorkspace } from "@/lib/business";
import { listAnnualOffers } from "@/lib/billing";
import { annualOfferViews, formatRenewalDate, parseBillingInterval } from "@/lib/billing-interval";
import { prisma } from "@/lib/db";
import { planPaymentHistory, scheduledChangeLabel } from "@/lib/billing-history";
import { loadPlanMatrix } from "@/lib/plan-matrix";
import { productSwitch } from "@/lib/product-switches";
import { corridorCountries } from "@/lib/corridor-countries";
import { loadSubscriptionTaxInputs, memberBillingCountry, notifyTaxGap, subscriptionTaxGates } from "@/lib/tax-settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Business billing & plans" };

type Props = { searchParams: Promise<{ error?: string; interval?: string; notice?: string }> };

export default async function BusinessBillingPage({ searchParams }: Props) {
  const params = await searchParams;
  const interval = parseBillingInterval(params.interval);
  const account = await getAccountSession();
  if (!account) {
    const next = interval === "year" ? "/business/billing?interval=year" : "/business/billing";
    redirect(`/login?next=${encodeURIComponent(next)}`);
  }
  const [matrix, workspace, portalOn, user, subscription, annual, profile, taxInputs] = await Promise.all([
    loadPlanMatrix("business"),
    getWorkspace(account.id).catch(() => null),
    productSwitch("customer_portal").catch(() => false),
    prisma.user.findUnique({ where: { id: account.id }, select: { stripeCustomerId: true } }).catch(() => null),
    prisma.subscriptionState.findFirst({ where: { userId: account.id }, orderBy: { updatedAt: "desc" } }).catch(() => null),
    listAnnualOffers().catch(() => ({})),
    prisma.businessProfile.findUnique({
      where: { userId: account.id },
      select: { verifiedCountryCode: true, geography: true },
    }).catch(() => null),
    loadSubscriptionTaxInputs(),
  ]);
  const currentCode = workspace?.plan ?? null;
  const billingCountry = memberBillingCountry({
    location: profile?.geography,
    verifiedCountryCode: profile?.verifiedCountryCode,
  });
  const views = annualOfferViews(annual);
  // Plan prices for the member's country (else the visitor's), from Payment settings > Pricing.
  const { countryPlanCards } = await import("@/lib/pricing/subscription");
  const { visitorCountry } = await import("@/lib/visitor-country");
  const cardCountry = billingCountry || ((await visitorCountry().catch(() => null))?.code ?? "");
  const countryCards = await countryPlanCards({ plans: matrix.plans, annualBySku: views.amounts, countryCode: cardCountry });
  const taxByCode = await subscriptionTaxGates(matrix.plans, billingCountry || "US").catch(() => ({} as Record<string, import("@/lib/tax-configuration").PlanTaxGate>));
  await Promise.all(
    matrix.plans.map((plan) => {
      const gate = taxByCode[plan.code];
      return gate?.kind === "unavailable" ? notifyTaxGap({ planCode: plan.code, missing: gate.missing }) : null;
    }),
  );
  const names = new Map(matrix.plans.flatMap((plan) => [[plan.sku, plan.name], [plan.code, plan.name]] as const));
  return (
    <MemberPlanPage
      audience="business"
      eyebrow="Business workspace"
      title="Business billing & plans"
      currentCode={currentCode}
      currentAmountCents={matrix.plans.find((plan) => plan.code === currentCode)?.amountCents ?? null}
      currentInterval={subscription?.billingInterval === "year" ? "year" : subscription ? "month" : null}
      renewalLabel={subscription?.currentPeriodEnd ? formatRenewalDate(subscription.currentPeriodEnd.toISOString()) : null}
      pendingLabel={scheduledChangeLabel(subscription, names)}
      subscriptionSku={subscription?.sku ?? null}
      hasSubscriptionReference={Boolean(subscription?.externalId)}
      interval={interval}
      annualBySku={countryCards.annualBySku}
      annualCheckoutBySku={views.checkout}
      matrix={{ ...matrix, plans: countryCards.plans }}
      history={await planPaymentHistory(account.id, names)}
      invoices={user?.stripeCustomerId ? await listCustomerInvoices(user.stripeCustomerId).catch(() => []) : []}
      portalOn={portalOn}
      hasCustomer={Boolean(user?.stripeCustomerId)}
      taxByCode={taxByCode}
      billingCountry={billingCountry}
      taxRules={taxInputs.rules}
      taxKeysByCode={taxInputs.keysByCode}
      countries={corridorCountries().map((country) => ({ code: country.code, name: country.name }))}
      subscriptionStatus={subscription?.status ?? null}
      subscriptionGateway={subscription?.provider ?? null}
      error={params.error}
      notice={params.notice}
      payout={
        <div className="mt-3 rounded-2xl border border-[#E4EBFF] bg-[#F8F6FF] px-4 py-3">
          <p className="text-sm font-semibold text-indigo">Collaboration payments</p>
          <p className="mt-1 text-sm text-muted">
            Funded deals and milestone releases live in your collaboration workspace. This page is only for your Influrios plan subscription.
          </p>
          <Link href="/collaboration/business" className="mt-2 inline-block text-sm font-semibold text-violet hover:underline">
            Open collaboration payments
          </Link>
        </div>
      }
    />
  );
}
