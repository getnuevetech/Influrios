/** Filters for the Admin activity page (the audit log). Pure, so the rules are tested without a database. */

export const ACTIVITY_PAGE_SIZE = 50;

export type ActivityFilters = {
  actor: string;
  area: string;
  q: string;
  from: string;
  to: string;
  page: number;
};

/** The area of an audit action: the part before the first "." or "_" (for example "access" or "funding"). */
export function activityArea(action: string): string {
  const match = /^[a-z0-9]+/i.exec(action.trim());
  return (match?.[0] ?? "other").toLowerCase();
}

function isoDay(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? value : "";
}

export function parseActivityFilters(raw: Record<string, string | string[] | undefined>): ActivityFilters {
  const one = (key: string) => {
    const value = raw[key];
    return (Array.isArray(value) ? value[0] : value) ?? "";
  };
  const area = one("area").trim().toLowerCase();
  return {
    actor: one("actor").trim().slice(0, 200),
    area: /^[a-z0-9]{1,40}$/.test(area) ? area : "",
    q: one("q").trim().slice(0, 200),
    from: isoDay(one("from")),
    to: isoDay(one("to")),
    page: Math.max(1, Math.min(10_000, Number.parseInt(one("page"), 10) || 1)),
  };
}

/** Prisma `where` for AuditLog. `to` includes the whole day. */
export function activityWhere(filters: ActivityFilters) {
  const and: Record<string, unknown>[] = [];
  if (filters.actor) and.push({ actor: { equals: filters.actor, mode: "insensitive" } });
  if (filters.area) {
    and.push({
      OR: [
        { action: { equals: filters.area } },
        { action: { startsWith: `${filters.area}.` } },
        { action: { startsWith: `${filters.area}_` } },
        { action: { startsWith: `${filters.area}:` } },
      ],
    });
  }
  if (filters.q) {
    and.push({
      OR: [
        { action: { contains: filters.q, mode: "insensitive" } },
        { objectType: { contains: filters.q, mode: "insensitive" } },
        { objectId: { contains: filters.q, mode: "insensitive" } },
        { actor: { contains: filters.q, mode: "insensitive" } },
      ],
    });
  }
  if (filters.from || filters.to) {
    const createdAt: { gte?: Date; lt?: Date } = {};
    if (filters.from) createdAt.gte = new Date(`${filters.from}T00:00:00Z`);
    if (filters.to) createdAt.lt = new Date(Date.parse(`${filters.to}T00:00:00Z`) + 86_400_000);
    and.push({ createdAt });
  }
  return and.length ? { AND: and } : {};
}

/** Query string for a page link that keeps the current filters. */
export function activityHref(filters: ActivityFilters, page: number): string {
  const params = new URLSearchParams();
  for (const key of ["actor", "area", "q", "from", "to"] as const) {
    if (filters[key]) params.set(key, filters[key]);
  }
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/admin/activity?${query}` : "/admin/activity";
}
