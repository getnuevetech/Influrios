import { actionRecordProviderTrace, actionSaveDeferredFunding, actionSaveLaunchApprovals, actionSaveProcessTimings, actionSaveSandboxTestAccounts } from "@/app/admin/payment-settings/actions";
import { AdminCollapse } from "@/components/admin-collapse";
import { hasPermission } from "@/lib/admin-auth";
import { requireAnyAdminModule } from "@/app/admin/guard";
import { getLaunchGate } from "@/lib/launch-gate";
import { loadProcessTimings } from "@/lib/process-timing";
import { stripeBillingMode } from "@/lib/stripe-admin";

/** Launch approvals, test deals, process clocks and funding paths: folded under the country routes. */
export async function LaunchControlsPanel() {
  const session = await requireAnyAdminModule(["gateways", "collab_finance", "marketplace"]);
  const canApprove = hasPermission(session, "marketplace.manage");
  const launchGate = await getLaunchGate().catch(() => null);
  const stripeMode = await stripeBillingMode().catch(() => "rejected" as const);
  const timing = await loadProcessTimings().catch(() => null);
  const approvals = [
    launchGate?.feeSchedulesApproved,
    launchGate?.taxTreatmentApproved,
    launchGate?.earningRefundPolicyApproved,
    launchGate?.providerRouteApproved,
  ].filter(Boolean).length;
  return (
    <div className="space-y-3">
      <AdminCollapse
        title="Before launch"
        subtitle={`${approvals} of 4 approvals saved · test transaction ${launchGate?.providerTraceReady ? "recorded" : "not recorded"}`}
      >
          <p className="mt-1 text-sm text-muted">
            Live collection stays off until all four approvals are saved and a reconciled payout trace and refund trace
            are recorded. Saving this form does not charge a deal.
          </p>
          <p className="mt-2 text-xs font-semibold text-indigo">
            Trace: {launchGate?.providerTraceReady ? "recorded" : "not recorded"}
          </p>
          {canApprove ? (
            <form action={actionSaveLaunchApprovals} className="mt-3 grid gap-2 text-sm">
              <label className="flex gap-2"><input type="checkbox" name="feeSchedulesApproved" defaultChecked={launchGate?.feeSchedulesApproved} /> Fee schedules approved</label>
              <label className="flex gap-2"><input type="checkbox" name="taxTreatmentApproved" defaultChecked={launchGate?.taxTreatmentApproved} /> Tax treatment approved</label>
              <label className="flex gap-2"><input type="checkbox" name="earningRefundPolicyApproved" defaultChecked={launchGate?.earningRefundPolicyApproved} /> Fee earning and refund policy approved</label>
              <label className="flex gap-2"><input type="checkbox" name="providerRouteApproved" defaultChecked={launchGate?.providerRouteApproved} /> Provider route approved</label>
              <input name="reason" required minLength={8} placeholder="Reason for this change" className="rounded-lg border px-3 py-2" aria-label="Reason for this change" />
              <button className="w-fit rounded-full bg-indigo px-4 py-2 text-xs font-bold text-white">Save approvals</button>
            </form>
          ) : (
            <p className="mt-2 text-xs text-muted">Finance can change these approvals.</p>
          )}
          <h3 className="mt-4 font-display text-base font-bold text-indigo">Test accounts before launch</h3>
          <p className="mt-1 text-sm text-muted">
            Stripe is using {stripeMode === "sandbox" ? "test keys" : stripeMode === "live" ? "live keys" : "no usable key"}. While Stripe
            uses test keys, a deal that collects through Stripe can be funded before the approvals above only when every party&apos;s
            email is listed here. Use it to run one test deal (fund, release, pay out, refund) and record the test transaction. It
            stops applying as soon as Stripe uses live keys.
          </p>
          {canApprove ? (
            <form action={actionSaveSandboxTestAccounts} className="mt-3 grid gap-2 text-sm">
              <textarea
                name="emails"
                rows={3}
                defaultValue={(launchGate?.sandboxTestEmails ?? []).join("\n")}
                placeholder="One email per line"
                aria-label="Test account emails"
                className="rounded-lg border px-3 py-2"
              />
              <input name="reason" required minLength={8} placeholder="Reason for this change" className="rounded-lg border px-3 py-2" aria-label="Reason for this change" />
              <button className="w-fit rounded-full bg-indigo px-4 py-2 text-xs font-bold text-white">Save test accounts</button>
            </form>
          ) : (
            <p className="mt-2 text-xs text-muted">{(launchGate?.sandboxTestEmails ?? []).length} test accounts listed.</p>
          )}
          {canApprove ? (
            <form action={actionRecordProviderTrace} className="mt-4 grid gap-2 border-t border-[#E4EBFF] pt-4 text-sm sm:grid-cols-2">
              <p className="sm:col-span-2 text-xs text-muted">
                Enter the amounts and redacted provider references from one test deal that was funded, paid out and refunded.
                The trace is stored only when collection equals the payout plus fees plus tax.
              </p>
              <input name="currency" required placeholder="Currency" className="rounded-lg border px-3 py-2" aria-label="Currency" />
              <input name="businessPaysCents" required inputMode="numeric" placeholder="Business pays, minor units" className="rounded-lg border px-3 py-2" aria-label="Business pays, minor units" />
              <input name="influencerReceivesCents" required inputMode="numeric" placeholder="Influencer receives, minor units" className="rounded-lg border px-3 py-2" aria-label="Influencer receives, minor units" />
              <input name="platformFeesTotalCents" required inputMode="numeric" placeholder="Platform fees, minor units" className="rounded-lg border px-3 py-2" aria-label="Platform fees, minor units" />
              <input name="taxCents" required inputMode="numeric" placeholder="Tax, minor units" className="rounded-lg border px-3 py-2" aria-label="Tax, minor units" />
              <input name="collectionRef" required minLength={4} placeholder="Collection reference" className="rounded-lg border px-3 py-2" aria-label="Collection reference" />
              <input name="holdingRef" required minLength={4} placeholder="Holding reference" className="rounded-lg border px-3 py-2" aria-label="Holding reference" />
              <input name="releaseRef" required minLength={4} placeholder="Release reference" className="rounded-lg border px-3 py-2" aria-label="Release reference" />
              <input name="payoutRef" required minLength={4} placeholder="Confirmed payout reference" className="rounded-lg border px-3 py-2" aria-label="Confirmed payout reference" />
              <input name="refundRef" required minLength={4} placeholder="Confirmed refund reference" className="rounded-lg border px-3 py-2 sm:col-span-2" aria-label="Confirmed refund reference" />
              <button className="w-fit rounded-full bg-indigo px-4 py-2 text-xs font-bold text-white">Record test transaction</button>
            </form>
          ) : null}
      </AdminCollapse>
      <AdminCollapse title="Process clocks" subtitle="Review windows, quote life, retries and reminders">
          <p className="mt-1 text-sm text-muted">
            These clocks start at the previous fixed values. A review window is copied onto a milestone when it is funded, and a quote expiry is copied when the deal is signed. The other clocks are read each time the job runs. The review window here is the default for every country; a country can override it under Marketplace settings → Jurisdictions. Attribution days stay on Marketplace settings. Login lockout, webhook signature age, and mail timeouts stay fixed.
          </p>
          {canApprove && timing ? (
            <form action={actionSaveProcessTimings} className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <label>Review window, hours<input name="reviewWindowHours" type="number" min={1} max={720} required defaultValue={timing.reviewWindowHours} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Review notice lead, hours<input name="reviewDeadlineLeadHours" type="number" min={1} max={168} required defaultValue={timing.reviewDeadlineLeadHours} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Quote life, hours<input name="quoteValidHours" type="number" min={1} max={2160} required defaultValue={timing.quoteValidHours} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Wait before re-checking an unconfirmed provider send, minutes<input name="unknownCommandMinutes" type="number" min={1} max={1440} required defaultValue={timing.unknownCommandMinutes} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Provider command attempts<input name="providerCommandMaxAttempts" type="number" min={1} max={10} required defaultValue={timing.providerCommandMaxAttempts} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Dispute reminder, hours<input name="disputeSlaHours" type="number" min={1} max={720} required defaultValue={timing.disputeSlaHours} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Hold warning, hours<input name="providerHoldWarnHours" type="number" min={1} max={2160} required defaultValue={timing.providerHoldWarnHours} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Stale funding, hours<input name="staleFundingHours" type="number" min={1} max={720} required defaultValue={timing.staleFundingHours} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Failed payout attempts<input name="failedPayoutMaxAttempts" type="number" min={1} max={10} required defaultValue={timing.failedPayoutMaxAttempts} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Failed payout waits, hours<input name="failedPayoutBackoffHours" required defaultValue={timing.failedPayoutBackoffHours.join(",")} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <label>Team proposal life, days<input name="teamProposalLifeDays" type="number" min={1} max={90} required defaultValue={timing.teamProposalLifeDays} className="mt-1 w-full rounded-lg border px-3 py-2" /></label>
              <button className="w-fit rounded-full bg-indigo px-4 py-2 text-xs font-bold text-white">Save process clocks</button>
            </form>
          ) : null}
      </AdminCollapse>
      <AdminCollapse title="Extra funding paths" subtitle="Cross-border, team funding, automatic approval, all-in budget">
          <p className="mt-1 text-sm text-muted">
            Each path stays off until it is saved here. Turning one on does not charge a deal and does not approve live collection.
          </p>
          {canApprove ? (
            <form action={actionSaveDeferredFunding} className="mt-3 grid gap-2 text-sm">
              <label className="flex gap-2"><input type="checkbox" name="crossBorderFundingEnabled" defaultChecked={launchGate?.crossBorderFundingEnabled} /> Cross-border funding</label>
              <label className="flex gap-2"><input type="checkbox" name="teamFundingEnabled" defaultChecked={launchGate?.teamFundingEnabled} /> Team funding</label>
              <label className="flex gap-2"><input type="checkbox" name="automaticMilestoneApprovalEnabled" defaultChecked={launchGate?.automaticMilestoneApprovalEnabled} /> Automatic milestone approval</label>
              <label className="flex gap-2"><input type="checkbox" name="automaticProviderSwitchingEnabled" defaultChecked={launchGate?.automaticProviderSwitchingEnabled} /> Automatic provider switching</label>
              <label className="flex gap-2"><input type="checkbox" name="allInBudgetEntryEnabled" defaultChecked={launchGate?.allInBudgetEntryEnabled} /> All-in budget entry</label>
              <p className="text-xs text-muted">
                Payout approval and the provider send live on Marketplace ledger → Payout release. Saving this form leaves those switches as they are.
              </p>
              <input name="reason" required minLength={8} placeholder="Reason for this change" className="rounded-lg border px-3 py-2" aria-label="Reason for this change" />
              <button className="w-fit rounded-full bg-indigo px-4 py-2 text-xs font-bold text-white">Save funding paths</button>
            </form>
          ) : null}
      </AdminCollapse>
    </div>
  );
}
