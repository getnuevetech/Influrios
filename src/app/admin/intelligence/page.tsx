import Link from "next/link";
import { actionSaveIntelligenceNotes } from "@/app/admin/intelligence/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { AdminCollapse } from "@/components/admin-collapse";
import { hasPermission } from "@/lib/admin-auth";
import {
  getAllAudienceSnapshots,
  getIntelligenceStore,
  getNicheOverview,
  getRelationshipSignals,
  NICHE_BALANCE_LABEL,
} from "@/lib/intelligence";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";

export const metadata = { title: "Admin · Intelligence" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ saved?: string }> };

const SOURCE_LABEL: Record<string, string> = {
  claimed_metrics: "Influencer-provided",
  unavailable: "No audience data yet",
};

const INTRO_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  outreach: "Reaching out",
  introduced: "Introduced",
  in_conversation: "In conversation",
  paid: "Fee paid",
  declined: "Declined",
  closed: "Closed",
};

const BALANCE_COLOR: Record<string, string> = {
  more_requests: "bg-amber-100 text-amber-800",
  more_creators: "bg-[#EEF2FF] text-indigo",
  even: "bg-emerald-100 text-emerald-800",
};

export default async function AdminIntelligencePage({ searchParams }: Props) {
  const session = await requireAdminPage("intelligence");
  const canExport = hasPermission(session, "intelligence.export");
  const canEdit = hasPermission(session, "intelligence.edit");
  const params = await searchParams;
  const [store, snapshots, { trends, unmatched }, signals] = await Promise.all([
    getIntelligenceStore(),
    getAllAudienceSnapshots(),
    getNicheOverview(),
    getRelationshipSignals(),
  ]);
  const watched = new Set(store.watchedSpecialties);
  const needCreators = trends.filter((t) => t.balance === "more_requests").length;
  const withAudience = snapshots.filter((s) => s.source === "claimed_metrics").length;
  const sortedTrends = [...trends].sort((a, b) => Number(watched.has(b.specialty)) - Number(watched.has(a.specialty)));
  const specialtyOptions = SPECIALTY_TAXONOMY.flatMap((parent) => [
    { slug: parent.slug, name: parent.name },
    ...(parent.children ?? []).map((child) => ({ slug: child.slug, name: `${parent.name} · ${child.name}` })),
  ]);

  return (
    <div className="mx-auto max-w-[90rem] space-y-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
            ← Admin
          </Link>
          <h1 className="mt-2 font-display text-3xl font-bold text-indigo">Intelligence</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            What the marketplace looks like right now: each influencer&apos;s reach and audience, which niches
            businesses are asking for compared with how many influencers cover them, and managed introductions.
            Businesses on a plan with Intelligence see the same audience and niche data.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/business/intelligence" className="btn-secondary !py-2 text-sm">
            See the business view
          </Link>
          {canExport ? (
            <>
              <a href="/admin/intelligence/export?format=csv" className="btn-primary !py-2 text-sm">
                Download CSV
              </a>
              <a href="/admin/intelligence/export?format=json" className="btn-secondary !py-2 text-sm">
                Download JSON
              </a>
            </>
          ) : null}
        </div>
      </div>

      {params.saved ? <p className="text-sm font-semibold text-emerald-700">Notes saved.</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Influencers in the directory", value: String(snapshots.length) },
          { label: "With audience data", value: `${withAudience} of ${snapshots.length}` },
          { label: "Niches needing influencers", value: String(needCreators) },
          { label: "Managed introductions", value: String(signals.length) },
        ].map((card) => (
          <div key={card.label} className="rounded-2xl border border-[#E4EBFF] bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted">{card.label}</p>
            <p className="mt-1 font-display text-xl font-bold text-indigo">{card.value}</p>
          </div>
        ))}
      </div>

      <section className="card-surface overflow-x-auto p-6">
        <h2 className="font-display text-xl font-bold text-indigo">Niche demand</h2>
        <p className="mt-1 max-w-3xl text-xs text-muted">
          Open requests (briefs, proposals, agency campaigns and published listings) per specialty, compared with how
          many influencers list that specialty. &ldquo;More requests&rdquo; means businesses want more influencers
          there than the directory has.
          {unmatched > 0
            ? ` ${unmatched} open request${unmatched === 1 ? " doesn't" : "s don't"} name a known specialty and ${unmatched === 1 ? "isn't" : "aren't"} counted.`
            : ""}
        </p>
        {sortedTrends.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No open requests or influencer specialties yet.</p>
        ) : (
          <table className="mt-4 w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="pb-2 pr-3 font-semibold">Specialty</th>
                <th className="pb-2 pr-3 font-semibold">Open requests</th>
                <th className="pb-2 pr-3 font-semibold">Influencers</th>
                <th className="pb-2 font-semibold">Balance</th>
              </tr>
            </thead>
            <tbody>
              {sortedTrends.map((t) => (
                <tr key={t.specialty} className="border-t border-border">
                  <td className="py-2.5 pr-3 font-semibold text-indigo">
                    {t.label}
                    {watched.has(t.specialty) ? (
                      <span className="ml-2 rounded-full bg-lavender px-2 py-0.5 text-[11px] font-semibold text-violet">Watched</span>
                    ) : null}
                  </td>
                  <td className="py-2.5 pr-3">{t.requestCount}</td>
                  <td className="py-2.5 pr-3">{t.creatorSupply}</td>
                  <td className="py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${BALANCE_COLOR[t.balance] ?? ""}`}>
                      {NICHE_BALANCE_LABEL[t.balance]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card-surface overflow-x-auto p-6">
        <h2 className="font-display text-xl font-bold text-indigo">Influencer audiences</h2>
        <p className="mt-1 max-w-3xl text-xs text-muted">
          Reach adds up follower counts across linked social accounts. Engagement, gender, age and top location appear
          only when the influencer has provided their audience figures.
        </p>
        {snapshots.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No influencers in the directory yet.</p>
        ) : (
          <table className="mt-4 w-full min-w-[760px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="pb-2 pr-3 font-semibold">Influencer</th>
                <th className="pb-2 pr-3 font-semibold">Reach</th>
                <th className="pb-2 pr-3 font-semibold">Platforms</th>
                <th className="pb-2 pr-3 font-semibold">Engagement</th>
                <th className="pb-2 pr-3 font-semibold">Top location</th>
                <th className="pb-2 font-semibold">Audience data</th>
              </tr>
            </thead>
            <tbody>
              {snapshots.map((s) => (
                <tr key={s.creatorSlug} className="border-t border-border">
                  <td className="py-2.5 pr-3 font-semibold text-indigo">
                    <Link href={`/c/${s.creatorSlug}`} className="hover:underline">
                      {s.displayName}
                    </Link>
                  </td>
                  <td className="py-2.5 pr-3">{s.totalReach || "—"}</td>
                  <td className="py-2.5 pr-3 text-xs capitalize">{s.primaryPlatforms.join(", ") || "—"}</td>
                  <td className="py-2.5 pr-3">{s.engagementRate || "—"}</td>
                  <td className="py-2.5 pr-3">{s.topLocations[0]?.name ?? "—"}</td>
                  <td className="py-2.5 text-xs text-muted">{SOURCE_LABEL[s.source] ?? s.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card-surface p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-xl font-bold text-indigo">Managed introductions</h2>
          <Link href="/admin/matching" className="text-sm font-semibold text-violet hover:underline">
            Manage in Managed Matching →
          </Link>
        </div>
        {signals.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No introductions yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-border">
            {signals.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div>
                  <p className="font-semibold text-indigo">{s.title}</p>
                  <p className="text-xs text-muted">{s.parties.join(" ↔ ")}</p>
                  {s.note ? <p className="text-xs text-muted">{s.note}</p> : null}
                </div>
                <span className="rounded-full bg-lavender px-2.5 py-1 text-xs font-bold text-violet">
                  {INTRO_STATUS_LABEL[s.status] ?? s.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AdminCollapse title="Team notes and watched specialties">
        <p className="mt-1 text-xs text-muted">
          Notes are for the admin team only. Watched specialties are pinned to the top of Niche demand.
          {store.lastExportAt ? ` Last download ${new Date(store.lastExportAt).toLocaleString()}.` : ""}
        </p>
        <form action={actionSaveIntelligenceNotes} className="mt-4 space-y-4">
          <label className="block text-sm font-semibold text-indigo">
            Notes
            <textarea
              name="notes"
              rows={3}
              defaultValue={store.notes}
              disabled={!canEdit}
              className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal"
            />
          </label>
          <fieldset>
            <legend className="text-sm font-semibold text-indigo">Watched specialties</legend>
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
              {specialtyOptions.map((option) => (
                <label key={option.slug} className="flex items-center gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    name="watched"
                    value={option.slug}
                    defaultChecked={watched.has(option.slug)}
                    disabled={!canEdit}
                    className="accent-violet"
                  />
                  {option.name}
                </label>
              ))}
            </div>
          </fieldset>
          {canEdit ? (
            <button type="submit" className="btn-primary !py-2 text-sm">
              Save notes
            </button>
          ) : (
            <p className="text-xs text-muted">Editing needs the Edit intelligence notes feature on your access level.</p>
          )}
        </form>
      </AdminCollapse>
    </div>
  );
}
