/**
 * Campaign dates. Owners pick dates (YYYY-MM-DD) in a time zone; a page starts at local midnight on the start
 * date and ends at local midnight after the end date. Instants are stored in UTC. No libraries: the offset of
 * a zone at an instant comes from Intl, and two passes settle daylight-saving changes.
 */

function zoneOffsetMs(timeZone: string, instant: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The UTC instant of 00:00 local time on a date in a zone. */
export function localMidnightUtc(date: string, timeZone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(wall)) return null;
  const check = new Date(wall);
  if (check.getUTCFullYear() !== Number(m[1]) || check.getUTCMonth() !== Number(m[2]) - 1 || check.getUTCDate() !== Number(m[3])) return null;
  try {
    let guess = wall - zoneOffsetMs(timeZone, new Date(wall));
    guess = wall - zoneOffsetMs(timeZone, new Date(guess));
    return new Date(guess);
  } catch {
    return null;
  }
}

export function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Today's date (YYYY-MM-DD) in a zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return parts.slice(0, 10);
}

export type WindowResult =
  | { ok: true; startsAt: Date; endsAt: Date }
  | { ok: false; field: "startDate" | "endDate" | "timeZone"; message: string };

/**
 * Check a page's dates and turn them into its live window. Same-day campaigns are allowed. The end can't be
 * in the past, and a page bought as an extra may run at most maxRunDays.
 */
export function campaignWindow(input: {
  startDate: string;
  endDate: string;
  timeZone: string;
  now: Date;
  maxRunDays?: number;
  /** The admin's wording for a run that is too long, already filled in. */
  maxRunMessage?: string;
}): WindowResult {
  if (!input.startDate) return { ok: false, field: "startDate", message: "Choose a start date." };
  if (!input.endDate) return { ok: false, field: "endDate", message: "Choose an end date." };
  if (input.endDate < input.startDate) return { ok: false, field: "endDate", message: "The end date can't be before the start date." };
  const startsAt = localMidnightUtc(input.startDate, input.timeZone);
  const endsAt = localMidnightUtc(nextDay(input.endDate), input.timeZone);
  if (!startsAt || !endsAt) return { ok: false, field: "timeZone", message: "Choose a time zone from the list." };
  if (endsAt.getTime() <= input.now.getTime()) return { ok: false, field: "endDate", message: "The end date has already passed." };
  if (input.maxRunDays && endsAt.getTime() - Math.max(startsAt.getTime(), input.now.getTime()) > input.maxRunDays * 86_400_000 + 3_600_000) {
    return { ok: false, field: "endDate", message: input.maxRunMessage || `An extra page can run for up to ${input.maxRunDays} days.` };
  }
  const days = (endsAt.getTime() - startsAt.getTime()) / 86_400_000;
  if (days > 366) return { ok: false, field: "endDate", message: "A campaign can run for up to a year." };
  return { ok: true, startsAt, endsAt };
}

/**
 * What a page is right now, from its stored status and its window. Public reads use this, so a late sweep
 * never shows a page early or keeps an ended page live.
 */
export function effectiveStatus(page: { status: string; startsAt: Date | null; endsAt: Date | null }, now: Date): string {
  const ended = page.endsAt && page.endsAt.getTime() <= now.getTime();
  if ((page.status === "scheduled" || page.status === "live" || page.status === "paused") && ended) return "ended";
  if (page.status === "scheduled" && page.startsAt && page.startsAt.getTime() <= now.getTime()) return "live";
  return page.status;
}

export function formatInZone(instant: Date, timeZone: string): string {
  return instant.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone });
}
