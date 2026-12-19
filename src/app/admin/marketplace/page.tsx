import Link from "next/link";
import { jobLabel, jobWhen, JOB_STATUS_LABEL } from "@/lib/job-labels";
import { requireAnyAdminModule } from "@/app/admin/guard";
import { canAccessModule, hasPermission } from "@/lib/admin-auth";
import { actionApproveReleasePush, actionPushProviderRelease, actionRetryProviderRelease, actionSaveReleaseAutomation, actionScheduleMilestoneRelease } from "@/app/admin/marketplace/actions";
import { prisma } from "@/lib/db";
import { getLaunchGate } from "@/lib/launch-gate";
import { formatMoney } from "@/lib/money";
import { AdminCollapse } from "@/components/admin-collapse";
import { listFundingSweepResults } from "@/lib/jobs";
import { releaseQueueStep } from "@/lib/collab-ops-jobs";
import { MoneyExceptions, MoneyRefunds } from "@/app/admin/finance/money-exceptions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Money operations" };

const TABS = [
  { id: "releases", label: "Releases" },
  { id: "exceptions", label: "Exceptions" },
  { id: "refunds", label: "Refunds" },
] as const;
type Tab = (typeof TABS)[number]["id"];

type Props = {
  searchParams: Promise<{ saved?: string; error?: string; code?: string; wiseRate?: string; wiseCurrency?: string; q?: string; status?: string; page?: string; tab?: string; settlement?: string; queued?: string }>;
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
  const session = await requireAnyAdminModule(["marketplace", "payouts", "collab_finance"]);
  const canRelease = hasPermission(session, "payouts.release");
  const params = await searchParams;
  const allowed: Tab[] = TABS.map((t) => t.id).filter((id) =>
    id === "releases"
      ? canAccessModule(session, "marketplace") || canAccessModule(session, "payouts")
      : canAccessModule(session, "collab_finance") || canAccessModule(session, "marketplace"),
  );
  const tab: Tab = allowed.includes(params.tab as Tab) ? (params.tab as Tab) : allowed[0] ?? "releases";
  const header = (
    <div>
      <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
        ← Admin
      </Link>
      <h1 className="mt-2 font-display text-3xl font-bold text-indigo">Money operations</h1>
      <nav className="mt-4 flex flex-wrap gap-2" aria-label="Money operations tabs">
        {TABS.filter((t) => allowed.includes(t.id)).map((t) => (
          <Link
            key={t.id}
            href={`/admin/marketplace?tab=${t.id}`}
            aria-current={tab === t.id ? "page" : undefined}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${tab === t.id ? "bg-indigo text-white" : "border border-[#E4EBFF] bg-white text-indigo"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {params.saved ? (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Saved {params.saved.replaceAll("_", " ")}.
        </div>
      ) : null}
      {params.queued ? (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm">Refund submitted. Awaiting provider confirmation.</div>
      ) : null}
      {params.error ? (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {params.error}
        </div>
      ) : null}
    </div>
  );
  if (tab === "exceptions") {
    return <div className="space-y-6">{header}<MoneyExceptions session={session} /></div>;
  }
  if (tab === "refunds") {
    return <div className="space-y-6">{header}<MoneyRefunds session={session} settlementId={params.settlement} /></div>;
  }
  const launchGate = await getLaunchGate().catch(() => null);
  const approvalOn = launchGate?.automaticReleaseApprovalEnabled === true;
  const providerOn = launchGate?.automaticProviderReleaseEnabled === true;
  const [payoutQueue, releaseLog] = await Promise.all([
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
  // Show influencer names, not profile slugs.
  const slugs = [
    ...new Set([
      ...payoutQueue.map((row) => row.funding.creatorSlug),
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
      {header}
      <div>
        <p className="max-w-2xl text-sm text-muted">
          Release approved milestones. Ledger totals and the monthly report are on{" "}
          <Link href="/admin/contract-ledger" className="font-semibold text-violet hover:underline">Contract ledger</Link>; review window and
          limits are on{" "}
          <Link href="/admin/payment-settings?section=deal-rules" className="font-semibold text-violet hover:underline">Deal rules</Link>.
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
          A blank currency is not saved as USD.
          </p>
        </details>
      </div>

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

      <p className="text-sm text-muted">
        Every funded deal, with its milestones and provider events, is on{" "}
        <Link href="/admin/deals?view=funding" className="font-semibold text-violet hover:underline">Deals → Funded deals</Link>.
      </p>
    </div>
  );
}
