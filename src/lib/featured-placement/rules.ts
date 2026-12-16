/**
 * Featured placement rules with no database: packages, slot scheduling, free plan days and display order.
 * Every price, day count and slot count comes from admin settings; nothing here sets a starting price.
 */

export type FeaturedPackage = {
  id: string;
  name: string;
  days: number;
  priceCents: number;
  active: boolean;
};

export type FeaturedRun = { creatorSlug: string; startsAt: Date; endsAt: Date };

export const FEATURED_MAX_DAYS = 365;
export const FEATURED_MAX_SLOTS = 100;
export const FEATURED_MAX_PACKAGES = 12;
export const FEATURED_MAX_PRICE_CENTS = 1_000_000;

const DAY = 24 * 60 * 60 * 1000;

function cleanId(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 40);
}

/** Stored packages, cleaned. Bad rows are dropped; ids stay unique. */
export function parsePackages(raw: unknown): FeaturedPackage[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: FeaturedPackage[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const id = cleanId(item.id);
    const name = String(item.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    const days = Math.round(Number(item.days));
    const priceCents = Math.round(Number(item.priceCents));
    if (!id || seen.has(id) || !name) continue;
    if (!Number.isFinite(days) || days < 1 || days > FEATURED_MAX_DAYS) continue;
    if (!Number.isFinite(priceCents) || priceCents < 0 || priceCents > FEATURED_MAX_PRICE_CENTS) continue;
    seen.add(id);
    out.push({ id, name, days, priceCents, active: item.active !== false });
    if (out.length >= FEATURED_MAX_PACKAGES) break;
  }
  return out;
}

export type PackageRowInput = { id?: string; name: string; days: string; price: string; active: boolean; remove?: boolean };

/** Admin package rows: blank rows are skipped, bad numbers are refused with a message. */
export function checkPackageRows(rows: PackageRowInput[]): { ok: true; packages: FeaturedPackage[] } | { ok: false; error: string } {
  const packages: FeaturedPackage[] = [];
  const used = new Set<string>();
  for (const row of rows) {
    if (row.remove) continue;
    const name = row.name.replace(/\s+/g, " ").trim();
    if (!name && !row.days.trim() && !row.price.trim()) continue;
    if (!name) return { ok: false, error: "Each package needs a name." };
    if (name.length > 60) return { ok: false, error: `"${name.slice(0, 20)}…" is longer than 60 characters.` };
    const days = Number(row.days);
    if (!Number.isInteger(days) || days < 1 || days > FEATURED_MAX_DAYS) {
      return { ok: false, error: `"${name}" needs a whole number of days from 1 to ${FEATURED_MAX_DAYS}.` };
    }
    const price = Number(row.price.replace(/[$,\s]/g, ""));
    if (!row.price.trim() || !Number.isFinite(price) || price < 0 || Math.round(price * 100) > FEATURED_MAX_PRICE_CENTS) {
      return { ok: false, error: `"${name}" needs a price in USD (0 or more).` };
    }
    let id = cleanId(row.id) || cleanId(`${days}d-${name}`);
    while (used.has(id)) id = `${id}-x`.slice(0, 40);
    used.add(id);
    packages.push({ id, name, days, priceCents: Math.round(price * 100), active: row.active });
  }
  if (packages.length > FEATURED_MAX_PACKAGES) return { ok: false, error: `Up to ${FEATURED_MAX_PACKAGES} packages.` };
  return { ok: true, packages };
}

/** Runs that overlap the moment t. */
function countAt(runs: FeaturedRun[], t: number) {
  return runs.filter((run) => run.startsAt.getTime() <= t && run.endsAt.getTime() > t).length;
}

/**
 * The earliest start for a new run of `days` days so that no more than `slots` runs overlap at any moment,
 * and so that one influencer never holds two slots at once (their new run starts when their last one ends).
 */
export function nextStart(input: { now: Date; days: number; slots: number; runs: FeaturedRun[]; creatorSlug: string }): Date {
  const now = input.now.getTime();
  const length = Math.max(1, input.days) * DAY;
  const live = input.runs.filter((run) => run.endsAt.getTime() > now);
  const ownEnd = live.filter((run) => run.creatorSlug === input.creatorSlug).reduce((max, run) => Math.max(max, run.endsAt.getTime()), now);
  const slots = Math.max(1, input.slots);
  const candidates = [ownEnd, ...live.map((run) => run.endsAt.getTime())].filter((t) => t >= ownEnd).sort((a, b) => a - b);
  for (const t of candidates) {
    // Concurrency only rises where a run starts, so checking t and every start inside the window is enough.
    const points = [t, ...live.map((run) => run.startsAt.getTime()).filter((s) => s > t && s < t + length)];
    if (points.every((p) => countAt(live, p) < slots)) return new Date(t);
  }
  return new Date(candidates[candidates.length - 1] ?? now);
}

export function addDays(start: Date, days: number) {
  return new Date(start.getTime() + days * DAY);
}

/** The first moment of the calendar month (UTC) that contains `now`. */
export function monthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Free plan days left this month: the plan allowance less plan days already taken this month. */
export function freeDaysLeft(allowance: number, takenThisMonth: number) {
  return Math.max(0, Math.round(allowance) - Math.max(0, Math.round(takenThisMonth)));
}

/** Can this plan buy? An empty list means every influencer plan can. */
export function planCanBuy(buyerPlans: string[], planCode: string) {
  return buyerPlans.length === 0 || buyerPlans.includes(planCode);
}

/**
 * Display order for the Featured row: paid and plan runs rotate on each visit so each one gets a fair share
 * of the first positions; admin hand-picked placements follow in their saved order. No slug appears twice.
 */
export function featuredOrder(input: { running: string[]; handPicked: string[]; seed: number }): string[] {
  const unique = [...new Set(input.running)];
  const shift = unique.length ? Math.abs(Math.floor(input.seed)) % unique.length : 0;
  const rotated = [...unique.slice(shift), ...unique.slice(0, shift)];
  const seen = new Set(rotated);
  return [...rotated, ...input.handPicked.filter((slug) => !seen.has(slug) && (seen.add(slug), true))];
}

/** "$5" or "$4.99". */
export function usdLabel(cents: number) {
  const dollars = Math.max(0, Math.round(cents)) / 100;
  return `$${dollars.toFixed(Number.isInteger(dollars) ? 0 : 2)}`;
}

/** "3 Jan 2027" in UTC, the same on server and client. */
export function dateLabel(date: Date) {
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
