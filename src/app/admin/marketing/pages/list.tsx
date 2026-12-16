import Link from "next/link";
import { actionDuplicateLandingPage } from "@/app/admin/marketing/pages/landing-actions";
import { getLandingContent } from "@/lib/marketing/content";
import { landingPageStats, listLandingPages } from "@/lib/marketing/landing-pages";
import { LANDING_TYPES, landingType } from "@/lib/marketing/landing-types";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { sumRows, trafficRows } from "@/lib/marketing/traffic";
import { trafficCounts } from "@/lib/marketing/traffic-store";

const STATUS: Record<string, { label: string; className: string }> = {
  live: { label: "Live", className: "bg-[#DCFCE7] text-[#166534]" },
  draft: { label: "Draft", className: "bg-[#FEF3C7] text-[#92400E]" },
  off: { label: "Off", className: "bg-[#EEEEF2] text-[#555]" },
};

function Pill({ status }: { status: keyof typeof STATUS }) {
  const pill = STATUS[status];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${pill.className}`}>{pill.label}</span>;
}

function Thumb({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" className="h-12 w-20 rounded-md object-cover" /> : <span className="block h-12 w-20 rounded-md bg-[#F4F1FB]" />;
}

/**
 * Marketing > Landing pages: the four built-in pages and every page admins made from them, with the last 30
 * days of visits and saves. Built-in pages are edited and duplicated, never deleted.
 */
export async function LandingPagesList({ canEdit, notice }: { canEdit: boolean; notice: { error?: string; deleted?: string } }) {
  const now = new Date();
  const range = { start: new Date(now.getTime() - 30 * 86_400_000), endExclusive: new Date(now.getTime() + 86_400_000) };
  const [settings, pages, stats, builtIn] = await Promise.all([
    getIntakeSettings(),
    listLandingPages(),
    landingPageStats(30, now),
    Promise.all(
      LANDING_TYPES.map(async (type) => ({
        type,
        content: await getLandingContent(type.key),
        total: sumRows(trafficRows(await trafficCounts(range, type.funnel, ""))),
      })),
    ),
  ]);
  const cell = "py-3 pr-3 align-middle";
  return (
    <div className="max-w-6xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-indigo">Landing pages</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            The four built-in pages and the pages made from them. A new page works exactly like its type (intro, form, results, temporary
            account and signup) with its own words, photos and address. Pages of a type only open while that type is on in Marketing settings.
          </p>
        </div>
        {canEdit ? (
          <Link href="/admin/marketing/pages/new" className="btn-primary">
            New landing page
          </Link>
        ) : null}
      </div>
      {notice.deleted ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Deleted {notice.deleted}.</p> : null}
      {notice.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{notice.error}</p> : null}
      <div className="card-surface overflow-x-auto p-4">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-muted">
              <th className="py-2 pr-3" />
              <th className="py-2 pr-3">Page</th>
              <th className="py-2 pr-3">Type</th>
              <th className="py-2 pr-3">Address</th>
              <th className="py-2 pr-3 text-right">Visits (30 days)</th>
              <th className="py-2 pr-3 text-right">Saved (30 days)</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {builtIn.map(({ type, content, total }) => (
              <tr key={type.key} className="border-t border-border">
                <td className={cell}>
                  <Thumb src={content.slides[0]?.image ?? ""} />
                </td>
                <td className={`${cell} font-semibold text-indigo`}>{type.label}</td>
                <td className={cell}>{type.label}</td>
                <td className={cell}>
                  <a href={type.path} target="_blank" rel="noreferrer" className="underline">
                    {type.path}
                  </a>
                </td>
                <td className={`${cell} text-right`}>{total.visits}</td>
                <td className={`${cell} text-right`}>{total.saved}</td>
                <td className={cell}>
                  <span className="mr-1 inline-block rounded-full bg-[#EDE9FE] px-2.5 py-0.5 text-xs font-semibold text-[#5B21B6]">Built-in</span>
                  <Pill status={settings[type.switchKey] ? "live" : "off"} />
                </td>
                <td className={`${cell} whitespace-nowrap`}>
                  <Link href={`/admin/marketing/pages?page=${type.key}`} className="font-semibold text-violet underline">
                    Edit
                  </Link>
                  {canEdit ? (
                    <form action={actionDuplicateLandingPage} className="ml-3 inline">
                      <input type="hidden" name="from" value={`builtin:${type.key}`} />
                      <button type="submit" className="text-violet underline">
                        Duplicate
                      </button>
                    </form>
                  ) : null}
                </td>
              </tr>
            ))}
            {pages.map((page) => {
              const numbers = stats.get(page.id) ?? { visits: 0, saved: 0 };
              return (
                <tr key={page.id} className="border-t border-border">
                  <td className={cell}>
                    <Thumb src={page.content.slides[0]?.image ?? ""} />
                  </td>
                  <td className={`${cell} font-semibold text-indigo`}>{page.name}</td>
                  <td className={cell}>{landingType(page.type)?.label}</td>
                  <td className={cell}>
                    <a href={`/${page.slug}`} target="_blank" rel="noreferrer" className="underline">
                      /{page.slug}
                    </a>
                  </td>
                  <td className={`${cell} text-right`}>{numbers.visits}</td>
                  <td className={`${cell} text-right`}>{numbers.saved}</td>
                  <td className={cell}>
                    <Pill status={page.status} />
                  </td>
                  <td className={`${cell} whitespace-nowrap`}>
                    <Link href={`/admin/marketing/pages/${page.id}`} className="font-semibold text-violet underline">
                      Edit
                    </Link>
                    {canEdit ? (
                      <form action={actionDuplicateLandingPage} className="ml-3 inline">
                        <input type="hidden" name="from" value={page.id} />
                        <button type="submit" className="text-violet underline">
                          Duplicate
                        </button>
                      </form>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {pages.length ? null : <p className="mt-3 text-sm text-muted">No pages made yet. Press New landing page to make one.</p>}
      </div>
    </div>
  );
}
