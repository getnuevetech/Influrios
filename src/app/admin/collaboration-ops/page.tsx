import Link from "next/link";
import { jobWhen } from "@/lib/job-labels";
import { actionQueueApplicationExpireSweep, actionSaveCollabControlPlane } from "@/app/admin/collaboration-ops/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { AdminCollapse } from "@/components/admin-collapse";
import { hasPermission } from "@/lib/admin-auth";
import {
  accountPurposeCatalog,
  getCollabControlPlane,
  listCorridorsForAdmin,
} from "@/lib/collab-control-plane";
import { formatMoney, formatStoredMoney } from "@/lib/money";
import { ledgerTotals } from "@/lib/marketplace-ledger";
import { prisma } from "@/lib/db";
import { FEE_TYPE_LABELS, type FeeType } from "@/lib/collaboration-fees";
import type { FeeTypeAmount } from "@/lib/ledger";

export const dynamic = "force-dynamic";
export const metadata = { title: "Collaboration operations · Admin" };

type Props = { searchParams: Promise<{ saved?: string; error?: string; swept?: string }> };

function formatFeesByType(feesByType: FeeTypeAmount[], currency: string, totalCents: number) {
  if (feesByType.length === 0) return formatStoredMoney(totalCents, currency);
  if (feesByType.length === 1) {
    const only = feesByType[0];
    const label = FEE_TYPE_LABELS[only.feeType as FeeType] ?? only.feeType;
    return `${label} ${formatStoredMoney(only.amountCents, currency)}`;
  }
  const parts = feesByType.map((row) => {
    const label = FEE_TYPE_LABELS[row.feeType as FeeType] ?? row.feeType;
    return `${label} ${formatStoredMoney(row.amountCents, currency)}`;
  });
  return `${formatStoredMoney(totalCents, currency)} (${parts.join("; ")})`;
}

export default async function AdminCollaborationOpsPage({ searchParams }: Props) {
  const session = await requireAdminPage("collab_finance");
  const canManage = hasPermission(session, "collab_finance.manage");
  const canHighRisk = hasPermission(session, "collab_finance.high_risk");
  const params = await searchParams;
  const [plane, corridors, purposes, totals, recentAudits] = await Promise.all([
    getCollabControlPlane(),
    listCorridorsForAdmin().catch(() => []),
    Promise.resolve(accountPurposeCatalog()),
    ledgerTotals().catch(() => [] as Awaited<ReturnType<typeof ledgerTotals>>),
    prisma.auditLog
      .findMany({
        where: {
          OR: [
            { action: { startsWith: "corridor." } },
            { action: "collab.control_plane.save" },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: 12,
      })
      .catch(() => []),
  ]);

  const activeCorridors = corridors.filter((row) => row.active).length;
  const suspendedCorridors = corridors.length - activeCorridors;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
          ← Admin
        </Link>
        <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Collaboration operations</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted">
          Rules for how collaborations run: who can mentor, how much guests can do before signing up, when old
          applications close, and the amount above which a manual money change needs a second admin. Every save
          is kept as a numbered version in the history below.
        </p>
      </div>

      {params.saved ? <p className="text-sm font-semibold text-emerald-700">Settings saved (version {plane.version}).</p> : null}
      {params.swept ? (
        <p className="text-sm font-semibold text-emerald-700">
          Closing old applications now
          {plane.applicationExpire.mode === "manual" ? " (nothing closes while this is set to Manual)" : ""}.
        </p>
      ) : null}
      {params.error ? <p className="text-sm font-semibold text-amber-800">{params.error}</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Settings version", value: `v${plane.version}` },
          { label: "Active corridors", value: String(activeCorridors) },
          { label: "Suspended corridors", value: String(suspendedCorridors) },
          {
            label: "Dual-approval threshold",
            value: formatMoney(plane.dualApprovalThresholdCents),
          },
        ].map((card) => (
          <div key={card.label} className="rounded-2xl border border-[#E4EBFF] bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted">{card.label}</p>
            <p className="mt-1 font-display text-xl font-bold text-indigo">{card.value}</p>
          </div>
        ))}
      </div>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[
          { href: "/admin/payment-settings?section=routes", title: "Country routes", blurb: "Suspend / activate country matrix" },
          { href: "/admin/payment-settings?section=fees", title: "Fees & policies", blurb: "Versioned commission matrix" },
          { href: "/admin/payment-settings?section=providers", title: "Providers", blurb: "Gateway readiness by country" },
          { href: "/admin/contract-ledger", title: "Financial reports", blurb: "Ledger totals & monthly report" },
          { href: "/admin/trust", title: "Risk / disputes", blurb: "Mediation & dual-approval decisions" },
          { href: "/admin/guests", title: "Guest profile gates", blurb: "Discover/profile soft & hard stops" },
          { href: "/admin/pairings", title: "Influencer pairings", blurb: "Suggested influencer-to-influencer collaborations" },
        ].map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="rounded-2xl border border-[#E4EBFF] bg-white p-4 transition hover:border-violet"
          >
            <p className="font-display text-base font-bold text-indigo">{link.title}</p>
            <p className="mt-1 text-xs text-muted">{link.blurb}</p>
          </Link>
        ))}
      </section>

      <AdminCollapse title="Risk controls & eligibility">
        <h2 className="sr-only">Risk controls & eligibility</h2>
        <p className="mt-1 text-xs text-muted">
          A manual money change at or above the threshold needs a second admin to approve it. Mentorship and guest
          limits apply on the member pages as soon as you save.
        </p>
        <form action={actionSaveCollabControlPlane} className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-muted">
            Dual-approval threshold (USD)
            <input
              name="dualApprovalUsd"
              type="number"
              min={0}
              step="0.01"
              defaultValue={(plane.dualApprovalThresholdCents / 100).toFixed(2)}
              disabled={!canManage}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="text-xs font-semibold text-muted">
            Mentorship min followers
            <input
              name="minFollowers"
              type="number"
              min={0}
              defaultValue={plane.mentorship.minFollowers}
              disabled={!canManage}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-indigo sm:col-span-2">
            <input
              type="checkbox"
              name="mentorshipEnabled"
              value="1"
              defaultChecked={plane.mentorship.enabled}
              disabled={!canManage}
            />
            Mentorship module enabled
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-indigo">
            <input
              type="checkbox"
              name="requireIdentityVerified"
              value="1"
              defaultChecked={plane.mentorship.requireIdentityVerified}
              disabled={!canManage}
            />
            Mentors require identity verified
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-indigo">
            <input
              type="checkbox"
              name="requireGlobalPayoutReady"
              value="1"
              defaultChecked={plane.mentorship.requireGlobalPayoutReady}
              disabled={!canManage}
            />
            Mentors require Global Payout Ready
          </label>
          <label className="text-xs font-semibold text-muted sm:col-span-2">
            Mentorship notes
            <textarea
              name="mentorshipNotes"
              rows={2}
              defaultValue={plane.mentorship.notes}
              disabled={!canManage}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>

          <h3 className="font-display text-sm font-bold text-indigo sm:col-span-2">Guest collab thresholds</h3>
          {(
            [
              ["proposeSoft", "Propose soft", plane.guestCollab.proposeSoft],
              ["proposeHard", "Propose hard", plane.guestCollab.proposeHard],
              ["applySoft", "Apply soft", plane.guestCollab.applySoft],
              ["applyHard", "Apply hard", plane.guestCollab.applyHard],
            ] as const
          ).map(([name, label, value]) => (
            <label key={name} className="text-xs font-semibold text-muted">
              {label}
              <input
                name={name}
                type="number"
                min={1}
                defaultValue={value}
                disabled={!canManage}
                className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
              />
            </label>
          ))}

          <h3 className="font-display text-sm font-bold text-indigo sm:col-span-2">
            Marketplace application expire
          </h3>
          <p className="text-[11px] text-muted sm:col-span-2">
            Manual keeps EXPIRED as a hub button only. Auto expires open applications (REQUESTED → NEGOTIATING)
            after the configured age via the expire sweep job.
          </p>
          <label className="text-xs font-semibold text-muted">
            Expire mode
            <select
              name="applicationExpireMode"
              defaultValue={plane.applicationExpire.mode}
              disabled={!canManage}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            >
              <option value="manual">Manual (hub button only)</option>
              <option value="auto">Auto (sweep after N days)</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-muted">
            Auto-expire after (days)
            <input
              name="applicationExpireAfterDays"
              type="number"
              min={1}
              max={365}
              defaultValue={plane.applicationExpire.afterDays}
              disabled={!canManage}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>

          {canManage ? (
            <div className="sm:col-span-2 space-y-3">
              <label className="block text-xs font-semibold text-muted">
                Confirm password (only if you change the dual-approval threshold)
                <input
                  name="stepUpPassword"
                  type="password"
                  autoComplete="current-password"
                  disabled={!canHighRisk}
                  placeholder={canHighRisk ? "Re-enter your admin password" : "Threshold changes need high-risk permission"}
                  className="mt-1 w-full max-w-md rounded-lg border border-border px-3 py-2 text-sm text-indigo"
                />
              </label>
              {!canHighRisk ? (
                <p className="text-xs text-amber-800">
                  You can save the other settings. Changing the threshold needs the Collab finance · High-risk
                  permission; ask a Super or Collab Finance admin.
                </p>
              ) : null}
              <button type="submit" className="btn-primary !px-4 !py-2 text-sm">
                Save settings
              </button>
            </div>
          ) : null}
        </form>
        {canManage ? (
          <form action={actionQueueApplicationExpireSweep} className="mt-4 border-t border-[#E4EBFF] pt-4">
            <p className="text-xs text-muted">
              Current mode: <span className="font-semibold text-indigo">{plane.applicationExpire.mode}</span>
              {plane.applicationExpire.mode === "auto"
                ? ` · ${plane.applicationExpire.afterDays} day(s)`
                : " · switch to Auto to close old applications"}
            </p>
            <button type="submit" className="btn-secondary mt-2 !py-2 text-sm">
              Close old applications now
            </button>
          </form>
        ) : null}
      </AdminCollapse>

      <AdminCollapse title="Account purposes">
        <h2 className="sr-only">Account purposes</h2>
        <p className="mt-1 text-xs text-muted">
          Logical domains from P4. Mapping provider wallets to these purposes is ops-owned; creator funds must not sit
          in Operations except earned fees.
        </p>
        <ul className="mt-4 space-y-3">
          {purposes.map((row) => (
            <li key={row.purpose} className="rounded-xl bg-[#F4F7FF] px-3 py-2">
              <p className="text-sm font-bold text-indigo">
                {row.purpose} · {row.label}
              </p>
              <p className="text-xs text-muted">{row.hint}</p>
            </li>
          ))}
        </ul>
      </AdminCollapse>

      <AdminCollapse title="Financial snapshot">
        <h2 className="sr-only">Financial snapshot</h2>
        <p className="mt-1 text-xs text-muted">
          Live ledger totals (provider-held). Full monthly report lives on Contract ledger when the financial reports
          switch is on.
        </p>
        {totals.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No ledger rows yet.</p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm text-muted">
            {totals.map((row) => (
              <li key={row.currency}>
                {row.currency ? `${row.currency}: ` : ""}held {formatStoredMoney(row.heldCents, row.currency)} · released{" "}
                {formatStoredMoney(row.releasedCents, row.currency)} · refunded{" "}
                {formatStoredMoney(row.refundedCents, row.currency)} · fees{" "}
                {formatFeesByType(row.feesByType, row.currency, row.feeCents)}
              </li>
            ))}
          </ul>
        )}
      </AdminCollapse>

      <AdminCollapse title="Change history">
        <h2 className="sr-only">Change history</h2>
        {recentAudits.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No changes recorded yet.</p>
        ) : (
          <ul className="mt-3 space-y-2 text-xs text-muted">
            {recentAudits.map((row) => (
              <li key={row.id}>
                <span className="font-semibold text-indigo">{row.action}</span> · {row.objectId ?? "—"} ·{" "}
                {row.actor} · {jobWhen(row.createdAt)}
              </li>
            ))}
          </ul>
        )}
      </AdminCollapse>
    </div>
  );
}
