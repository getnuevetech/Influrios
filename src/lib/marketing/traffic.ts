/**
 * Marketing traffic by channel: tracked links, channel detection and the page × channel table.
 * Pure helpers only (no database, no request), so they can be tested on their own. The database side is
 * in traffic-store.ts.
 */

export type TrafficPage = "card" | "influencer" | "business" | "global";

/** The four marketing landing pages, keyed by the funnel name MarketingEvent already uses. */
export const TRAFFIC_PAGES: ReadonlyArray<{ key: TrafficPage; path: string; label: string; savedEvent: string; savedLabel: string }> = [
  { key: "card", path: "/get-your-card", label: "Get your Card", savedEvent: "saved", savedLabel: "Cards saved" },
  { key: "influencer", path: "/collab-ideas", label: "Collab ideas", savedEvent: "ideas_saved", savedLabel: "Ideas saved" },
  { key: "business", path: "/campaign-brief", label: "Campaign brief", savedEvent: "brief_saved", savedLabel: "Briefs saved" },
  { key: "global", path: "/global-collab", label: "Global collab", savedEvent: "concept_saved", savedLabel: "Concepts saved" },
];

export function trafficPage(key: string) {
  return TRAFFIC_PAGES.find((page) => page.key === key) ?? null;
}

export type ChannelDef = { key: string; label: string; medium: string; domains: string[] };

/** The preset channel list. Admin can rename, hide or add channels; this list is used until the first edit. */
export const DEFAULT_CHANNELS: ChannelDef[] = [
  { key: "instagram", label: "Instagram", medium: "social", domains: ["instagram.com"] },
  { key: "facebook", label: "Facebook", medium: "social", domains: ["facebook.com", "fb.com", "fb.me", "messenger.com"] },
  { key: "tiktok", label: "TikTok", medium: "social", domains: ["tiktok.com"] },
  { key: "x", label: "X", medium: "social", domains: ["x.com", "twitter.com", "t.co"] },
  { key: "linkedin", label: "LinkedIn", medium: "social", domains: ["linkedin.com", "lnkd.in"] },
  { key: "whatsapp", label: "WhatsApp", medium: "messaging", domains: ["whatsapp.com", "wa.me"] },
  { key: "email", label: "Email", medium: "email", domains: [] },
  { key: "qr", label: "QR or print", medium: "qr", domains: [] },
];

/** utm_source, utm_campaign and channel keys: lower case letters, numbers, dots, dashes and underscores. */
export function cleanTag(value: unknown, max = 60) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, max);
}

export function cleanDomains(value: unknown): string[] {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[\s,]+/);
  const out: string[] = [];
  for (const item of list) {
    const domain = String(item ?? "")
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "")
      .replace(/^www\./, "");
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) && !out.includes(domain)) out.push(domain);
  }
  return out.slice(0, 20);
}

export function referrerHost(referrer: unknown): string {
  try {
    const url = new URL(String(referrer ?? ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function hostMatches(host: string, domain: string) {
  return host === domain || host.endsWith(`.${domain}`);
}

export type Touch = { source: string; medium: string; campaign: string };

/**
 * Names the channel of one visit. A tracked link's utm_source wins; without one, the referring site
 * (for example l.instagram.com) is matched to a channel's domains. Our own pages and no referrer at all
 * count as direct (source ""), as the existing marketing events already do.
 */
export function detectTouch(
  input: { utmSource?: unknown; utmMedium?: unknown; utmCampaign?: unknown; referrer?: unknown; ownHosts?: string[] },
  channels: ChannelDef[],
): Touch {
  const campaign = cleanTag(input.utmCampaign, 80);
  const utm = cleanTag(input.utmSource, 40);
  if (utm) {
    const channel = channels.find((item) => item.key === utm);
    return { source: utm, medium: cleanTag(input.utmMedium, 40) || channel?.medium || "", campaign };
  }
  const host = referrerHost(input.referrer);
  const own = (input.ownHosts ?? []).map((item) => item.toLowerCase().replace(/^www\./, ""));
  if (!host || own.some((item) => hostMatches(host, item))) return { source: "", medium: "", campaign };
  const channel = channels.find((item) => item.domains.some((domain) => hostMatches(host, domain)));
  return { source: channel ? channel.key : host.slice(0, 60), medium: "referral", campaign };
}

// ---------------------------------------------------------------------------
// First-touch cookie
// ---------------------------------------------------------------------------

export const TOUCH_COOKIE = "influrios_mkt_touch";
/** Long enough to cover the 90-day temporary window. */
export const TOUCH_COOKIE_DAYS = 90;

export function encodeTouch(touch: Touch & { page: string; at?: number }) {
  const body = JSON.stringify({ s: touch.source, m: touch.medium, c: touch.campaign, p: touch.page, t: touch.at ?? Date.now() });
  return Buffer.from(body, "utf8").toString("base64url");
}

export function decodeTouch(value: string | null | undefined): (Touch & { page: string }) | null {
  if (!value || value.length > 600) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const source = cleanTag(parsed.s, 60);
    if (!source) return null;
    return { source, medium: cleanTag(parsed.m, 40), campaign: cleanTag(parsed.c, 80), page: cleanTag(parsed.p, 20) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Landing page cookie
// ---------------------------------------------------------------------------

/**
 * The landing page of each funnel this browser last visited, so a later save or signup counts for the admin-made
 * page it came through: "card.{id}|influencer." (an empty id is the built-in page). Holds page ids only.
 */
export const LANDING_COOKIE = "influrios_mkt_lp";
export const LANDING_COOKIE_DAYS = 30;

const PAGE_ID = /^[a-z0-9]{0,40}$/;

export function decodeLandingCookie(value: string | null | undefined): Partial<Record<TrafficPage, string>> {
  const out: Partial<Record<TrafficPage, string>> = {};
  if (!value || value.length > 400) return out;
  for (const part of value.split("|")) {
    const [funnel, id = ""] = part.split(".");
    if (trafficPage(funnel) && PAGE_ID.test(id)) out[funnel as TrafficPage] = id;
  }
  return out;
}

export function encodeLandingCookie(current: Partial<Record<TrafficPage, string>>, funnel: TrafficPage, pageId: string) {
  const next = { ...current, [funnel]: PAGE_ID.test(pageId) ? pageId : "" };
  return Object.entries(next)
    .map(([key, id]) => `${key}.${id}`)
    .join("|");
}

// ---------------------------------------------------------------------------
// Tracked links
// ---------------------------------------------------------------------------

/** Short link codes: lower case letters, numbers and dashes, 2 to 40 long. They live at influrios.com/go/{code}. */
export function cleanLinkCode(value: unknown) {
  const code = cleanTag(value, 40).replace(/[._]/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  return /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/.test(code) ? code : "";
}

export function randomLinkCode(random: () => number = Math.random) {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 6; i += 1) out += alphabet[Math.floor(random() * alphabet.length)];
  return out;
}

/** `path` opens an admin-made landing page ("/{slug}") instead of the funnel's built-in page. */
export function trackedPath(input: { page: TrafficPage; source: string; medium: string; campaign: string; path?: string }) {
  const page = trafficPage(input.page);
  const params = new URLSearchParams({ utm_source: input.source });
  if (input.medium) params.set("utm_medium", input.medium);
  if (input.campaign) params.set("utm_campaign", input.campaign);
  return `${input.path || page?.path || "/"}?${params.toString()}`;
}

export function shortPath(code: string) {
  return `/go/${code}`;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export type EventCount = { funnel: string; eventType: string; source: string; campaign: string; count: number };

export type TrafficRow = {
  page: TrafficPage;
  source: string;
  campaign: string;
  visits: number;
  codes: number;
  saved: number;
  signups: number;
};

/** Visits ÷ signups as a whole percentage with one decimal, or "–" with no visits. */
export function percent(part: number, whole: number) {
  if (!whole) return "–";
  return `${Math.round((part / whole) * 1000) / 10}%`;
}

/** Turns grouped MarketingEvent counts into page × channel rows (optionally split by campaign), busiest first. */
export function trafficRows(counts: EventCount[], options: { byCampaign?: boolean } = {}): TrafficRow[] {
  const rows = new Map<string, TrafficRow>();
  for (const item of counts) {
    const page = trafficPage(item.funnel);
    if (!page) continue;
    const campaign = options.byCampaign ? item.campaign : "";
    const key = `${page.key}\u0000${item.source}\u0000${campaign}`;
    const row = rows.get(key) ?? { page: page.key, source: item.source, campaign, visits: 0, codes: 0, saved: 0, signups: 0 };
    if (item.eventType === "visit") row.visits += item.count;
    else if (item.eventType === "code_sent") row.codes += item.count;
    else if (item.eventType === page.savedEvent) row.saved += item.count;
    else if (item.eventType === "completed") row.signups += item.count;
    else continue;
    rows.set(key, row);
  }
  const order = TRAFFIC_PAGES.map((page) => page.key);
  return [...rows.values()].sort(
    (a, b) => order.indexOf(a.page) - order.indexOf(b.page) || b.visits - a.visits || b.signups - a.signups || a.source.localeCompare(b.source),
  );
}

export function sumRows(rows: TrafficRow[]) {
  return rows.reduce(
    (total, row) => ({
      visits: total.visits + row.visits,
      codes: total.codes + row.codes,
      saved: total.saved + row.saved,
      signups: total.signups + row.signups,
    }),
    { visits: 0, codes: 0, saved: 0, signups: 0 },
  );
}

export function channelLabel(source: string, channels: Array<{ key: string; label: string }>) {
  if (!source) return "Direct or unknown";
  return channels.find((item) => item.key === source)?.label ?? source;
}

/** Event types the dashboard reads. */
export const TRAFFIC_EVENT_TYPES = ["visit", "code_sent", "completed", ...new Set(TRAFFIC_PAGES.map((page) => page.savedEvent))];

/** Inclusive UTC day range from two yyyy-mm-dd strings, defaulting to the last 30 days. */
export function dayRange(from: unknown, to: unknown, now = new Date()) {
  const parse = (value: unknown) => {
    const text = String(value ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
    const date = new Date(`${text}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  let end = parse(to) ?? today;
  let start = parse(from) ?? new Date(end.getTime() - 29 * 86_400_000);
  if (start > end) [start, end] = [end, start];
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  return { start, endExclusive: new Date(end.getTime() + 86_400_000), from: iso(start), to: iso(end) };
}

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp\/|telegrambot|discordbot|headless/i;

/** Link previews and crawlers fetch pages too; they are not visits. */
export function looksLikeBot(userAgent: string | null | undefined) {
  return !userAgent || BOT_RE.test(userAgent);
}
