import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { actionSetReviewStatus } from "@/app/admin/marketing/business/actions";
import { hasPermission } from "@/lib/admin-auth";
import { resolveCountry } from "@/lib/countries";
import { prisma } from "@/lib/db";
import { briefOf, CAMPAIGN_GOALS } from "@/lib/marketing/brief";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { specialtyLabel } from "@/lib/seed-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Business page" };

const FUNNEL_EVENTS = [
  ["brief_built", "Briefs built"],
  ["code_sent", "Codes sent"],
  ["brief_saved", "Briefs saved"],
  ["introductions_requested", "Introductions requested"],
  ["finish_started", "Signup opened"],
] as const;

const STATUS_LABEL: Record<string, string> = { new: "New", in_review: "In review", done: "Done", closed: "Closed" };

function day(value: Date | null | undefined) {
  return value ? value.toISOString().slice(0, 10) : "";
}

function goalLabel(goal: string) {
  return CAMPAIGN_GOALS.find(([value]) => value === goal)?.[1] ?? goal;
}

export default async function AdminMarketingBusinessPage({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const session = await requireAdminPage("marketing");
  const canEdit = hasPermission(session, "marketing.edit");
  const params = await searchParams;
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [settings, counts, queue, saved] = await Promise.all([
    getIntakeSettings(),
    prisma.marketingEvent.groupBy({ by: ["eventType"], where: { funnel: "business", createdAt: { gte: since } }, _count: { _all: true } }).catch(() => []),
    prisma.marketingReviewRequest
      .findMany({ include: { draft: true, account: { select: { email: true } } }, orderBy: [{ status: "asc" }, { createdAt: "asc" }], take: 200 })
      .catch(() => []),
    prisma.marketingBusinessDraft
      .findMany({ where: { accountId: { not: null } }, include: { account: { select: { email: true, endsAt: true } } }, orderBy: { savedAt: "desc" }, take: 200 })
      .catch(() => []),
  ]);
  const count = (key: string) => counts.find((row) => row.eventType === key)?._count._all ?? 0;
  return (
    <div className="max-w-6xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Business page</h1>
        <p className="mt-1 text-sm text-muted">
          <code>/campaign-brief</code> builds an editable brief and pairs it with influencers through the main pairing engine. Saved briefs
          stay in the marketing store; they are never workspace briefs. Page: {settings.businessIntakeEnabled ? "on" : "off"} · Introductions:{" "}
          {settings.businessReviewEnabled ? "on" : "off"} ·{" "}
          <Link href="/admin/marketing/settings" className="text-violet underline">
            Settings
          </Link>
        </p>
      </div>
      {params.done ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Request updated.</p> : null}
      <section className="grid gap-3 sm:grid-cols-5">
        {FUNNEL_EVENTS.map(([key, text]) => (
          <div key={key} className="card-surface p-4">
            <p className="text-xs text-muted">{text}, 30 days</p>
            <p className="text-2xl font-bold text-indigo">{count(key)}</p>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-indigo">Introduction requests</h2>
        <p className="text-sm text-muted">Review each brief and reply to the business by email. Nothing here contacts an influencer or sets up payment.</p>
        <div className="space-y-3">
          {queue.map((row) => {
            const brief = briefOf(row.draft.brief, { title: "", goal: "", market: "", influencerFit: "", deliverables: "", timing: "", budget: "", openQuestions: "" });
            return (
              <div key={row.id} className="card-surface space-y-2 p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-indigo">
                    {row.draft.brandName} · {brief.title || goalLabel(row.draft.goal)}
                  </p>
                  <span className="rounded-full bg-[#EEE9FF] px-2 py-0.5 text-xs font-semibold text-[#2B1C9B]">
                    {STATUS_LABEL[row.status] ?? row.status}
                    {row.assignedTo ? ` · ${row.assignedTo}` : ""}
                  </span>
                </div>
                <p className="text-muted">
                  {row.account.email} · {row.draft.website} · {specialtyLabel(row.draft.specialty)} · {resolveCountry(row.draft.country)?.name ?? row.draft.country} · requested {day(row.createdAt)}
                </p>
                <p>
                  <strong>Goal:</strong> {brief.goal} <strong>Fit:</strong> {brief.influencerFit} <strong>Deliverables:</strong> {brief.deliverables} <strong>Timing:</strong> {brief.timing}{" "}
                  <strong>Budget:</strong> {brief.budget}
                </p>
                {canEdit ? (
                  <form action={actionSetReviewStatus} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="id" value={row.id} />
                    <label className="grow">
                      Note
                      <input name="note" defaultValue={row.note} className="mt-1 block w-full rounded-lg border border-border px-2 py-1" />
                    </label>
                    <select name="status" defaultValue={row.status === "new" ? "in_review" : row.status} className="rounded-lg border border-border px-2 py-1">
                      <option value="in_review">In review (assign to me)</option>
                      <option value="done">Done</option>
                      <option value="closed">Closed</option>
                      <option value="new">New</option>
                    </select>
                    <button type="submit" className="btn-secondary">
                      Update
                    </button>
                  </form>
                ) : null}
              </div>
            );
          })}
          {queue.length === 0 ? <p className="text-sm text-muted">No introduction requests yet.</p> : null}
        </div>
      </section>

      <div className="card-surface overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="px-4 py-3">Brand</th>
              <th className="px-4 py-3">Industry</th>
              <th className="px-4 py-3">Market</th>
              <th className="px-4 py-3">Goal</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Saved</th>
              <th className="px-4 py-3">Account ends</th>
            </tr>
          </thead>
          <tbody>
            {saved.map((row) => (
              <tr key={row.id} className="border-t border-border">
                <td className="px-4 py-3">
                  {row.brandName} <span className="text-xs text-muted">{row.website}</span>
                </td>
                <td className="px-4 py-3">{specialtyLabel(row.specialty)}</td>
                <td className="px-4 py-3">{[row.city, resolveCountry(row.country)?.name ?? row.country].filter(Boolean).join(", ")}</td>
                <td className="px-4 py-3">{goalLabel(row.goal)}</td>
                <td className="px-4 py-3">{row.account?.email}</td>
                <td className="px-4 py-3">{day(row.savedAt)}</td>
                <td className="px-4 py-3">{day(row.account?.endsAt)}</td>
              </tr>
            ))}
            {saved.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted">
                  No saved briefs yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
