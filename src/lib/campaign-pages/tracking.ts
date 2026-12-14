import { createHash, randomInt } from "crypto";

import { prisma } from "@/lib/db";
import { requireAuthSecret } from "@/lib/app-secret";
import { cleanTag, looksLikeBot, referrerHost } from "@/lib/marketing/traffic";
import { cleanPageCode } from "@/lib/campaign-pages/capacity";
import { effectiveStatus } from "@/lib/campaign-pages/dates";
import { campaignPagesOn } from "@/lib/campaign-pages/settings";
import { campaignAudit, type CampaignOwner } from "@/lib/campaign-pages/store";

export const SHORT_ORIGIN = "https://inflr.me";
export const MAX_PLACEMENTS = 20;
export const EVENT_KINDS = ["visit", "cta_click"] as const;
export type CampaignEventKind = (typeof EVENT_KINDS)[number];

/** Where a link is shared. The owner picks one when adding a placement; it names the channel in reports. */
export const PLACEMENT_SOURCES = [
  { key: "instagram", label: "Instagram" },
  { key: "tiktok", label: "TikTok" },
  { key: "youtube", label: "YouTube" },
  { key: "facebook", label: "Facebook" },
  { key: "x", label: "X" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "email", label: "Email" },
  { key: "print", label: "Print or QR" },
  { key: "other", label: "Other" },
] as const;

/** Referring sites we name; anything else shows as its domain. */
const REFERRER_SOURCES: Array<[string, string]> = [
  ["instagram.com", "instagram"],
  ["tiktok.com", "tiktok"],
  ["youtube.com", "youtube"],
  ["youtu.be", "youtube"],
  ["facebook.com", "facebook"],
  ["fb.com", "facebook"],
  ["t.co", "x"],
  ["x.com", "x"],
  ["twitter.com", "x"],
  ["linkedin.com", "linkedin"],
  ["lnkd.in", "linkedin"],
  ["google.com", "google"],
];

export function sourceLabel(source: string): string {
  if (!source) return "Direct or unknown";
  const known = PLACEMENT_SOURCES.find((item) => item.key === source);
  if (known) return known.label;
  if (source === "google") return "Google";
  return source;
}

const PLACEMENT_RE = /^[a-z0-9]{4,12}$/;
const PLACEMENT_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function cleanPlacementCode(value: unknown): string | null {
  const code = String(value ?? "").trim().toLowerCase();
  return PLACEMENT_RE.test(code) ? code : null;
}

/** A link's display name: plain text, one line, up to 60 characters. */
export function cleanPlacementName(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

export function newPlacementCode(pick: (max: number) => number = randomInt): string {
  let code = "";
  for (let i = 0; i < 6; i += 1) code += PLACEMENT_ALPHABET[pick(PLACEMENT_ALPHABET.length)];
  return code;
}

/** The short link for a page, or for one placement of it. */
export function campaignShortUrl(pageCode: string, placementCode?: string | null): string {
  return placementCode ? `${SHORT_ORIGIN}/p/${pageCode}/${placementCode}` : `${SHORT_ORIGIN}/p/${pageCode}`;
}

/**
 * The channel of one visit: the placement's source wins, then a tracked link's utm_source, then the
 * referring site. Our own sites and no referrer count as direct ("").
 */
export function channelFor(input: { placementSource?: string | null; utmSource?: unknown; referrer?: unknown; requestHost?: string }): string {
  if (input.placementSource) return input.placementSource;
  const utm = cleanTag(input.utmSource, 40).toLowerCase();
  if (utm) return utm;
  const host = referrerHost(input.referrer);
  if (!host) return "";
  const own = (input.requestHost ?? "").toLowerCase().replace(/^www\./, "").split(":")[0];
  if (host === own || host === "influrios.com" || host.endsWith(".influrios.com") || host === "inflr.me") return "";
  const named = REFERRER_SOURCES.find(([domain]) => host === domain || host.endsWith(`.${domain}`));
  return named ? named[1] : host.slice(0, 60);
}

/** A daily, salted hash of the visitor: counts one visit per person per page per day; stores no address. */
export function visitorHashFor(input: { pageId: string; ip: string; userAgent: string; day: string }): string {
  let salt = "";
  try {
    salt = requireAuthSecret("account");
  } catch {
    salt = "campaign-pages";
  }
  return createHash("sha256").update(`${salt}|${input.pageId}|${input.day}|${input.ip}|${input.userAgent}`).digest("hex").slice(0, 32);
}

export type RecordInput = {
  code: string;
  kind: CampaignEventKind;
  placement?: unknown;
  utmSource?: unknown;
  referrer?: unknown;
  requestHost?: string;
  ip: string;
  userAgent: string | null;
  now?: Date;
};

/**
 * Count a visit or a button click on a live page. Crawlers and link previews are skipped, and one person
 * counts once per page, kind and day. Returns the page's button link for clicks.
 */
export async function recordCampaignEvent(input: RecordInput): Promise<{ counted: boolean; ctaUrl: string | null; pageCode: string | null }> {
  const code = cleanPageCode(input.code);
  if (!code) return { counted: false, ctaUrl: null, pageCode: null };
  const now = input.now ?? new Date();
  const page = await prisma.campaignPage.findUnique({
    where: { code },
    select: { id: true, code: true, status: true, startsAt: true, endsAt: true, takenDownAt: true, liveRevisionId: true },
  });
  if (!page || !page.liveRevisionId || page.takenDownAt || !(await campaignPagesOn())) return { counted: false, ctaUrl: null, pageCode: page?.code ?? null };
  const live = effectiveStatus(page, now) === "live";
  let ctaUrl: string | null = null;
  if (input.kind === "cta_click" && live) {
    const revision = await prisma.campaignPageRevision.findUnique({ where: { id: page.liveRevisionId }, select: { content: true } });
    const url = (revision?.content as { ctaUrl?: unknown } | null)?.ctaUrl;
    ctaUrl = typeof url === "string" && /^https:\/\//i.test(url) ? url : null;
  }
  if (!live || looksLikeBot(input.userAgent)) return { counted: false, ctaUrl, pageCode: page.code };
  const placementCode = cleanPlacementCode(input.placement);
  const placement = placementCode
    ? await prisma.campaignPagePlacement.findUnique({ where: { code: placementCode }, select: { id: true, pageId: true, source: true, archivedAt: true } })
    : null;
  const usable = placement && placement.pageId === page.id ? placement : null;
  const day = now.toISOString().slice(0, 10);
  const visitorHash = visitorHashFor({ pageId: page.id, ip: input.ip, userAgent: input.userAgent ?? "", day });
  const counted = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cpe:${page.id}:${visitorHash}:${input.kind}`}))`;
    const seen = await tx.campaignPageEvent.findFirst({ where: { pageId: page.id, kind: input.kind, day, visitorHash }, select: { id: true } });
    if (seen) return false;
    // A click comes from our own page, so without a link code it takes the channel of that day's visit.
    const visit =
      input.kind === "cta_click" && !usable
        ? await tx.campaignPageEvent.findFirst({ where: { pageId: page.id, kind: "visit", day, visitorHash }, select: { channel: true, placementId: true } })
        : null;
    await tx.campaignPageEvent.create({
      data: {
        pageId: page.id,
        placementId: usable?.id ?? visit?.placementId ?? null,
        kind: input.kind,
        channel: visit
          ? visit.channel
          : channelFor({ placementSource: usable?.source, utmSource: input.utmSource, referrer: input.referrer, requestHost: input.requestHost }),
        visitorHash,
        day,
        createdAt: now,
      },
    });
    return true;
  });
  return { counted, ctaUrl, pageCode: page.code };
}

export async function ownedPage(owner: CampaignOwner, pageId: string) {
  const page = await prisma.campaignPage.findUnique({ where: { id: pageId }, select: { id: true, ownerKey: true, code: true } });
  return page && page.ownerKey === owner.key ? page : null;
}

export async function listPlacements(pageId: string) {
  return prisma.campaignPagePlacement.findMany({ where: { pageId, archivedAt: null }, orderBy: { createdAt: "asc" } });
}

export async function createPlacement(input: { owner: CampaignOwner; actorUserId: string; pageId: string; name: unknown; source: unknown }) {
  const page = await ownedPage(input.owner, input.pageId);
  if (!page) return { ok: false as const, error: "Page not found." };
  const name = cleanPlacementName(input.name);
  if (!name) return { ok: false as const, error: "Name where you'll share this link, for example Instagram bio." };
  const source = PLACEMENT_SOURCES.find((item) => item.key === input.source)?.key ?? "other";
  const count = await prisma.campaignPagePlacement.count({ where: { pageId: page.id, archivedAt: null } });
  if (count >= MAX_PLACEMENTS) return { ok: false as const, error: `A page can have up to ${MAX_PLACEMENTS} links. Remove one first.` };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newPlacementCode();
    const taken = await prisma.campaignPagePlacement.findUnique({ where: { code }, select: { id: true } });
    if (taken) continue;
    const placement = await prisma.campaignPagePlacement.create({ data: { pageId: page.id, name, source, code } });
    await campaignAudit(prisma, { actor: input.actorUserId, action: "placement_added", pageId: page.id, after: { name, source, code } });
    return { ok: true as const, placement };
  }
  return { ok: false as const, error: "Couldn't make a link right now. Try again." };
}

/** Remove a link from the list. Its counts stay in the reports; the link itself keeps opening the page. */
export async function archivePlacement(input: { owner: CampaignOwner; actorUserId: string; placementId: string }) {
  const placement = await prisma.campaignPagePlacement.findUnique({ where: { id: input.placementId }, include: { page: { select: { ownerKey: true } } } });
  if (!placement || placement.page.ownerKey !== input.owner.key) return { ok: false as const, error: "Link not found." };
  await prisma.campaignPagePlacement.update({ where: { id: placement.id }, data: { archivedAt: new Date() } });
  await campaignAudit(prisma, { actor: input.actorUserId, action: "placement_removed", pageId: placement.pageId, before: { code: placement.code } });
  return { ok: true as const };
}

export type AnalyticsRow = { key: string; label: string; visits: number; clicks: number };

/** Visits, button clicks, by day, by source and by link, for one page over the last `days` days. */
export async function campaignAnalytics(pageId: string, days = 30, now = new Date()) {
  const since = new Date(now.getTime() - (days - 1) * 86_400_000);
  const sinceDay = since.toISOString().slice(0, 10);
  const [byDay, bySource, byPlacement, totals, placements] = await Promise.all([
    prisma.campaignPageEvent.groupBy({ by: ["day", "kind"], where: { pageId, day: { gte: sinceDay } }, _count: { _all: true } }),
    prisma.campaignPageEvent.groupBy({ by: ["channel", "kind"], where: { pageId, day: { gte: sinceDay } }, _count: { _all: true } }),
    prisma.campaignPageEvent.groupBy({ by: ["placementId", "kind"], where: { pageId, day: { gte: sinceDay } }, _count: { _all: true } }),
    prisma.campaignPageEvent.groupBy({ by: ["kind"], where: { pageId }, _count: { _all: true } }),
    prisma.campaignPagePlacement.findMany({ where: { pageId }, select: { id: true, name: true, archivedAt: true } }),
  ]);
  const series: { day: string; visits: number; clicks: number }[] = [];
  for (let i = 0; i < days; i += 1) {
    const day = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    const pick = (kind: string) => byDay.find((row) => row.day === day && row.kind === kind)?._count._all ?? 0;
    series.push({ day, visits: pick("visit"), clicks: pick("cta_click") });
  }
  const fold = <T extends { kind: string; _count: { _all: number } }>(rows: T[], keyOf: (row: T) => string, labelOf: (key: string) => string) => {
    const map = new Map<string, AnalyticsRow>();
    for (const row of rows) {
      const key = keyOf(row);
      const entry = map.get(key) ?? { key, label: labelOf(key), visits: 0, clicks: 0 };
      if (row.kind === "visit") entry.visits += row._count._all;
      else entry.clicks += row._count._all;
      map.set(key, entry);
    }
    return [...map.values()].sort((a, b) => b.visits - a.visits || b.clicks - a.clicks);
  };
  const placementName = (id: string) => {
    if (!id) return "Main page link";
    const found = placements.find((item) => item.id === id);
    return found ? `${found.name}${found.archivedAt ? " (removed)" : ""}` : "Removed link";
  };
  const total = (kind: string) => totals.find((row) => row.kind === kind)?._count._all ?? 0;
  const rangeVisits = series.reduce((sum, row) => sum + row.visits, 0);
  const rangeClicks = series.reduce((sum, row) => sum + row.clicks, 0);
  return {
    days,
    series,
    range: { visits: rangeVisits, clicks: rangeClicks, rate: rangeVisits ? Math.round((rangeClicks / rangeVisits) * 1000) / 10 : 0 },
    allTime: { visits: total("visit"), clicks: total("cta_click") },
    bySource: fold(bySource, (row) => row.channel, sourceLabel),
    byPlacement: fold(byPlacement, (row) => row.placementId ?? "", placementName),
  };
}
