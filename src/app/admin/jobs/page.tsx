import Link from "next/link";
import { actionRetryJob, actionRunSweepNow } from "@/app/admin/jobs/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { jobLabel, jobWhen, JOB_STATUS_LABEL } from "@/lib/job-labels";
import { listJobKinds, listJobs, listSweepStatus } from "@/lib/jobs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Jobs · Admin" };

type Props = { searchParams: Promise<{ retried?: string; ran?: string; already?: string; error?: string; kind?: string; status?: string; page?: string }> };

const STATUS_FILTERS = [
  { id: "", label: "Needs a look (hides successful checks)" },
  { id: "failed", label: "Failed" },
  { id: "queued", label: "Queued" },
  { id: "running", label: "Running" },
  { id: "succeeded", label: "Succeeded" },
  { id: "all", label: "Everything" },
];

function pageHref(filter: { kind: string; status: string }, page: number) {
  const query = new URLSearchParams();
  if (filter.kind) query.set("kind", filter.kind);
  if (filter.status) query.set("status", filter.status);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return text ? `/admin/jobs?${text}` : "/admin/jobs";
}

export default async function AdminJobsPage({ searchParams }: Props) {
  const session = await requireAdminPage("jobs");
  const canRetry = hasPermission(session, "jobs.retry");
  const params = await searchParams;
  const filter = {
    kind: (params.kind ?? "").trim().slice(0, 80),
    status: STATUS_FILTERS.some((row) => row.id === params.status) ? (params.status ?? "") : "",
  };
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const [list, kinds, sweeps] = await Promise.all([
    listJobs({ kind: filter.kind || undefined, status: filter.status || undefined, page }).catch(() => null),
    listJobKinds().catch(() => [] as string[]),
    listSweepStatus().catch(() => null),
  ]);
  const jobs = list?.rows ?? null;

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
        ← Admin
      </Link>
      <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Jobs</h1>
      <p className="mt-2 text-sm text-muted">
        Background work: emails, milestone auto-approval, payout sends and reminders. The server runs the scheduled
        checks every few minutes, and Run now starts one straight away. A failed job can be sent again. Auto-approval
        skips milestones with an open dispute.
      </p>
      {params.retried ? <p className="mt-4 text-sm font-semibold text-emerald-700">Retry queued.</p> : null}
      {params.ran ? (
        <p className="mt-4 text-sm font-semibold text-emerald-700">
          {params.already ? `${jobLabel(params.ran)} is already queued or running.` : `${jobLabel(params.ran)} ran. Its card shows the result.`}
        </p>
      ) : null}
      {params.error ? <p className="mt-4 text-sm font-semibold text-rose-700">{params.error}</p> : null}
      {sweeps ? (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {sweeps.map((sweep) => (
            <li key={sweep.kind} className="flex items-start justify-between gap-2 rounded-xl border border-[#E4EBFF] bg-white px-3 py-2 text-xs text-indigo">
              <div>
                <span className="font-semibold">{jobLabel(sweep.kind)}</span>
                <span className="mt-1 block text-muted">
                  Last run: {JOB_STATUS_LABEL[sweep.status] ?? sweep.status}
                  {sweep.at ? ` · ${jobWhen(sweep.at)}` : ""}
                  {sweep.lastError ? ` · ${sweep.lastError}` : ""}
                </span>
                {sweep.succeededId ? (
                  <span className="mt-1 block text-[11px] text-emerald-800">
                    Last success{sweep.succeededAt ? `: ${jobWhen(sweep.succeededAt)}` : ""}
                  </span>
                ) : (
                  <span className="mt-1 block text-amber-800">Has not succeeded yet. It runs a few minutes after the server starts.</span>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {canRetry ? (
                  <form action={actionRunSweepNow}>
                    <input type="hidden" name="kind" value={sweep.kind} />
                    <button type="submit" className="btn-secondary !px-2.5 !py-1 text-[11px]">
                      Run now
                    </button>
                  </form>
                ) : null}
                <Link href={pageHref({ kind: sweep.kind, status: "all" }, 1)} className="text-[11px] font-semibold text-violet hover:underline">
                  History
                </Link>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <h2 className="mt-8 font-display text-lg font-bold text-indigo">Recent jobs</h2>
      <form method="get" action="/admin/jobs" className="mt-3 flex flex-wrap items-end gap-2 text-xs">
        <label className="font-semibold text-indigo">
          Kind
          <select name="kind" defaultValue={filter.kind} className="mt-1 block rounded-lg border border-border px-2 py-1.5 font-normal">
            <option value="">All kinds</option>
            {kinds.map((kind) => (
              <option key={kind} value={kind}>
                {jobLabel(kind)}
              </option>
            ))}
          </select>
        </label>
        <label className="font-semibold text-indigo">
          Status
          <select name="status" defaultValue={filter.status} className="mt-1 block rounded-lg border border-border px-2 py-1.5 font-normal">
            {STATUS_FILTERS.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn-secondary !py-1.5 text-xs">
          Show
        </button>
        {filter.kind || filter.status ? (
          <Link href="/admin/jobs" className="py-1.5 font-semibold text-violet hover:underline">
            Clear
          </Link>
        ) : null}
      </form>
      {!jobs ? <p className="mt-4 text-sm text-amber-800">The job list is unavailable.</p> : null}
      {jobs && jobs.length === 0 ? <p className="mt-4 text-sm text-muted">No jobs match.</p> : null}
      <div className="mt-3 space-y-3">
        {jobs?.map((job) => (
          <article key={job.id} className="card-surface flex flex-wrap items-start justify-between gap-3 p-4">
            <div>
              <p className="font-semibold text-indigo">{jobLabel(job.kind)}</p>
              <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-violet">
                {JOB_STATUS_LABEL[job.status] ?? job.status} · {job.attempts} {job.attempts === 1 ? "attempt" : "attempts"}
              </p>
              {job.lastError ? <p className="mt-2 text-sm text-amber-800">{job.lastError}</p> : null}
              <p className="mt-1 text-xs text-muted">{jobWhen(job.createdAt)}</p>
            </div>
            {job.status === "failed" && canRetry ? (
              <form action={actionRetryJob}>
                <input type="hidden" name="id" value={job.id} />
                <button type="submit" className="btn-secondary !py-1.5 text-xs">
                  Retry
                </button>
              </form>
            ) : null}
          </article>
        ))}
      </div>
      {list && list.pages > 1 ? (
        <nav className="mt-4 flex items-center gap-3 text-sm" aria-label="Job pages">
          {list.page > 1 ? (
            <Link href={pageHref(filter, list.page - 1)} className="font-semibold text-violet hover:underline">
              ← Newer
            </Link>
          ) : null}
          <span className="text-muted">
            Page {list.page} of {list.pages} · {list.total} jobs
          </span>
          {list.page < list.pages ? (
            <Link href={pageHref(filter, list.page + 1)} className="font-semibold text-violet hover:underline">
              Older →
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
