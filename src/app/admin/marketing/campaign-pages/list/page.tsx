import Link from "next/link";

import { actionDecideCampaignReview, actionTakedownCampaignPage } from "@/app/admin/marketing/campaign-pages/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { adminFilter, listAdminCampaignPages, type AdminFilter } from "@/lib/campaign-pages/admin";
import { ctaLabelFor } from "@/lib/campaign-pages/content";
import { getCampaignPageSettings } from "@/lib/campaign-pages/settings";
import { reviewQueueCounts } from "@/lib/campaign-pages/review";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Campaign page list" };

type Params = { filter?: string; q?: string; saved?: string; error?: string };

const FILTERS: Record<AdminFilter, string> = { review: "Waiting for review", live: "Scheduled and live", all: "All pages", taken_down: "Taken down" };

function when(date: Date | null, tz: string) {
  return date ? date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: tz }) : "–";
}

export default async function AdminCampaignPageList({ searchParams }: { searchParams: Promise<Params> }) {
  const session = await requireAdminPage("campaign_pages");
  const canEdit = hasPermission(session, "campaign_pages.review");
  const params = await searchParams;
  const filter = adminFilter(params.filter);
  const [rows, settings, counts] = await Promise.all([listAdminCampaignPages({ filter, q: params.q }), getCampaignPageSettings(), reviewQueueCounts()]);
  const saved: Record<string, string> = {
    approved: "Approved. The page is scheduled or live.",
    rejected: "Sent back to the owner with your reasons.",
    takedown: "Page taken down. Visitors see that it is unavailable.",
    restored: "Takedown lifted. The owner can resume the page.",
  };

  return (
    <div className="max-w-6xl space-y-5">
      <div>
        <Link href="/admin/marketing/campaign-pages" className="text-sm text-violet underline">
          Campaign pages settings
        </Link>
        <h1 className="mt-1 font-display text-2xl font-bold text-indigo">Campaign page list</h1>
        <p className="mt-1 text-sm text-muted">
          Review mode: <strong>{settings.approvalMode === "manual" ? "Manual approval" : "AI approval"}</strong>, target {settings.reviewTargetMinutes} minutes. Pages
          the AI can&apos;t decide, and pages still waiting at the target, stay &quot;In review&quot; for the owner until an admin approves or sends them back here.
        </p>
      </div>
      {counts.overdue ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900">
          {counts.overdue} of {counts.waiting} page{counts.waiting === 1 ? "" : "s"} waiting for review {counts.overdue === 1 ? "is" : "are"} past the {settings.reviewTargetMinutes}-minute target.
        </p>
      ) : null}
      {params.saved && saved[params.saved] ? <p className="text-sm font-semibold text-emerald-700">{saved[params.saved]}</p> : null}
      {params.error ? <p className="text-sm font-semibold text-amber-800">{params.error}</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex flex-wrap gap-2" aria-label="Filter">
          {(Object.keys(FILTERS) as AdminFilter[]).map((f) => (
            <Link
              key={f}
              href={`/admin/marketing/campaign-pages/list?filter=${f}`}
              aria-current={f === filter ? "page" : undefined}
              className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${f === filter ? "border-violet bg-violet/10 text-violet" : "border-border text-indigo"}`}
            >
              {FILTERS[f]}
            </Link>
          ))}
        </nav>
        <form className="flex gap-2" action="/admin/marketing/campaign-pages/list">
          <input type="hidden" name="filter" value={filter} />
          <label htmlFor="admin-cp-q" className="sr-only">
            Search pages
          </label>
          <input id="admin-cp-q" name="q" defaultValue={params.q ?? ""} placeholder="Search by link or name" className="rounded-lg border border-border px-3 py-1.5 text-sm" />
          <button className="rounded-lg border border-border px-3 py-1.5 text-sm font-semibold">Search</button>
        </form>
      </div>

      {rows.length === 0 ? <p className="rounded-xl border border-border bg-white p-6 text-sm text-muted">No pages here.</p> : null}

      <div className="space-y-4">
        {rows.map((row) => (
          <section key={row.id} className="rounded-xl border border-border bg-white p-5">
            <div className="flex flex-wrap items-start gap-5">
              <div className="h-28 w-40 shrink-0 overflow-hidden rounded-lg bg-[#F1F3F9]">
                {row.assetId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/admin-campaign-assets/${row.assetId}`} alt={row.content.altText} className="h-full w-full object-cover" />
                ) : null}
              </div>
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <p className="text-base font-bold text-indigo">
                  {row.name} <span className="font-normal text-muted">· /p/{row.code}</span>
                </p>
                <p className="text-muted">
                  {row.owner} · {row.status.replace("_", " ")}
                  {row.takenDown ? " · taken down" : ""} · {when(row.startsAt, row.timeZone)} to {when(row.endsAt, row.timeZone)} ({row.timeZone})
                </p>
                <p className="font-semibold text-indigo">{row.content.headline}</p>
                <p className="whitespace-pre-line text-[#4E5872]">{row.content.summary}</p>
                {row.content.details ? <p className="whitespace-pre-line text-[#4E5872]">{row.content.details}</p> : null}
                <p>
                  Button: <strong>{ctaLabelFor(row.content)}</strong> → <span className="break-all text-violet">{row.content.ctaUrl}</span>
                </p>
                {row.content.disclosure ? <p className="text-muted">Disclosure: {row.content.disclosure}</p> : null}
                {row.review ? (
                  <p className={row.review.late ? "font-semibold text-amber-800" : "text-muted"}>
                    {row.review.isChange ? "Changes to a page that is up" : "New page"} · waiting since review due {when(row.review.dueAt, "UTC")} UTC
                    {row.review.late ? " · late" : ""}
                  </p>
                ) : null}
                {row.review?.findings ? (
                  <div className="mt-2 rounded-lg bg-[#F7F8FC] p-3 text-xs text-[#4E5872]">
                    <p className="font-semibold text-indigo">AI checks{row.review.findings.suggested ? ` · suggests ${row.review.findings.suggested}` : ""}</p>
                    <p>Moderation: {row.review.findings.moderation}</p>
                    <p>Button link: {row.review.findings.link}</p>
                    <p>AI review: {row.review.findings.ai}</p>
                    {row.review.findings.reasons.length ? <p>Reasons: {row.review.findings.reasons.join(" · ")}</p> : null}
                    {row.review.findings.problems.length ? (
                      <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
                        <p className="font-semibold">Why the AI couldn&apos;t decide</p>
                        {row.review.findings.problems.map((problem) => (
                          <p key={problem}>{problem}</p>
                        ))}
                        <p className="mt-1">
                          Fix it in{" "}
                          <Link href="/admin/ai" className="underline">
                            Admin &gt; AI
                          </Link>
                          , then approve or send back this page here.
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : row.review ? (
                  <p className="text-xs text-muted">AI checks haven&apos;t run yet.</p>
                ) : null}
              </div>
            </div>
            {canEdit ? (
              <div className="mt-4 flex flex-wrap items-start gap-3 border-t border-border pt-4">
                {row.review ? (
                  <>
                    <form action={actionDecideCampaignReview}>
                      <input type="hidden" name="reviewId" value={row.review.id} />
                      <input type="hidden" name="outcome" value="approved" />
                      <button className="rounded-lg bg-violet px-4 py-2 text-sm font-semibold text-white">Approve</button>
                    </form>
                    <form action={actionDecideCampaignReview} className="flex flex-1 flex-wrap items-start gap-2">
                      <input type="hidden" name="reviewId" value={row.review.id} />
                      <input type="hidden" name="outcome" value="rejected" />
                      <label htmlFor={`reasons-${row.id}`} className="sr-only">
                        Reasons for the owner
                      </label>
                      <textarea
                        id={`reasons-${row.id}`}
                        name="reasons"
                        rows={2}
                        placeholder="Reasons the owner can fix, one per line"
                        className="min-w-[16rem] flex-1 rounded-lg border border-border px-3 py-2 text-sm"
                      />
                      <button className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-[#B42318]">Send back</button>
                    </form>
                  </>
                ) : null}
                <form action={actionTakedownCampaignPage}>
                  <input type="hidden" name="pageId" value={row.id} />
                  <input type="hidden" name="takenDown" value={row.takenDown ? "0" : "1"} />
                  <button className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-indigo">{row.takenDown ? "Lift takedown" : "Take down"}</button>
                </form>
              </div>
            ) : null}
          </section>
        ))}
      </div>
    </div>
  );
}
