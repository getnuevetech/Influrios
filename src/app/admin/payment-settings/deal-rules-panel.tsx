import type { AdminSession } from "@/lib/admin-auth";
import { DealSettingsNotice, ReviewLimitsSection, type DealSettingsParams } from "@/app/admin/marketplace/deal-settings";

/**
 * Payment settings -> Deal rules: the rules every deal follows, the same in every country. Which deal types a
 * country offers is on Pricing & policies; a country's gateway is on Country routes; its legal review is on Legal.
 */
export async function DealRulesPanel({ session, params }: { session: AdminSession; params: DealSettingsParams }) {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <p className="max-w-3xl text-sm text-muted">
        Review window, revisions, limits, kill fee and automatic milestone approval, the same for every country. Saving
        here never moves money a gateway is already holding. Releases and payouts are on Payouts &amp; releases.
      </p>
      <DealSettingsNotice params={params} />
      <ReviewLimitsSection session={session} params={params} />
    </div>
  );
}
