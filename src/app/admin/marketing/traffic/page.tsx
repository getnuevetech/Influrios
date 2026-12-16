import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import {
  channelLabel,
  dayRange,
  percent,
  sumRows,
  trafficPage,
  trafficRows,
  TRAFFIC_PAGES,
  type TrafficRow,
} from "@/lib/marketing/traffic";
import { listLandingPages } from "@/lib/marketing/landing-pages";
import { landingType } from "@/lib/marketing/landing-types";
import { listChannels, trafficCounts } from "@/lib/marketing/traffic-store";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Marketing traffic" };

const input = "mt-1 rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";

type Params = { from?: string; to?: string; page?: string; group?: string };

function Numbers({ row, strong }: { row: { visits: number; codes: number; saved: number; signups: number }; strong?: boolean }) {
  const cell = `py-2 pr-3 text-right ${strong ? "font-semibold text-indigo" : ""}`;
  return (
    <>
      <td className={cell}>{row.visits}</td>
      <td className={cell}>{row.codes}</td>
      <td className={cell}>{row.saved}</td>
      <td className={cell}>{row.signups}</td>
      <td className={cell}>{percent(row.saved, row.visits)}</td>
      <td className={cell}>{percent(row.signups, row.visits)}</td>
    </>
  );
}

const HEAD = ["Visits", "Codes sent", "Saved", "Signups", "Save rate", "Signup rate"];

export default async function AdminMarketingTrafficPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdminPage("marketing");
  const params = await searchParams;
  const range = dayRange(params.from, params.to);
  const pageFilter = trafficPage(params.page ?? "")?.key;
  const byCampaign = params.group === "campaign";
  const [channels, counts, landingPages] = await Promise.all([listChannels(), trafficCounts(range, pageFilter), listLandingPages()]);
  // Pages made in Marketing > Landing pages: each also counts in its funnel above, and on its own here.
  const madePages = await Promise.all(
    landingPages
      .filter((page) => !pageFilter || landingType(page.type)?.funnel === pageFilter)
      .map(async (page) => ({ page, total: sumRows(trafficRows(await trafficCounts(range, landingType(page.type)!.funnel, page.id))) })),
  );
  const rows = trafficRows(counts, { byCampaign });
  const byChannel = new Map<string, TrafficRow>();
  for (const row of trafficRows(counts)) {
    const total = byChannel.get(row.source) ?? { ...row, page: row.page, visits: 0, codes: 0, saved: 0, signups: 0 };
    total.visits += row.visits;
    total.codes += row.codes;
    total.saved += row.saved;
    total.signups += row.signups;
    byChannel.set(row.source, total);
  }
  const channelTotals = [...byChannel.values()].sort((a, b) => b.visits - a.visits || b.signups - a.signups);
  const maxVisits = Math.max(1, ...channelTotals.map((row) => row.visits));
  const pages = TRAFFIC_PAGES.filter((page) => !pageFilter || page.key === pageFilter);
  const presets = [7, 30, 90].map((days) => {
    const preset = dayRange(new Date(range.endExclusive.getTime() - days * 86_400_000).toISOString().slice(0, 10), range.to);
    return { days, href: `/admin/marketing/traffic?${new URLSearchParams({ ...params, from: preset.from, to: preset.to }).toString()}` };
  });

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Traffic by channel</h1>
        <p className="mt-1 text-sm text-muted">
          Visits and results on the landing pages by the channel that brought them (each funnel includes the pages made from it in Landing pages): a tracked link&apos;s tags, else the referring site. Saves
          and signups count for the visitor&apos;s first channel, even days later. Make links to post in{" "}
          <Link href="/admin/marketing/links" className="text-violet underline">Tracked links</Link>.
        </p>
      </div>

      <form className="card-surface flex flex-wrap items-end gap-3 p-4" method="get">
        <label className="text-sm font-semibold text-indigo">
          From
          <input type="date" name="from" defaultValue={range.from} className={`${input} block`} />
        </label>
        <label className="text-sm font-semibold text-indigo">
          To
          <input type="date" name="to" defaultValue={range.to} className={`${input} block`} />
        </label>
        <label className="text-sm font-semibold text-indigo">
          Page
          <select name="page" defaultValue={pageFilter ?? ""} className={`${input} block`}>
            <option value="">All pages</option>
            {TRAFFIC_PAGES.map((page) => (
              <option key={page.key} value={page.key}>
                {page.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold text-indigo">
          Rows
          <select name="group" defaultValue={byCampaign ? "campaign" : "channel"} className={`${input} block`}>
            <option value="channel">By channel</option>
            <option value="campaign">By channel and campaign</option>
          </select>
        </label>
        <button type="submit" className="btn-primary">Show</button>
        <div className="flex gap-3 pb-2 text-sm">
          {presets.map((preset) => (
            <Link key={preset.days} href={preset.href} className="text-violet underline">
              Last {preset.days} days
            </Link>
          ))}
        </div>
        <p className="w-full text-xs text-muted">Days are UTC. One visit per browser, page and day.</p>
      </form>

      <section className="card-surface p-5">
        <h2 className="font-semibold text-indigo">Which channel brings the most</h2>
        {channelTotals.length ? (
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="text-left text-muted">
                <th className="py-2 pr-3">Channel</th>
                <th className="w-1/3 py-2 pr-3" />
                {HEAD.map((head) => (
                  <th key={head} className="py-2 pr-3 text-right">{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {channelTotals.map((row) => (
                <tr key={row.source} className="border-t border-border">
                  <td className="py-2 pr-3 font-semibold text-indigo">{channelLabel(row.source, channels)}</td>
                  <td className="py-2 pr-3">
                    <div className="h-2.5 rounded-full bg-[#EEF0F8]">
                      <div className="h-2.5 rounded-full bg-[#5B4CF0]" style={{ width: `${Math.round((row.visits / maxVisits) * 100)}%` }} />
                    </div>
                  </td>
                  <Numbers row={row} />
                </tr>
              ))}
              <tr className="border-t-2 border-border">
                <td className="py-2 pr-3 font-semibold text-indigo">All channels</td>
                <td />
                <Numbers row={sumRows(channelTotals)} strong />
              </tr>
            </tbody>
          </table>
        ) : (
          <p className="mt-2 text-sm text-muted">No visits in this period yet.</p>
        )}
      </section>

      {pages.map((page) => {
        const pageRows = rows.filter((row) => row.page === page.key);
        return (
          <section key={page.key} className="card-surface p-5">
            <h2 className="font-semibold text-indigo">
              {page.label} <span className="text-sm font-normal text-muted">{page.path}</span>
            </h2>
            {pageRows.length ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted">
                      <th className="py-2 pr-3">Channel</th>
                      {byCampaign ? <th className="py-2 pr-3">Campaign</th> : null}
                      {HEAD.map((head) => (
                        <th key={head} className="py-2 pr-3 text-right">{head === "Saved" ? page.savedLabel : head}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((row) => (
                      <tr key={`${row.source}:${row.campaign}`} className="border-t border-border">
                        <td className="py-2 pr-3">{channelLabel(row.source, channels)}</td>
                        {byCampaign ? <td className="py-2 pr-3">{row.campaign || <span className="text-muted">None</span>}</td> : null}
                        <Numbers row={row} />
                      </tr>
                    ))}
                    <tr className="border-t-2 border-border">
                      <td className="py-2 pr-3 font-semibold text-indigo">Total</td>
                      {byCampaign ? <td /> : null}
                      <Numbers row={sumRows(pageRows)} strong />
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted">No visits in this period.</p>
            )}
          </section>
        );
      })}
      {madePages.length ? (
        <section className="card-surface p-5">
          <h2 className="font-semibold text-indigo">Pages made in Landing pages</h2>
          <p className="mt-1 text-xs text-muted">Each page on its own, for the same period. Its numbers are also in its funnel above.</p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-2 pr-3">Page</th>
                  {HEAD.map((head) => (
                    <th key={head} className="py-2 pr-3 text-right">{head}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {madePages.map(({ page, total }) => (
                  <tr key={page.id} className="border-t border-border">
                    <td className="py-2 pr-3">
                      <Link href={`/admin/marketing/pages/${page.id}`} className="font-semibold text-indigo underline">{page.name}</Link>
                      <div className="text-xs text-muted">/{page.slug} · {landingType(page.type)?.label}</div>
                    </td>
                    <Numbers row={total} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
