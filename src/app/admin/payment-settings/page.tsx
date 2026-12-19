import { PeerCollaborationPanel } from "@/app/admin/payment-settings/peer-collaboration-panel";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminFeesPanel } from "@/app/admin/fees/fees-panel";
import { AdminGatewaysPanel } from "@/app/admin/gateways/gateways-panel";
import { AccountRolesPanel } from "@/app/admin/payment-settings/account-roles-panel";
import { AirwallexGoLivePanel } from "@/app/admin/payment-settings/airwallex-go-live-panel";
import { CountryRoutesPanel } from "@/app/admin/payment-settings/country-routes-panel";
import { FlowReadinessPanel } from "@/app/admin/payment-settings/flow-readiness-panel";
import { RouteAuditPanel } from "@/app/admin/payment-settings/route-audit-panel";
import {
  PAYMENT_SETTINGS_TABS,
  normalizePaymentSettingsSection,
  paymentSettingsHref,
  visiblePaymentSettingsSections,
  type PaymentSettingsSection,
} from "@/app/admin/payment-settings/owner";
import { PaymentSwitchesPanel } from "@/app/admin/payment-switches/switches-panel";
import { DiscountCodesPanel } from "@/app/admin/payment-settings/discount-codes-panel";
import { TaxPoliciesPanel } from "@/app/admin/payment-settings/tax-panel";
import { PricingPanel } from "@/app/admin/payment-settings/pricing-panel";
import { DealRulesPanel } from "@/app/admin/payment-settings/deal-rules-panel";
import { DealSettingsNotice, DepositBandsSection, ExchangeRatesSection, ProviderSection, type DealSettingsParams } from "@/app/admin/marketplace/deal-settings";
import { DealTypesPanel } from "@/app/admin/payment-settings/deal-types-panel";
import { TaxCollectedPanel } from "@/app/admin/payment-settings/tax-collected-panel";
import { StripeBillingPanel } from "@/app/admin/payment-settings/stripe-billing-panel";
import { canAccessModule, getAdminSession, hasPermission } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Payment settings · Admin" };

function PaymentSettingsNav({
  section,
  allowed,
}: {
  section: PaymentSettingsSection;
  allowed: PaymentSettingsSection[];
}) {
  return (
    <nav className="flex flex-wrap gap-2" aria-label="Payment settings">
      {PAYMENT_SETTINGS_TABS.filter((tab) => allowed.includes(tab.id)).map((tab) => (
        <Link
          key={tab.id}
          href={paymentSettingsHref(tab.id)}
          className={`rounded-full px-4 py-2 text-sm font-bold ${
            tab.id === section ? "bg-[#5836D6] text-white" : "bg-white text-indigo"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export default async function PaymentSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const requestedRaw = typeof params.section === "string" ? params.section : undefined;
  const requested = normalizePaymentSettingsSection(requestedRaw);
  const session = await getAdminSession();
  if (!session) {
    const next = paymentSettingsHref(requested ?? "routes");
    redirect(`/admin/login?next=${encodeURIComponent(next)}`);
  }
  const allowed = visiblePaymentSettingsSections((module) => canAccessModule(session, module));
  const fallback = allowed.includes("routes") ? "routes" : allowed[0];
  if (!fallback) redirect("/admin?error=forbidden");
  if (requestedRaw && !requested) redirect(paymentSettingsHref(fallback));
  if (requested && !allowed.includes(requested)) redirect("/admin?error=forbidden");
  const section = requested ?? fallback;
  const panelParams = Promise.resolve(params);
  const canFinance = canAccessModule(session, "collab_finance");
  const canCommerce = canAccessModule(session, "commerce");
  const canMarketplace = canAccessModule(session, "marketplace");
  const canSwitches = canMarketplace || canFinance;
  const canTax = canAccessModule(session, "tax");
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const dealParams: DealSettingsParams = {
    mktSaved: one(params.mktSaved),
    mktError: one(params.mktError),
    code: one(params.code),
    wiseRate: one(params.wiseRate),
    wiseCurrency: one(params.wiseCurrency),
  };

  return (
    <div className="space-y-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-indigo">Payment settings</h1>
          <p className="mt-2 max-w-3xl text-sm text-muted">
            Providers and connections, account roles, country routes, deal rules, pricing &amp; policies (country prices, tax, fee rules and which deal types each country offers) and discount codes. Saving a form does not
            start a charge or move money that is already with a provider.
          </p>
        </div>
        <PaymentSettingsNav section={section} allowed={allowed} />
      </div>
      {section === "providers" ? (
        <>
          <AdminGatewaysPanel searchParams={panelParams} />
          <StripeBillingPanel session={session} params={params} />
          <FlowReadinessPanel />
          {canMarketplace ? (
            <div className="mx-auto max-w-5xl space-y-3">
              <DealSettingsNotice params={dealParams} />
              <DepositBandsSection session={session} params={dealParams} />
              <ExchangeRatesSection session={session} params={dealParams} />
              <ProviderSection session={session} params={dealParams} />
            </div>
          ) : null}
        </>
      ) : null}
      {section === "roles" ? (
        <>
          {typeof params.error === "string" ? (
            <p className="mx-auto max-w-5xl rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{params.error}</p>
          ) : null}
          {params.saved === "operations-account" || params.saved === "subscription-account" || params.saved === "tax-account" ? (
            <p className="mx-auto max-w-5xl rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
              {params.saved === "operations-account" ? "Operations" : params.saved === "tax-account" ? "Tax" : "Subscription"} account saved.
            </p>
          ) : null}
          {params.saved === "tax-moved" ? (
            <p className="mx-auto max-w-5xl rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
              Waiting tax moved for {typeof params.moved === "string" ? params.moved : "0"} deal(s); the hourly check moves any rest.
            </p>
          ) : null}
          {typeof params.saved === "string" && params.saved.startsWith("stripe-") ? (
            <p className="mx-auto max-w-5xl rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
              Back from Stripe. The account status is shown below.
            </p>
          ) : null}
          {params.saved === "reconciliation" || params.saved === "explained" ? (
            <p className="mx-auto max-w-5xl rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
              {params.saved === "reconciliation" ? "Balance check done." : "Explanation saved."}
            </p>
          ) : null}
          <AccountRolesPanel />
          <AirwallexGoLivePanel />
        </>
      ) : null}
      {section === "routes" ? (
        <>
          <CountryRoutesPanel searchParams={panelParams} canAddCountry={canFinance} />
          {canFinance ? (
            <div className="mx-auto max-w-5xl">
              <RouteAuditPanel />
            </div>
          ) : null}
        </>
      ) : null}
      {section === "deal-rules" ? <DealRulesPanel session={session} params={dealParams} /> : null}
      {section === "tax" ? (
        <>
          {/* One page for every price, fee rule and policy: country prices and tax, deal fee rules, which deal
              types each country offers, influencer collaboration fees and the payment switches. */}
          {canTax ? <PricingPanel /> : null}
          {canTax ? <TaxPoliciesPanel /> : null}
          {canCommerce ? <AdminFeesPanel searchParams={panelParams} /> : null}
          {canMarketplace ? <DealTypesPanel canManage={canMarketplace && hasPermission(session, "marketplace.manage")} saved={one(params.dealTypesSaved)} error={one(params.dealTypesError)} /> : null}
          {canCommerce ? <PeerCollaborationPanel canManage={canCommerce} /> : null}
          {canSwitches ? <PaymentSwitchesPanel searchParams={panelParams} /> : null}
          {canTax ? <TaxCollectedPanel /> : null}
        </>
      ) : null}
      {section === "discounts" ? <DiscountCodesPanel /> : null}
      {section === "audit" ? (
        <p className="mx-auto max-w-5xl text-sm text-muted">
          Configuration edits are draft versions. They do not rewrite signed prices or historical ledger rows.
        </p>
      ) : null}
    </div>
  );
}
