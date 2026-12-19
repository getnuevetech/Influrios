import Link from "next/link";
import {
  actionDismissPairing,
  actionFindPairsNow,
  actionNotifyAllSuggested,
  actionNotifyPairing,
  actionSavePairingSettings,
} from "@/app/admin/pairings/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { getPairingSettings, listPairingsForAdmin } from "@/lib/influencer-pairing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Influencer Pairings" };

type Props = {
  searchParams: Promise<{ status?: string; saved?: string; found?: string; sent?: string; ai?: string; error?: string }>;
};

const STATUS_LABEL: Record<string, string> = {
  suggested: "Not sent yet",
  notified: "Sent · waiting",
  connected: "All interested",
  declined: "Not now",
  dismissed: "Dismissed",
  expired: "Closed unanswered",
};

const STATUS_COLOR: Record<string, string> = {
  suggested: "bg-slate-100 text-slate-700",
  notified: "bg-amber-100 text-amber-800",
  connected: "bg-emerald-100 text-emerald-800",
  declined: "bg-rose-100 text-rose-800",
  dismissed: "bg-slate-200 text-slate-600",
  expired: "bg-slate-100 text-slate-500",
};

const FILTERS = ["all", "suggested", "notified", "connected", "declined", "dismissed", "expired"] as const;

function answer(value: string | null) {
  if (value === "interested") return "Interested";
  if (value === "not_now") return "Not now";
  return "No answer";
}

export default async function AdminPairingsPage({ searchParams }: Props) {
  const session = await requireAdminPage("matching");
  const canRun = hasPermission(session, "matching.create_intros");
  const canDismiss = hasPermission(session, "matching.advance_intros");
  const canSettings = hasPermission(session, "matching.manage_optins");
  const params = await searchParams;
  const status = FILTERS.includes((params.status ?? "all") as (typeof FILTERS)[number]) ? params.status ?? "all" : "all";
  const [settings, { rows, counts }] = await Promise.all([getPairingSettings(), listPairingsForAdmin({ status })]);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);

  return (
    <div className="mx-auto max-w-[90rem] space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
            ← Admin
          </Link>
          <h1 className="mt-2 font-display text-3xl font-bold text-indigo">Influencer Pairings</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Influencers who would work well together. Influrios scores every pair of claimed profiles that are open
            to collaboration. When an AI provider is assigned to <strong>Collaboration match explanation</strong>{" "}
            (on AI pipelines), it writes the reason; otherwise the built-in rules do. Both influencers get a bell notice
            and an email. When both say they&apos;re interested, each is sent to the proposal page.
          </p>
        </div>
        <div className="flex flex-wrap gap-3 text-center text-xs">
          {[
            ["Not sent", counts.suggested ?? 0, "bg-slate-100"],
            ["Waiting", counts.notified ?? 0, "bg-amber-100"],
            ["Both interested", counts.connected ?? 0, "bg-emerald-100"],
          ].map(([label, value, bg]) => (
            <div key={label as string} className={`rounded-xl px-4 py-2 ${bg}`}>
              <p className="font-display text-lg font-bold text-indigo">{value}</p>
              <p className="text-muted">{label}</p>
            </div>
          ))}
        </div>
      </div>

      {params.error ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{params.error}</div>
      ) : null}
      {params.found !== undefined ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Found {params.found} new pair{params.found === "1" ? "" : "s"}
          {Number(params.ai) > 0 ? ` (${params.ai} explained by AI)` : ""}
          {Number(params.sent) > 0 ? ` · ${params.sent} sent to influencers` : ""}.
        </div>
      ) : params.sent !== undefined ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Sent {params.sent} pair{params.sent === "1" ? "" : "s"} to influencers.
        </div>
      ) : params.saved ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {params.saved === "settings" ? "Settings saved." : params.saved === "sent" ? "Sent to both influencers." : "Pair dismissed."}
        </div>
      ) : null}

      <section className="card-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-indigo">Settings</h2>
            <p className="mt-1 text-sm text-muted">
              Last search:{" "}
              {settings.lastRunAt ? new Date(settings.lastRunAt).toLocaleString() : "never"}. While on, Influrios looks
              for new pairs once a day.
            </p>
          </div>
          {canRun ? (
            <div className="flex flex-wrap gap-2">
              <form action={actionFindPairsNow}>
                <button type="submit" className="btn-primary !py-2 text-sm">
                  Find pairs now
                </button>
              </form>
              {(counts.suggested ?? 0) > 0 ? (
                <form action={actionNotifyAllSuggested}>
                  <button type="submit" className="btn-secondary !py-2 text-sm">
                    Send all not-sent pairs ({counts.suggested})
                  </button>
                </form>
              ) : null}
            </div>
          ) : null}
        </div>
        {canSettings ? (
          <form action={actionSavePairingSettings} className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
              <input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="accent-violet" />
              Look for new pairs daily
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
              <input type="checkbox" name="autoNotify" defaultChecked={settings.autoNotify} className="accent-violet" />
              Send new pairs automatically
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
              <input type="checkbox" name="allowTrios" defaultChecked={settings.allowTrios} className="accent-violet" />
              Suggest groups of three
            </label>
            <label className="text-sm">
              <span className="font-semibold text-indigo">Lowest match score (40–95)</span>
              <input
                type="number"
                name="minScore"
                min={40}
                max={95}
                defaultValue={settings.minScore}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2"
              />
            </label>
            <label className="text-sm">
              <span className="font-semibold text-indigo">Open suggestions per influencer</span>
              <input
                type="number"
                name="maxPerInfluencer"
                min={1}
                max={10}
                defaultValue={settings.maxPerInfluencer}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2"
              />
              <span className="mt-1 block text-xs text-muted">
                The most for anyone. Each plan&apos;s &quot;Suggested collabs open at once&quot; row in Plans can set a lower number, and 0 leaves that plan out.
              </span>
            </label>
            <div className="sm:col-span-2 lg:col-span-4">
              <button type="submit" className="btn-secondary !py-1.5 text-xs">
                Save settings
              </button>
              <span className="ml-3 text-xs text-muted">
                With automatic sending off, new pairs wait here until you send them.
              </span>
            </div>
          </form>
        ) : null}
      </section>

      <section className="card-surface p-6">
        <h2 className="font-display text-xl font-bold text-indigo">Pair catalog</h2>
        <nav className="mt-3 flex flex-wrap gap-2 text-xs">
          {FILTERS.map((key) => (
            <Link
              key={key}
              href={key === "all" ? "/admin/pairings" : `/admin/pairings?status=${key}`}
              className={`rounded-full px-3 py-1 font-semibold ${status === key ? "bg-violet text-white" : "bg-lavender text-violet"}`}
            >
              {key === "all" ? `All (${total})` : `${STATUS_LABEL[key]} (${counts[key] ?? 0})`}
            </Link>
          ))}
        </nav>
        {rows.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            No pairs {status === "all" ? "yet" : "with this status"}.{" "}
            {status === "all" && canRun ? "Use Find pairs now to search the directory." : ""}
          </p>
        ) : (
          <ul className="mt-4 space-y-3">
            {rows.map((row) => (
              <li key={row.id} className="rounded-2xl border border-border bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-indigo">
                      {row.members.map((member, index) => (
                        <span key={member.slug}>
                          {index > 0 ? " + " : ""}
                          <Link href={`/c/${member.slug}`} className="hover:underline">
                            {member.name}
                          </Link>
                        </span>
                      ))}
                      <span className="ml-2 rounded-full bg-lavender px-2 py-0.5 text-xs font-semibold text-violet">
                        Score {row.score}
                      </span>
                      <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_COLOR[row.status] ?? ""}`}>
                        {STATUS_LABEL[row.status] ?? row.status}
                      </span>
                    </p>
                    <p className="mt-1 max-w-3xl text-sm text-ink">{row.explanation}</p>
                    {row.report ? (
                      <p className="mt-1 max-w-3xl text-xs text-muted">
                        Audience {row.report.combinedAudience.toLocaleString("en-US")}
                        {row.report.earningRange.high > 0
                          ? ` · joint deal ${row.report.earningRange.low.toLocaleString("en-US")}–${row.report.earningRange.high.toLocaleString("en-US")} ${row.report.earningRange.currency}`
                          : ""}
                        {row.report.industries.length ? ` · ${row.report.industries.join(", ")}` : ""}
                      </p>
                    ) : null}
                    <p className="mt-1 text-xs text-muted">
                      {row.explanationSource === "provider" ? "Report by AI" : "Report by rules"} · found{" "}
                      {row.createdAt.toLocaleDateString()}
                      {row.notifiedAt ? ` · sent ${row.notifiedAt.toLocaleDateString()}` : ""}
                      {row.status !== "suggested" ? ` · ${row.members.map((member) => `${member.name}: ${answer(member.response)}`).join(" · ")}` : ""}
                      {row.status === "notified" && row.expiresAt ? ` · closes ${row.expiresAt.toLocaleDateString()}` : ""}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {row.status === "suggested" && canRun ? (
                      <form action={actionNotifyPairing}>
                        <input type="hidden" name="id" value={row.id} />
                        <button type="submit" className="btn-primary !px-3 !py-1.5 text-xs">
                          Send to {row.members.length === 3 ? "all three" : "both"}
                        </button>
                      </form>
                    ) : null}
                    {(row.status === "suggested" || row.status === "notified") && canDismiss ? (
                      <form action={actionDismissPairing}>
                        <input type="hidden" name="id" value={row.id} />
                        <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                          Dismiss
                        </button>
                      </form>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
