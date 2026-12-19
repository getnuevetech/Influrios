import { actionSaveReferralProgram } from "@/app/admin/referrals/actions";
import type { AdminSession } from "@/lib/admin-auth";
import { canAccessModule, hasPermission } from "@/lib/admin-auth";
import { getReferralProgram, listReferralRegistrations } from "@/lib/referrals";
import { primaryShortHost } from "@/lib/short-link";

/** Marketing → Tracked links: which new accounts started from an influencer's short link. Tracking only, no reward. */
export async function ReferralSignupsPanel({ session, saved }: { session: AdminSession; saved?: boolean }) {
  if (!canAccessModule(session, "referrals")) return null;
  const canEdit = hasPermission(session, "referrals.edit");
  const [program, rows, host] = await Promise.all([
    getReferralProgram().catch(() => null),
    listReferralRegistrations().catch(() => []),
    primaryShortHost().catch(() => "inflr.me"),
  ]);
  const enabled = program?.enabled ?? false;
  return (
    <section id="referral-signups" className="mt-8 rounded-2xl border border-[#E4EBFF] bg-white p-4">
      <h2 className="font-display text-lg font-bold text-indigo">Referral sign-ups</h2>
      <p className="mt-1 text-sm text-muted">
        A new account that starts from an influencer&apos;s short link is logged here, so you can see who brings people in.
        Referrals are tracked only: no points or money are given.
      </p>
      {saved ? <p className="mt-2 text-sm font-semibold text-emerald-700">Saved.</p> : null}
      <form action={actionSaveReferralProgram} className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
          <input type="checkbox" name="enabled" value="1" defaultChecked={enabled} disabled={!canEdit} />
          Track referral sign-ups
        </label>
        {canEdit ? <button type="submit" className="btn-secondary !py-1.5 text-xs">Save</button> : null}
      </form>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No referral sign-ups yet.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {rows.map((row) => (
            <li key={row.id} className="py-2 text-sm text-indigo">
              <p className="font-semibold">{row.referrer.displayName}</p>
              <p className="text-xs text-muted">
                {host}/{row.shortLink.slug} · {row.referredEmail} · {row.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
