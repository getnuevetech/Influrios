import Link from "next/link";
import { requireAdminPermissionPage } from "@/app/admin/guard";
import { prisma } from "@/lib/db";
import {
  ACTIVITY_PAGE_SIZE,
  activityArea,
  activityHref,
  activityWhere,
  parseActivityFilters,
} from "@/lib/admin-activity";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin activity · Admin" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo";

function when(date: Date) {
  return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function detail(value: unknown) {
  if (value == null) return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** Read-only audit log: who changed what in the admin and when. Needs the Admin activity permission. */
export default async function AdminActivityPage({ searchParams }: Props) {
  await requireAdminPermissionPage("access.audit", "/admin/activity");
  const filters = parseActivityFilters(await searchParams);
  const where = activityWhere(filters);
  const [total, rows, actions, actors] = await Promise.all([
    prisma.auditLog.count({ where }).catch(() => 0),
    prisma.auditLog
      .findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (filters.page - 1) * ACTIVITY_PAGE_SIZE,
        take: ACTIVITY_PAGE_SIZE,
      })
      .catch(() => null),
    prisma.auditLog.findMany({ distinct: ["action"], select: { action: true }, take: 1000 }).catch(() => []),
    prisma.auditLog
      .findMany({ distinct: ["actor"], select: { actor: true }, orderBy: { actor: "asc" }, take: 300 })
      .catch(() => []),
  ]);
  const areas = [...new Set(actions.map((row) => activityArea(row.action)))].sort();
  const pages = Math.max(1, Math.ceil(total / ACTIVITY_PAGE_SIZE));

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Admin activity</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Every recorded admin and system change: sign-ins, access changes, money actions, reviews and settings. Nothing
          here can be changed or deleted.
        </p>
      </div>

      <form method="get" action="/admin/activity" className="card-surface grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <label className="text-xs font-bold uppercase tracking-wide text-muted lg:col-span-2">
          Admin or actor
          <select name="actor" defaultValue={filters.actor} className={input}>
            <option value="">Everyone</option>
            {actors.map((row) => (
              <option key={row.actor} value={row.actor}>
                {row.actor}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold uppercase tracking-wide text-muted">
          Area
          <select name="area" defaultValue={filters.area} className={input}>
            <option value="">All areas</option>
            {areas.map((area) => (
              <option key={area} value={area}>
                {area}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold uppercase tracking-wide text-muted">
          From
          <input type="date" name="from" defaultValue={filters.from} className={input} />
        </label>
        <label className="text-xs font-bold uppercase tracking-wide text-muted">
          To
          <input type="date" name="to" defaultValue={filters.to} className={input} />
        </label>
        <label className="text-xs font-bold uppercase tracking-wide text-muted">
          Search
          <input name="q" defaultValue={filters.q} placeholder="Action or record id" className={input} />
        </label>
        <div className="flex items-end gap-2 lg:col-span-6">
          <button type="submit" className="btn-primary">
            Show
          </button>
          <Link href="/admin/activity" className="text-sm font-semibold text-violet hover:underline">
            Clear
          </Link>
          <span className="ml-auto text-xs text-muted">
            {total.toLocaleString("en-US")} entr{total === 1 ? "y" : "ies"}
          </span>
        </div>
      </form>

      {!rows ? <p className="text-sm text-amber-800">The activity log is unavailable right now.</p> : null}
      {rows && rows.length === 0 ? <p className="text-sm text-muted">No activity matches these filters.</p> : null}
      {rows && rows.length > 0 ? (
        <div className="card-surface overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F7F9FF] text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Record</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const before = detail(row.before);
                const after = detail(row.after);
                return (
                  <tr key={row.id} className="border-t border-[#EEF2FF] align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-muted">{when(row.createdAt)}</td>
                    <td className="px-4 py-3 text-indigo">{row.actor}</td>
                    <td className="px-4 py-3 font-semibold text-indigo">{row.action}</td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {row.objectType}
                      {row.objectId ? <span className="block break-all">{row.objectId}</span> : null}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {before || after ? (
                        <details>
                          <summary className="cursor-pointer font-semibold text-violet">Show</summary>
                          {before ? (
                            <>
                              <p className="mt-2 font-semibold text-muted">Before</p>
                              <pre className="max-w-md overflow-x-auto whitespace-pre-wrap break-all rounded bg-[#F7F9FF] p-2">{before}</pre>
                            </>
                          ) : null}
                          {after ? (
                            <>
                              <p className="mt-2 font-semibold text-muted">After</p>
                              <pre className="max-w-md overflow-x-auto whitespace-pre-wrap break-all rounded bg-[#F7F9FF] p-2">{after}</pre>
                            </>
                          ) : null}
                        </details>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {pages > 1 ? (
        <nav className="flex items-center justify-between text-sm" aria-label="Pages">
          {filters.page > 1 ? (
            <Link href={activityHref(filters, filters.page - 1)} className="font-semibold text-violet hover:underline">
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">
            Page {filters.page} of {pages}
          </span>
          {filters.page < pages ? (
            <Link href={activityHref(filters, filters.page + 1)} className="font-semibold text-violet hover:underline">
              Older →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
