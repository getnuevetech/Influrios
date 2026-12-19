import type { AdminSession } from "@/lib/admin-auth";
import {
  AttributionSection,
  CountryDealRulesSection,
  DealSettingsNotice,
  DepositBandsSection,
  ProviderSection,
  ReviewLimitsSection,
  RevenueSharesSection,
  type DealSettingsParams,
} from "@/app/admin/marketplace/deal-settings";

/** Payment settings → Deal rules: the rules every deal follows (formerly the Marketplace settings page). */
export async function DealRulesPanel({ session, params }: { session: AdminSession; params: DealSettingsParams }) {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <p className="max-w-3xl text-sm text-muted">
        Review window, revisions, limits, kill fee, automatic milestone approval, revenue shares, attribution and each Live
        country&apos;s deal rules. Saving here never moves money a provider is already holding. Releases and payouts are on
        Payouts &amp; releases.
      </p>
      <DealSettingsNotice params={params} />
      <ReviewLimitsSection session={session} params={params} />
      <DepositBandsSection session={session} params={params} />
      <CountryDealRulesSection session={session} params={params} />
      <RevenueSharesSection session={session} params={params} />
      <AttributionSection session={session} params={params} />
      <ProviderSection session={session} params={params} />
    </div>
  );
}
