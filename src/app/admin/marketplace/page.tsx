import Link from "next/link";
import { jobLabel, jobWhen, JOB_STATUS_LABEL } from "@/lib/job-labels";
import { requireAnyAdminModule } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { actionApproveReleasePush, actionCancelUnfundedPrefund, actionPushProviderRelease, actionRetryProviderRelease, actionSaveReleaseAutomation, actionScheduleMilestoneRelease } from "@/app/admin/marketplace/actions";
import { prisma } from "@/lib/db";
import { getLaunchGate } from "@/lib/launch-gate";
import { readShareSnapshot } from "@/lib/fx-share";
import { formatMoney } from "@/lib/money";
import { listFundings } from "@/lib/marketplace-ledger";
import { FEE_TYPE_LABELS, type FeeType } from "@/lib/collaboration-fees";
import { feeTypeFromFundingSnapshot } from "@/lib/ledger";
import { AdminCollapse } from "@/components/admin-collapse";
import { listFundingSweepResults } from "@/lib/jobs";
import { releaseQueueStep } from "@/lib/collab-ops-jobs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Payouts & releases" };

type Props = {
  searchParams: Promise<{ saved?: string; error?: string; code?: string; wiseRate?: string; wiseCurrency?: string; q?: string; status?: string; page?: string }>;
};

const RELEASE_LOG_LABEL: Record<string, string> = {
  milestone_release_scheduled: "Scheduled",
  milestone_release_approved: "Approved",
  milestone_release_requested: "Sent to provider",
  milestone_release_skipped: "Skipped",
  "launch_gate.release_automation": "Switches saved",
  provider_instruction_release: "Instruction recorded",
  milestone_release_external: "Waiting for external handling",
  milestone_release_retry: "Sent again by admin",
};

function releaseWhen(value: Date) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Chicago",
    timeZoneName: "short",
  }).format(value);
}

function releaseLogDetail(after: unknown) {
  if (!after || typeof after !== "object") return "";
  const row = after as { reference?: unknown; error?: unknown };
  if (typeof row.error === "string" && row.error.trim()) return row.error.trim();
  if (typeof row.reference === "string" && row.reference.trim()) return row.reference.trim();
  return "";
}

export default async function AdminMarketplacePage({ searchParams }: Props) {
  const session = await requireAnyAdminModule(["marketplace", "payouts"]);
  const canManage = hasPermission(session, "marketplace.manage");
  const canRelease = hasPermission(session, "payouts.release");
  const params = await searchParams;
  const launchGate = await getLaunchGate().catch(() => null);
  const approvalOn = launchGate?.automaticReleaseApprovalEnabled === true;
  const providerOn = launchGate?.automaticProviderReleaseEnabled === true;
  const [fundings, payoutQueue, releaseLog] = await Promise.all([
    listFundings({ q: params.q, status: params.status, page: Number(params.page) || 1 }),
    prisma.fundingMilestone.findMany({
      where: {
        status: { in: ["approved", "release_scheduled", "release_requested", "payout_failed", "returned"] },
        funding: { status: "held" },
      },
      include: { funding: { select: { id: true, businessName: true, creatorSlug: true, currency: true, title: true, providerCode: true } } },
      orderBy: { updatedAt: "asc" },
      take: 50,
    }),
    prisma.auditLog.findMany({
      where: {
        action: {
          in: [
            "milestone_release_scheduled",
            "milestone_release_approved",
            "milestone_release_requested",
            "milestone_release_skipped",
            "milestone_release_retry",
            "launch_gate.release_automation",
            "provider_instruction_release",
          ],
        },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);
  const externalReleases = payoutQueue.length
    ? await prisma.providerCommand.findMany({
        where: { operation: "release", status: "external", milestoneId: { in: payoutQueue.map((row) => row.id) } },
        select: { milestoneId: true },
      })
    : [];
  const externalMilestoneIds = new Set(externalReleases.map((row) => row.milestoneId));
  // Releases whose automatic sends failed: show the reason and, after the last retry, a "Send again" button.
  const queueIds = payoutQueue.map((row) => row.id);
  const [failedCommands, failureNotes] = queueIds.length
    ? await Promise.all([
        prisma.providerCommand.findMany({
          where: { operation: "release", status: { in: ["failed", "unknown"] }, milestoneId: { in: queueIds } },
          select: { milestoneId: true, attemptCount: true },
        }),
        prisma.auditLog.findMany({
          where: { action: "milestone_release_skipped", objectId: { in: queueIds } },
          orderBy: { createdAt: "desc" },
          select: { objectId: true, after: true, createdAt: true },
          take: 100,
        }),
      ])
    : [[], []];
  const failedAttempts = new Map(failedCommands.map((row) => [row.milestoneId ?? "", row.attemptCount]));
  const lastFailure = new Map<string, string>();
  for (const note of failureNotes) {
    if (lastFailure.has(note.objectId ?? "")) continue;
    const detail = releaseLogDetail(note.after);
    if (detail) lastFailure.set(note.objectId ?? "", detail);
  }
  const sweeps = await listFundingSweepResults().catch(() => []);
  const fundingRows = fundings.rows;
  // Show influencer names, not profile slugs.
  const slugs = [
    ...new Set([
      ...payoutQueue.map((row) => row.funding.creatorSlug),
      ...fundingRows.map((row) => row.creatorSlug),
    ]),
  ];
  const creatorNames = new Map(
    (await prisma.creator.findMany({ where: { slug: { in: slugs } }, select: { slug: true, displayName: true } }).catch(() => []))
      .map((row) => [row.slug, row.displayName]),
  );
  const creatorName = (slug: string) => creatorNames.get(slug) ?? slug;
  const STUCK_MS = 48 * 60 * 60 * 1000;
  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
          ← Admin
        </Link>
        <h1 className="mt-2 font-display text-3xl font-bold text-indigo">Payouts &amp; releases</h1>
        <p className="mt-2">
          <Link href="/admin/payment-settings?section=deal-rules" className="text-sm font-semibold text-violet hover:underline">
            Deal rules: review window, limits, automatic approval, country deal rules →
          </Link>
        </p>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Release approved milestones and track every funded deal. Ledger totals and the monthly report are on{" "}
          <Link href="/admin/contract-ledger" className="font-semibold text-violet hover:underline">Contract ledger</Link>; chargebacks and
          held cancellations are on{" "}
          <Link href="/admin/finance" className="font-semibold text-violet hover:underline">Finance</Link>.
        </p>
        <div className="mt-4 rounded-2xl border border-[#E4EBFF] bg-white p-4">
          <h2 className="font-display text-lg font-bold text-indigo">Sweep results</h2>
          <p className="mt-1 text-xs text-muted">
            Latest run of each check. Opening this page does not approve milestones.
          </p>
          <ul className="mt-2 space-y-1 text-xs text-muted">
            {sweeps.filter((job, i, all) => all.findIndex((other) => other.kind === job.kind) === i).map((job) => (
              <li key={job.id}>
                {jobWhen(job.updatedAt)} · {jobLabel(job.kind)} · {JOB_STATUS_LABEL[job.status] ?? job.status}
                {job.lastError ? ` · ${job.lastError}` : ""}
              </li>
            ))}
            {sweeps.length === 0 ? <li>No auto-approval sweep has been queued yet.</li> : null}
          </ul>
        </div>
        <details className="mt-2 max-w-2xl text-sm text-muted">
          <summary className="cursor-pointer font-semibold text-indigo">How funding and the ledger work</summary>
          <p className="mt-1">
          A prefund stays unfunded until a signed provider webhook confirms it. Cancelling before confirmation posts no ledger entry. Dispute decisions do not
          move the money the provider is holding.
          Attribution is copied onto the prefund and is not rewritten when the source list changes. Gross is entered in USD. A new prefund
          uses the currency saved on that country corridor when one is saved, and otherwise the jurisdiction currency.
          A blank currency is not saved as USD. Revenue-share lines are written when the provider releases a
          milestone. They are not cash.
          </p>
        </details>
      </div>

      {params.saved ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Saved {params.saved}.
        </div>
      ) : null}
      {params.error ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {params.error}
        </div>
      ) : null}

      <AdminCollapse
        title="Payout release"
        subtitle={`${payoutQueue.length} milestone${payoutQueue.length === 1 ? "" : "s"} waiting · approval ${approvalOn ? "automatic" : "manual"} · provider send ${providerOn ? "automatic" : "manual"}`}
        defaultOpen
      >
        <h2 className="sr-only">Payout release</h2>
        <p className="mt-1 text-xs text-muted">
          Every approved milestone stays in this list until the provider confirms <code className="text-[11px]">payout.released</code>.
          With a switch off, each row has its own button. With a switch on, the row stays visible and the release sweep does that step.
          Saving the switches runs the sweep once. On Stripe, a send transfers the influencer&apos;s net to their connected account and the milestone fees to Operations.
        </p>
        {canRelease ? (
          <form action={actionSaveReleaseAutomation} className="mt-3 grid gap-2 text-sm">
            <label className="flex gap-2">
              <input type="checkbox" name="automaticReleaseApprovalEnabled" defaultChecked={approvalOn} />
              Automatic release approval
            </label>
            <label className="flex gap-2">
              <input type="checkbox" name="automaticProviderReleaseEnabled" defaultChecked={providerOn} />
              Automatic provider release
            </label>
            <button type="submit" className="w-fit rounded-full bg-indigo px-4 py-2 text-xs font-bold text-white">
              Save release switches
            </button>
          </form>
        ) : (
          <p className="mt-3 text-sm text-muted">Marketplace managers can change these switches.</p>
        )}
        {payoutQueue.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No approved milestone is waiting for a payout.</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {payoutQueue.map((milestone) => {
              const external = externalMilestoneIds.has(milestone.id);
              const step = external
                ? { action: "wait_provider" as const, label: "Recorded for external handling. This route does not send the payout." }
                : releaseQueueStep({
                    status: milestone.status,
                    releaseApprovedAt: milestone.releaseApprovedAt,
                    automaticReleaseApproval: approvalOn,
                    automaticProviderRelease: providerOn,
                  });
              return (
                <li key={milestone.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E4EBFF] px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-indigo">
                      {milestone.funding.title} · {milestone.title}
                    </p>
                    <p className="text-xs text-muted">
                      {milestone.funding.businessName} → {creatorName(milestone.funding.creatorSlug)} · {formatMoney(milestone.amountCents, milestone.funding.currency)} · {milestone.funding.providerCode || "provider unset"} · {milestone.status.replaceAll("_", " ")}
                    </p>
                    {step.action === "wait_provider" || step.action === "wait_sweep" ? (
                      <p className="mt-1 text-xs text-muted">{step.label}</p>
                    ) : null}
                    {(milestone.status === "release_scheduled" || milestone.status === "release_requested") &&
                    Date.now() - milestone.updatedAt.getTime() > STUCK_MS ? (
                      <p className="mt-1 text-xs font-semibold text-amber-800">
                        Waiting {Math.floor((Date.now() - milestone.updatedAt.getTime()) / 86_400_000)} days. Check the reason
                        below and the payout in the provider dashboard.
                      </p>
                    ) : null}
                    {lastFailure.get(milestone.id) && milestone.status === "release_scheduled" ? (
                      <p className="mt-1 text-xs font-semibold text-rose-700">Not sent: {lastFailure.get(milestone.id)}</p>
                    ) : null}
                  </div>
                  {canRelease && step.action === "wait_sweep" && failedAttempts.has(milestone.id) ? (
                    <form action={actionRetryProviderRelease}>
                      <input type="hidden" name="milestoneId" value={milestone.id} />
                      <button type="submit" className="btn-secondary !py-1.5 text-xs">Send again</button>
                    </form>
                  ) : null}
                  {canRelease && step.action === "schedule" ? (
                    <form action={actionScheduleMilestoneRelease}>
                      <input type="hidden" name="fundingId" value={milestone.fundingId} />
                      <input type="hidden" name="milestoneId" value={milestone.id} />
                      <button type="submit" className="btn-secondary !py-1.5 text-xs">{step.label}</button>
                    </form>
                  ) : null}
                  {canRelease && step.action === "approve" ? (
                    <form action={actionApproveReleasePush}>
                      <input type="hidden" name="milestoneId" value={milestone.id} />
                      <button type="submit" className="btn-secondary !py-1.5 text-xs">{step.label}</button>
                    </form>
                  ) : null}
                  {canRelease && step.action === "send" ? (
                    <form action={actionPushProviderRelease}>
                      <input type="hidden" name="milestoneId" value={milestone.id} />
                      <button type="submit" className="btn-primary !py-1.5 text-xs">{step.label}</button>
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <h3 className="mt-5 font-display text-base font-bold text-indigo">Release log</h3>
        {releaseLog.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No release has been scheduled, approved, or sent yet.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-xs text-muted">
            {releaseLog.map((entry) => {
              const detail = releaseLogDetail(entry.after);
              return (
                <li key={entry.id}>
                  {releaseWhen(entry.createdAt)} · {RELEASE_LOG_LABEL[entry.action] ?? entry.action} · {entry.actor}
                  {detail ? ` · ${detail}` : ""}
                </li>
              );
            })}
          </ul>
        )}
      </AdminCollapse>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-indigo">Funding records</h2>
        <form className="flex flex-wrap gap-2" action="/admin/marketplace">
          <input name="q" defaultValue={params.q ?? ""} placeholder="Business, creator, title, or id" className="rounded-xl border border-border px-3 py-2 text-sm" aria-label="Business, creator, title, or id" />
          <select name="status" defaultValue={params.status ?? ""} className="rounded-xl border border-border px-3 py-2 text-sm" aria-label="Status">
            <option value="">All statuses</option>
            {["awaiting_provider", "held", "completed", "refunded", "payment_risk", "cancelled"].map((value) => (
              <option key={value} value={value}>{value.replaceAll("_", " ")}</option>
            ))}
          </select>
          <button type="submit" className="btn-secondary !py-2 text-sm">Search</button>
        </form>
        <p className="text-xs text-muted">
          {fundings.total} prefund{fundings.total === 1 ? "" : "s"} · page {fundings.page} of {Math.max(1, Math.ceil(fundings.total / fundings.pageSize))}
          {fundings.page > 1 ? (
            <> · <Link className="font-semibold text-violet" href={`/admin/marketplace?q=${encodeURIComponent(params.q ?? "")}&status=${encodeURIComponent(params.status ?? "")}&page=${fundings.page - 1}`}>Previous</Link></>
          ) : null}
          {fundings.page * fundings.pageSize < fundings.total ? (
            <> · <Link className="font-semibold text-violet" href={`/admin/marketplace?q=${encodeURIComponent(params.q ?? "")}&status=${encodeURIComponent(params.status ?? "")}&page=${fundings.page + 1}`}>Next</Link></>
          ) : null}
        </p>
        {fundingRows.length === 0 ? <p className="text-sm text-muted">No prefunds match.</p> : null}
        {fundingRows.map((funding) => {
          const shares = readShareSnapshot(funding.shareSnapshotJson);
          const feeType = feeTypeFromFundingSnapshot(funding.feeSnapshotJson);
          const feeTypeLabel = FEE_TYPE_LABELS[feeType as FeeType] ?? feeType;
          return (
          <AdminCollapse
            key={funding.id}
            title={`${funding.businessName} → ${creatorName(funding.creatorSlug)}`}
            subtitle={`${funding.status.replaceAll("_", " ")} · ${funding.title}`}
          >
          <article className="text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <Link
                  href={`/admin/marketplace/${funding.id}`}
                  className="inline-block text-xs font-semibold text-violet hover:underline"
                >
                  Open transaction →
                </Link>
                <Link
                  href={`/admin/deals/${funding.id}`}
                  className="ml-3 inline-block text-xs font-semibold text-violet hover:underline"
                >
                  Open deal →
                </Link>
              </div>
            </div>
            <p className="mt-2 text-muted">
              Gross {formatMoney(funding.grossCents, funding.currency)} · {funding.currency} · provider {funding.providerCode} · fee snapshot{" "}
              {formatMoney(funding.feeCents, funding.currency)}{feeTypeLabel ? ` (${feeTypeLabel})` : ""} · held by provider{" "}
              {formatMoney(funding.ledger.heldCents, funding.currency)} · released{" "}
              {formatMoney(funding.ledger.releasedCents, funding.currency)}
              {funding.attributionLabel ? ` · ${funding.attributionLabel}` : ""}
              {funding.repeatOf ? ` · repeat of ${funding.repeatOf.title}` : ""}
              {funding.changeOrderCount > 0 ? ` · change orders ${funding.changeOrderCount} of ${funding.changeOrderLimit}` : ""}
              {shares ? ` · share ${shares.map((party) => `${party.label} ${party.shareBps / 100}%`).join(", ")}` : ""}
            </p>
            {funding.status === "completed" && funding.ledger.heldCents > 0 ? (
              <p className="mt-1 text-xs font-semibold text-amber-800">
                Completed, but {formatMoney(funding.ledger.heldCents, funding.currency)} is still recorded as held. Check the
                last release and fee entries against the provider.
              </p>
            ) : null}
            {funding.changeOrders.map((order) => (
              <p key={order.id} className="mt-1 text-xs text-indigo">
                Change order {formatMoney(order.previousUsdCents)} → {formatMoney(order.nextUsdCents)}. {order.note}
              </p>
            ))}
            {funding.status === "awaiting_provider" ? (
              <div className="mt-2">
                <p className="text-[11px] text-muted">
                  This prefund stays unfunded until the provider webhook confirms it. A cancellation expires an unpaid checkout and waits if the charge result is unknown.
                </p>
                {canManage ? (
                  <form action={actionCancelUnfundedPrefund} className="mt-2">
                    <input type="hidden" name="fundingId" value={funding.id} />
                    <button className="rounded-full border border-indigo px-3 py-1 text-xs font-bold text-indigo">
                      Cancel unfunded prefund
                    </button>
                  </form>
                ) : null}
              </div>
            ) : null}
            <ul className="mt-2 space-y-1 text-indigo">
              {funding.milestones.map((milestone) => (
                <li key={milestone.id}>
                  {milestone.title} · {formatMoney(milestone.amountCents, funding.currency)} · {milestone.status}
                  {milestone.refundedCents > 0
                    ? ` · refunded ${formatMoney(milestone.refundedCents, funding.currency)} · ${formatMoney(milestone.amountCents - milestone.refundedCents, funding.currency)} left`
                    : ""}
                  {milestone.revisionLimit > 0 ? ` · revisions ${milestone.revisionCount} of ${milestone.revisionLimit}` : " · no revisions"}
                </li>
              ))}
            </ul>
          </article>
          </AdminCollapse>
          );
        })}
      </section>
    </div>
  );
}
