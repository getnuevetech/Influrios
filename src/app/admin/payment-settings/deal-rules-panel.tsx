import type { AdminSession } from "@/lib/admin-auth";
import { DealSettingsNotice, DealSwitchForm, ReviewLimitsSection, type DealSettingsParams } from "@/app/admin/marketplace/deal-settings";
import { DealClocksPanel } from "@/app/admin/payment-settings/launch-controls-panel";
import { hasPermission } from "@/lib/admin-auth";

/**
 * Payment settings -> Deal rules: the rules every deal follows, the same in every country. Which deal types a
 * country offers is on Pricing & policies; a country's gateway is on Country routes; its legal review is on Legal.
 */
export async function DealRulesPanel({ session, params }: { session: AdminSession; params: DealSettingsParams }) {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <p className="max-w-3xl text-sm text-muted">
        Review window, revisions, limits, kill fee, automatic milestone approval, process clocks and funding paths, the
        same for every country. Saving here never moves money a gateway is already holding. Releases and payouts are on
        Money operations.
      </p>
      <DealSettingsNotice params={params} />
      <DealSwitchForm
        name="journey_funding"
        label="New deal funding is open"
        help="The emergency stop for new deal deposits. Off refuses every new deposit; deals already funded can still be released, refunded or paid out."
        back="/admin/payment-settings?section=deal-rules"
        canManage={hasPermission(session, "marketplace.manage")}
      />
      <ReviewLimitsSection session={session} params={params} />
      <DealClocksPanel />
    </div>
  );
}
