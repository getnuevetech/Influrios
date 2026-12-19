import { actionQueueApplicationExpireSweep, actionSaveCollabRules } from "@/app/admin/collaboration-ops/actions";
import { canAccessModule, getAdminSession, hasPermission } from "@/lib/admin-auth";
import { getCollabControlPlane } from "@/lib/collab-control-plane";
import { formatMoney } from "@/lib/money";
import { productSwitch } from "@/lib/product-switches";

const field = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo";

/**
 * One part of the collaboration rules, shown on the page it governs: dual approval on Trust, mentorship on Plans &
 * features, guest limits on Guest gates, application expiry on the Opportunity board. Shown to admins with
 * Collaboration finance access; each save is a numbered version in the audit log.
 */
export async function CollabRulesForm({ part, saved = false }: { part: "dual" | "mentorship" | "guest" | "expire"; saved?: boolean }) {
  const session = await getAdminSession();
  if (!session || !canAccessModule(session, "collab_finance")) return null;
  const canManage = hasPermission(session, "collab_finance.manage");
  const canHighRisk = hasPermission(session, "collab_finance.high_risk");
  const [plane, paidMentoringOn] = await Promise.all([getCollabControlPlane(), productSwitch("paid_mentoring")]);
  const titles = {
    dual: "Second admin for large money changes",
    mentorship: "Mentorship",
    guest: "Guest collaboration limits",
    expire: "Close old applications",
  } as const;
  return (
    <section id="collab-rules" className="rounded-2xl border border-[#E4EBFF] bg-white p-5">
      <h2 className="font-display text-lg font-bold text-indigo">{titles[part]}</h2>
      {saved ? <p className="mt-1 text-sm font-semibold text-emerald-700">Saved.</p> : null}
      <form action={actionSaveCollabRules} className="mt-3 grid gap-4 sm:grid-cols-2">
        <input type="hidden" name="part" value={part} />
        {part === "dual" ? (
          <>
            <p className="text-xs text-muted sm:col-span-2">
              A manual money change at or above this amount needs a second admin to approve it. Now {formatMoney(plane.dualApprovalThresholdCents)}.
            </p>
            <label className="text-xs font-semibold text-muted">
              Threshold (USD)
              <input name="dualApprovalUsd" type="number" min={0} step="0.01" defaultValue={(plane.dualApprovalThresholdCents / 100).toFixed(2)} disabled={!canManage} className={field} />
            </label>
            <label className="text-xs font-semibold text-muted">
              Your admin password (needed to change the threshold)
              <input name="stepUpPassword" type="password" autoComplete="current-password" disabled={!canHighRisk} placeholder={canHighRisk ? "Re-enter your admin password" : "Needs high-risk permission"} className={field} />
            </label>
          </>
        ) : null}
        {part === "mentorship" ? (
          <>
            <label className="flex items-center gap-2 text-xs font-semibold text-indigo sm:col-span-2">
              <input type="checkbox" name="mentorshipEnabled" value="1" defaultChecked={plane.mentorship.enabled} disabled={!canManage} />
              Mentorship is on
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-indigo sm:col-span-2">
              <input type="checkbox" name="paidMentoring" value="1" defaultChecked={paidMentoringOn} disabled={!canManage} />
              Allow paid mentorship sessions
            </label>
            <p className="-mt-3 text-xs text-muted sm:col-span-2">
              Off means community mentoring only. The session price is the mentorship row on Pricing &amp; policies, charged
              through the gateway of the mentee&apos;s country. A session stays unpaid until that gateway confirms the payment.
            </p>
            <label className="text-xs font-semibold text-muted">
              Mentors need at least this many followers
              <input name="minFollowers" type="number" min={0} defaultValue={plane.mentorship.minFollowers} disabled={!canManage} className={field} />
            </label>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-indigo">
                <input type="checkbox" name="requireIdentityVerified" value="1" defaultChecked={plane.mentorship.requireIdentityVerified} disabled={!canManage} />
                Mentors must be ID verified
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-indigo">
                <input type="checkbox" name="requireGlobalPayoutReady" value="1" defaultChecked={plane.mentorship.requireGlobalPayoutReady} disabled={!canManage} />
                Mentors must be ready for payouts
              </label>
            </div>
            <label className="text-xs font-semibold text-muted sm:col-span-2">
              Note shown to influencers
              <textarea name="mentorshipNotes" rows={2} defaultValue={plane.mentorship.notes} disabled={!canManage} className={field} />
            </label>
          </>
        ) : null}
        {part === "guest" ? (
          <>
            <p className="text-xs text-muted sm:col-span-2">How many proposals and applications a guest can start before a soft prompt, and before sign-up is required.</p>
            {(
              [
                ["proposeSoft", "Proposals before the soft prompt", plane.guestCollab.proposeSoft],
                ["proposeHard", "Proposals before sign-up is required", plane.guestCollab.proposeHard],
                ["applySoft", "Applications before the soft prompt", plane.guestCollab.applySoft],
                ["applyHard", "Applications before sign-up is required", plane.guestCollab.applyHard],
              ] as const
            ).map(([name, label, value]) => (
              <label key={name} className="text-xs font-semibold text-muted">
                {label}
                <input name={name} type="number" min={1} defaultValue={value} disabled={!canManage} className={field} />
              </label>
            ))}
          </>
        ) : null}
        {part === "expire" ? (
          <>
            <p className="text-xs text-muted sm:col-span-2">
              Manual leaves closing to the hub button. Auto closes open applications after the number of days below.
            </p>
            <label className="text-xs font-semibold text-muted">
              Mode
              <select name="applicationExpireMode" defaultValue={plane.applicationExpire.mode} disabled={!canManage} className={field}>
                <option value="manual">Manual (hub button only)</option>
                <option value="auto">Auto (after the days below)</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-muted">
              Close after (days)
              <input name="applicationExpireAfterDays" type="number" min={1} max={365} defaultValue={plane.applicationExpire.afterDays} disabled={!canManage} className={field} />
            </label>
          </>
        ) : null}
        {canManage ? (
          <button type="submit" className="btn-primary w-fit !px-4 !py-2 text-sm sm:col-span-2">
            Save
          </button>
        ) : null}
      </form>
    </section>
  );
}

/** Jobs: close old applications now (also runs on its own when the mode is Auto). */
export async function CloseApplicationsNow() {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "collab_finance.manage")) return null;
  return (
    <form action={actionQueueApplicationExpireSweep}>
      <button type="submit" className="btn-secondary !py-1.5 text-xs">
        Close old applications now
      </button>
    </form>
  );
}
