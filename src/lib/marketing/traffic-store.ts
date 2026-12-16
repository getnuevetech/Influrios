/**
 * Database side of marketing traffic: channels, tracked links, visits and the first-touch cookie.
 * Everything stays in the marketing tables; visits are MarketingEvent rows ("visit"), so the
 * existing funnel events and the dashboard read the same table. Does not import store.ts, which
 * imports this file.
 */
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import {
  cleanDomains,
  cleanLinkCode,
  cleanTag,
  DEFAULT_CHANNELS,
  decodeLandingCookie,
  decodeTouch,
  detectTouch,
  LANDING_COOKIE,
  randomLinkCode,
  trafficPage,
  type ChannelDef,
  type EventCount,
  type TrafficPage,
  type Touch,
  TOUCH_COOKIE,
  TRAFFIC_EVENT_TYPES,
} from "@/lib/marketing/traffic";

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

export type ChannelRow = ChannelDef & { sortOrder: number; active: boolean };

/** Saves the preset list the first time it is read, so admin edits start from it. */
export async function listChannels(): Promise<ChannelRow[]> {
  try {
    let rows = await prisma.marketingChannel.findMany({ orderBy: [{ sortOrder: "asc" }, { label: "asc" }] });
    // The preset list is saved once. After an admin has deleted channels, an empty list stays empty.
    const everDeleted = rows.length
      ? true
      : Boolean(await prisma.auditLog.findFirst({ where: { action: "marketing_channel_deleted" }, select: { id: true } }).catch(() => null));
    if (!rows.length && !everDeleted) {
      await prisma.marketingChannel.createMany({
        data: DEFAULT_CHANNELS.map((channel, index) => ({ ...channel, sortOrder: (index + 1) * 10 })),
        skipDuplicates: true,
      });
      rows = await prisma.marketingChannel.findMany({ orderBy: [{ sortOrder: "asc" }, { label: "asc" }] });
    }
    return rows.map((row) => ({ key: row.key, label: row.label, medium: row.medium, domains: row.domains, sortOrder: row.sortOrder, active: row.active }));
  } catch {
    return DEFAULT_CHANNELS.map((channel, index) => ({ ...channel, sortOrder: (index + 1) * 10, active: true }));
  }
}

export type ChannelInput = { key: unknown; label: unknown; medium: unknown; domains: unknown; sortOrder?: unknown; active?: boolean };

export function parseChannel(input: ChannelInput) {
  const key = cleanTag(input.key, 40).replace(/\./g, "-");
  const label = String(input.label ?? "").trim().slice(0, 40);
  if (!key) return { ok: false as const, problem: "A channel needs a key, such as instagram. It becomes utm_source." };
  if (!label) return { ok: false as const, problem: "A channel needs a name." };
  const order = Number(input.sortOrder);
  return {
    ok: true as const,
    value: {
      key,
      label,
      medium: cleanTag(input.medium, 40),
      domains: cleanDomains(input.domains),
      sortOrder: Number.isFinite(order) ? Math.max(0, Math.min(9999, Math.round(order))) : 100,
      active: input.active ?? true,
    },
  };
}

export async function saveChannel(input: ChannelInput, actor: string, mode: "create" | "update") {
  const parsed = parseChannel(input);
  if (!parsed.ok) return parsed;
  const { key, ...rest } = parsed.value;
  if (mode === "create") {
    const taken = await prisma.marketingChannel.findUnique({ where: { key } });
    if (taken) return { ok: false as const, problem: `A channel with the key ${key} already exists.` };
    await prisma.marketingChannel.create({ data: { key, ...rest, updatedBy: actor } });
  } else {
    await prisma.marketingChannel.update({ where: { key }, data: { ...rest, updatedBy: actor } });
  }
  return { ok: true as const, key };
}

/**
 * Deletes a channel nobody posts any more. A channel with live links is kept until they are archived or
 * deleted. Past visits keep their channel key and show it as their name.
 */
export async function deleteChannel(key: string) {
  const live = await prisma.marketingTrackedLink.count({ where: { channelKey: key, archived: false } });
  if (live) return { ok: false as const, problem: `Archive or delete its ${live} live ${live === 1 ? "link" : "links"} first.` };
  const removed = await prisma.marketingChannel.deleteMany({ where: { key } });
  return removed.count ? { ok: true as const } : { ok: false as const, problem: "That channel no longer exists." };
}

// ---------------------------------------------------------------------------
// Tracked links
// ---------------------------------------------------------------------------

export async function createTrackedLink(
  input: { page: unknown; channelKey: unknown; campaign: unknown; code: unknown; label: unknown; landingPageId?: string },
  actor: string,
) {
  const page = trafficPage(String(input.page ?? ""));
  if (!page) return { ok: false as const, problem: "Pick a landing page." };
  const landingPageId = input.landingPageId ?? "";
  const channelKey = cleanTag(input.channelKey, 40);
  const channel = (await listChannels()).find((item) => item.key === channelKey && item.active);
  if (!channel) return { ok: false as const, problem: "Pick a channel." };
  const campaign = cleanTag(input.campaign, 80);
  const typed = String(input.code ?? "").trim();
  const wanted = typed ? cleanLinkCode(typed) : "";
  if (typed && !wanted) return { ok: false as const, problem: "Use 2 to 40 letters, numbers or dashes for the short link." };
  const duplicate = await prisma.marketingTrackedLink.findFirst({
    where: { page: page.key, landingPageId, channelKey, campaign, archived: false },
    select: { code: true },
  });
  if (duplicate) {
    return { ok: false as const, problem: `That page, channel and campaign already has a link (/go/${duplicate.code}). Use a different campaign name to tell them apart.` };
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = wanted || randomLinkCode();
    try {
      const row = await prisma.marketingTrackedLink.create({
        data: { code, page: page.key, landingPageId, channelKey, medium: channel.medium, campaign, label: String(input.label ?? "").trim().slice(0, 80), createdBy: actor },
      });
      return { ok: true as const, id: row.id, code };
    } catch (error) {
      const prismaCode = typeof error === "object" && error && "code" in error ? String(error.code) : "";
      if (prismaCode !== "P2002") throw error;
      if (wanted) return { ok: false as const, problem: `The short link /go/${wanted} is taken. Pick another.` };
    }
  }
  return { ok: false as const, problem: "Could not make a short link. Try again." };
}

export async function listTrackedLinks(options: { archived?: boolean } = {}) {
  return prisma.marketingTrackedLink
    .findMany({ where: { archived: options.archived ?? false }, orderBy: { createdAt: "desc" }, take: 500 })
    .catch(() => []);
}

export async function setTrackedLinkArchived(id: string, archived: boolean) {
  await prisma.marketingTrackedLink.update({ where: { id }, data: { archived } });
}

/** Deletes a link: its short version stops working. Visits it brought stay in the traffic numbers. */
export async function deleteTrackedLink(id: string) {
  const removed = await prisma.marketingTrackedLink.deleteMany({ where: { id } });
  return removed.count > 0;
}

/** Short link target: the tracked page with its UTM tags. Archived and unknown codes return null. */
export async function openShortLink(code: string) {
  const clean = cleanLinkCode(code);
  if (!clean) return null;
  const link = await prisma.marketingTrackedLink.findUnique({ where: { code: clean } }).catch(() => null);
  if (!link || link.archived) return null;
  await prisma.marketingTrackedLink.update({ where: { id: link.id }, data: { clicks: { increment: 1 } } }).catch(() => undefined);
  return link;
}

// ---------------------------------------------------------------------------
// Visits and attribution
// ---------------------------------------------------------------------------

function ownHosts(extra: string[] = []) {
  const hosts = ["influrios.com", ...extra];
  for (const value of [process.env.NEXT_PUBLIC_APP_URL, process.env.APP_URL]) {
    try {
      if (value) hosts.push(new URL(value).hostname);
    } catch {
      // ignore a malformed setting
    }
  }
  return hosts;
}

/** The first channel this browser came from, kept in a cookie for 90 days. Null outside a request. */
export async function currentTouch(): Promise<Touch | null> {
  try {
    const { cookies } = await import("next/headers");
    const touch = decodeTouch((await cookies()).get(TOUCH_COOKIE)?.value);
    // Only the channel: callers spread this into marketing rows, which have no "page" column (the cookie keeps
    // the first page for reference only). Spreading it failed every form posted after a tracked visit.
    return touch ? { source: touch.source, medium: touch.medium, campaign: touch.campaign } : null;
  } catch {
    return null;
  }
}

/** The admin-made landing page this browser last visited for a funnel ("" for the built-in page or outside a request). */
export async function currentLandingPageId(funnel: TrafficPage): Promise<string> {
  try {
    const { cookies } = await import("next/headers");
    return decodeLandingCookie((await cookies()).get(LANDING_COOKIE)?.value)[funnel] ?? "";
  } catch {
    return "";
  }
}

/**
 * Attribution saved on a new draft, intake, brief or concept: the first channel this browser came from,
 * or else the UTM tags in the page's own form, normalized the same way.
 */
export async function attributionFor(input: { source?: string; medium?: string; campaign?: string }): Promise<Touch> {
  const first = await currentTouch();
  if (first) return first;
  if (!cleanTag(input.source)) return { source: "", medium: cleanTag(input.medium, 40), campaign: cleanTag(input.campaign, 80) };
  return detectTouch({ utmSource: input.source, utmMedium: input.medium, utmCampaign: input.campaign }, await listChannels());
}

function dayKey(now: Date) {
  return now.toISOString().slice(0, 10);
}

/**
 * Records one visit to a landing page, once per browser, page and UTC day. The visit counts for the
 * channel that brought it; a plain return visit counts for the browser's first channel.
 * Returns the touch to keep in the first-touch cookie when the browser has none yet.
 */
export async function recordVisit(input: {
  page: TrafficPage;
  /** The admin-made landing page visited; "" or missing for the built-in page. */
  landingPageId?: string;
  guestKeyHash: string;
  utmSource?: unknown;
  utmMedium?: unknown;
  utmCampaign?: unknown;
  referrer?: unknown;
  requestHost?: string;
  firstTouch: Touch | null;
  now?: Date;
}): Promise<{ touch: Touch; setCookie: boolean }> {
  const now = input.now ?? new Date();
  const detected = detectTouch(
    {
      utmSource: input.utmSource,
      utmMedium: input.utmMedium,
      utmCampaign: input.utmCampaign,
      referrer: input.referrer,
      ownHosts: ownHosts(input.requestHost ? [input.requestHost.split(":")[0]] : []),
    },
    await listChannels(),
  );
  const touch = detected.source ? detected : input.firstTouch ?? detected;
  const visitor = createHash("sha256").update(`${input.guestKeyHash}|${input.page}|${input.landingPageId ? `${input.landingPageId}|` : ""}${dayKey(now)}`).digest("hex").slice(0, 32);
  await prisma.marketingEvent
    .create({
      data: {
        funnel: input.page,
        eventType: "visit",
        landingPageId: input.landingPageId ?? "",
        dedupeKey: input.guestKeyHash ? `visit:${visitor}` : null,
        source: touch.source.slice(0, 80),
        campaign: touch.campaign.slice(0, 80),
        medium: touch.medium.slice(0, 80),
        createdAt: now,
      },
    })
    .catch(() => undefined);
  return { touch: detected, setCookie: !input.firstTouch && Boolean(detected.source) };
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

/** `landingPageId`: only one admin-made page ("" for the built-in pages alone); left out, every page of the funnel. */
export async function trafficCounts(range: { start: Date; endExclusive: Date }, page?: TrafficPage, landingPageId?: string): Promise<EventCount[]> {
  const grouped = await prisma.marketingEvent
    .groupBy({
      by: ["funnel", "eventType", "source", "campaign"],
      where: {
        createdAt: { gte: range.start, lt: range.endExclusive },
        eventType: { in: TRAFFIC_EVENT_TYPES },
        ...(page ? { funnel: page } : {}),
        ...(landingPageId === undefined ? {} : { landingPageId }),
      },
      _count: { _all: true },
    })
    .catch(() => []);
  return grouped.map((row) => ({ funnel: row.funnel, eventType: row.eventType, source: row.source, campaign: row.campaign, count: row._count._all }));
}
