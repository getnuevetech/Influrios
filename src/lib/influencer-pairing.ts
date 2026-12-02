/**
 * Influencer pairing catalog: suggested influencer-to-influencer collaborations.
 *
 * Pairs come from the matching score (claimed, open-to-collab profiles only). The
 * explanation uses the assigned AI provider for "collaboration_match_explanation"
 * when one is set, and the rules text otherwise. Both influencers get a bell notice
 * and an email; when both say "interested" each is pointed to the proposal page.
 */
import { prisma } from "@/lib/db";
import type { CreatorMatch } from "@/lib/matching";

export const PAIRING_SETTINGS_KEY = "pairing.settings";

export type PairingSettings = {
  /** The daily sweep looks for new pairs. "Find pairs now" works either way. */
  enabled: boolean;
  /** New pairs are sent to both influencers at once. Off: an admin sends each one. */
  autoNotify: boolean;
  /** Lowest match score kept (70–98). */
  minScore: number;
  /** Most open suggestions one influencer can hold at a time. */
  maxPerInfluencer: number;
  lastRunAt: string | null;
};

export const DEFAULT_PAIRING_SETTINGS: PairingSettings = {
  enabled: true,
  autoNotify: false,
  minScore: 80,
  maxPerInfluencer: 3,
  lastRunAt: null,
};

export type PairingStatus = "suggested" | "notified" | "connected" | "declined" | "dismissed";
export type PairingResponse = "interested" | "not_now";

/** Statuses that count toward an influencer's open-suggestion cap. */
const OPEN_STATUSES: PairingStatus[] = ["suggested", "notified"];

/** Limit provider calls per run; the rest use the rules explanation. */
const AI_EXPLANATIONS_PER_RUN = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizePairingSettings(raw: unknown): PairingSettings {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    enabled: typeof row.enabled === "boolean" ? row.enabled : DEFAULT_PAIRING_SETTINGS.enabled,
    autoNotify: typeof row.autoNotify === "boolean" ? row.autoNotify : DEFAULT_PAIRING_SETTINGS.autoNotify,
    minScore: clampInt(row.minScore, 70, 98, DEFAULT_PAIRING_SETTINGS.minScore),
    maxPerInfluencer: clampInt(row.maxPerInfluencer, 1, 10, DEFAULT_PAIRING_SETTINGS.maxPerInfluencer),
    lastRunAt: typeof row.lastRunAt === "string" ? row.lastRunAt : null,
  };
}

export async function getPairingSettings(): Promise<PairingSettings> {
  const row = await prisma.platformSetting.findUnique({ where: { key: PAIRING_SETTINGS_KEY } }).catch(() => null);
  return normalizePairingSettings(row?.value);
}

export async function savePairingSettings(next: Partial<PairingSettings>): Promise<PairingSettings> {
  const merged = normalizePairingSettings({ ...(await getPairingSettings()), ...next });
  await prisma.platformSetting.upsert({
    where: { key: PAIRING_SETTINGS_KEY },
    create: { key: PAIRING_SETTINGS_KEY, value: merged },
    update: { value: merged },
  });
  return merged;
}

/** Stored order: the two slugs sorted, so one pair has one row. */
export function pairSlugs(x: string, y: string): [string, string] {
  return x < y ? [x, y] : [y, x];
}

/**
 * Pick pairs best-first. Each influencer keeps at most `maxPerInfluencer` open suggestions,
 * counting the ones already open. Known pairs (any status) are never re-suggested.
 */
export function selectPairs<T extends { score: number; a: { slug: string }; b: { slug: string } }>(
  matches: readonly T[],
  input: { minScore: number; maxPerInfluencer: number; openCounts: Map<string, number>; known: Set<string> },
): T[] {
  const counts = new Map(input.openCounts);
  const picked: T[] = [];
  const sorted = [...matches].sort((x, y) => y.score - x.score);
  for (const match of sorted) {
    if (match.score < input.minScore) continue;
    const [a, b] = pairSlugs(match.a.slug, match.b.slug);
    if (input.known.has(`${a}:${b}`)) continue;
    if ((counts.get(a) ?? 0) >= input.maxPerInfluencer || (counts.get(b) ?? 0) >= input.maxPerInfluencer) continue;
    counts.set(a, (counts.get(a) ?? 0) + 1);
    counts.set(b, (counts.get(b) ?? 0) + 1);
    picked.push(match);
  }
  return picked;
}

/** Status after one side answers. Either "not now" closes the pair; both "interested" connects it. */
export function statusAfterResponse(aResponse: string | null, bResponse: string | null): PairingStatus {
  if (aResponse === "not_now" || bResponse === "not_now") return "declined";
  if (aResponse === "interested" && bResponse === "interested") return "connected";
  return "notified";
}

export function proposeHref(aSlug: string, bSlug: string, fromSlug: string) {
  return `/collaboration/propose?a=${encodeURIComponent(fromSlug)}&b=${encodeURIComponent(fromSlug === aSlug ? bSlug : aSlug)}&from=${encodeURIComponent(fromSlug)}`;
}

function breakdownFactors(match: CreatorMatch) {
  return [
    { label: "Audience alignment", value: match.breakdown.audienceAlignment },
    { label: "Content compatibility", value: match.breakdown.contentCompatibility },
    { label: "Goal synergy", value: match.breakdown.goalSynergy },
    { label: "Engagement potential", value: match.breakdown.engagementPotential },
    ...match.reasons.slice(0, 4).map((reason) => ({ label: reason, value: match.score })),
  ];
}

/** Claimed, open-to-collab directory profiles with the account that owns each. */
async function claimedCreators() {
  const { listDirectoryCreators } = await import("@/lib/directory");
  const directory = await listDirectoryCreators();
  const rows = await prisma.creator.findMany({
    where: { slug: { in: directory.map((c) => c.slug) }, userId: { not: null } },
    select: { slug: true, userId: true },
  });
  const owners = new Map(rows.map((row) => [row.slug, row.userId as string]));
  return { creators: directory.filter((c) => owners.has(c.slug) && c.openToCollab), owners };
}

export type GenerateResult = { considered: number; created: number; notified: number; aiExplained: number };

/** Find new pairs and add them to the catalog. */
export async function generatePairings(options?: { notify?: boolean }): Promise<GenerateResult> {
  const settings = await getPairingSettings();
  const { allCreatorMatches } = await import("@/lib/matching");
  const { creators } = await claimedCreators();
  const matches = allCreatorMatches(creators);

  const existing = await prisma.influencerPairing.findMany({ select: { aSlug: true, bSlug: true, status: true } });
  const known = new Set(existing.map((row) => `${row.aSlug}:${row.bSlug}`));
  const openCounts = new Map<string, number>();
  for (const row of existing) {
    if (!OPEN_STATUSES.includes(row.status as PairingStatus)) continue;
    openCounts.set(row.aSlug, (openCounts.get(row.aSlug) ?? 0) + 1);
    openCounts.set(row.bSlug, (openCounts.get(row.bSlug) ?? 0) + 1);
  }
  const picked = selectPairs(matches, {
    minScore: settings.minScore,
    maxPerInfluencer: settings.maxPerInfluencer,
    openCounts,
    known,
  });

  const { explainCollaborationMatch } = await import("@/lib/ai-runtime");
  let created = 0;
  let notified = 0;
  let aiExplained = 0;
  for (const [index, match] of picked.entries()) {
    const [aSlug, bSlug] = pairSlugs(match.a.slug, match.b.slug);
    let explanation = match.why;
    let explanationSource = "rules";
    if (index < AI_EXPLANATIONS_PER_RUN) {
      const ai = await explainCollaborationMatch(breakdownFactors(match)).catch(() => null);
      if (ai?.source === "provider") {
        explanation = ai.explanation.slice(0, 600);
        explanationSource = "provider";
        aiExplained += 1;
      }
    }
    const row = await prisma.influencerPairing
      .create({
        data: {
          aSlug,
          bSlug,
          score: match.score,
          breakdownJson: match.breakdown,
          reasonsJson: match.reasons.slice(0, 6),
          explanation,
          explanationSource,
        },
      })
      .catch(() => null);
    if (!row) continue;
    created += 1;
    if (options?.notify ?? settings.autoNotify) {
      if ((await notifyPairing(row.id)).ok) notified += 1;
    }
  }
  await savePairingSettings({ lastRunAt: new Date().toISOString() });
  return { considered: matches.length, created, notified, aiExplained };
}

/** Daily sweep: runs once a day while pairing is on. */
export async function runPairingSweep(now = new Date()) {
  const settings = await getPairingSettings();
  if (!settings.enabled) return { ran: false as const, reason: "off" };
  if (settings.lastRunAt && now.getTime() - new Date(settings.lastRunAt).getTime() < DAY_MS) {
    return { ran: false as const, reason: "ran_today" };
  }
  return { ran: true as const, ...(await generatePairings()) };
}

function appOrigin() {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "https://influrios.com").replace(/\/$/, "");
}

async function pairingPeople(aSlug: string, bSlug: string) {
  const rows = await prisma.creator.findMany({
    where: { slug: { in: [aSlug, bSlug] } },
    select: { slug: true, displayName: true, userId: true, user: { select: { email: true, suspendedAt: true } } },
  });
  return { a: rows.find((r) => r.slug === aSlug) ?? null, b: rows.find((r) => r.slug === bSlug) ?? null };
}

async function queueEmail(to: string, subject: string, text: string, notificationKind: string) {
  if (!to) return;
  await prisma.job.create({
    data: { kind: "collab_notification", status: "queued", payload: { to, subject, text, notificationKind } },
  });
}

/** Tell both influencers about a suggested pair. */
export async function notifyPairing(id: string): Promise<{ ok: boolean; error?: string }> {
  const row = await prisma.influencerPairing.findUnique({ where: { id } });
  if (!row) return { ok: false, error: "That pair no longer exists." };
  if (row.status !== "suggested") return { ok: false, error: "This pair was already sent or closed." };
  const { a, b } = await pairingPeople(row.aSlug, row.bSlug);
  if (!a?.userId || !b?.userId) return { ok: false, error: "Both profiles must be claimed by an account." };
  if (a.user?.suspendedAt || b.user?.suspendedAt) return { ok: false, error: "One of these accounts is suspended." };

  const { syncAccountNotices } = await import("@/lib/account-notices");
  const link = `${appOrigin()}/collaboration/pairings`;
  for (const [me, other] of [
    [a, b],
    [b, a],
  ] as const) {
    await syncAccountNotices(me.userId as string, [
      {
        kind: "pairing_suggested",
        sourceId: row.id,
        title: `Suggested collaboration with ${other.displayName}`,
        detail: row.explanation.slice(0, 240),
        href: "/collaboration/pairings",
      },
    ]);
    await queueEmail(
      me.user?.email ?? "",
      `You and ${other.displayName} could collaborate`,
      [
        `Hi ${me.displayName},`,
        "",
        `Influrios thinks you and ${other.displayName} would make a good collaboration (match score ${row.score}).`,
        "",
        row.explanation,
        "",
        `Let us know if you're interested: ${link}`,
        "If you both say yes, we'll connect you so one of you can send a proposal.",
      ].join("\n"),
      "pairing_suggested",
    );
  }
  await prisma.influencerPairing.update({ where: { id }, data: { status: "notified", notifiedAt: new Date() } });
  return { ok: true };
}

export async function dismissPairing(id: string) {
  await prisma.influencerPairing.updateMany({
    where: { id, status: { in: ["suggested", "notified"] } },
    data: { status: "dismissed" },
  });
}

/** The influencer's answer. Both "interested" connects the pair and points each to the proposal page. */
export async function respondToPairing(
  userId: string,
  id: string,
  response: PairingResponse,
): Promise<{ ok: boolean; status?: PairingStatus; error?: string }> {
  const creator = await prisma.creator.findUnique({ where: { userId }, select: { slug: true } });
  if (!creator) return { ok: false, error: "Only influencers can answer a suggested collaboration." };
  const row = await prisma.influencerPairing.findUnique({ where: { id } });
  if (!row || (row.aSlug !== creator.slug && row.bSlug !== creator.slug)) {
    return { ok: false, error: "That suggestion isn't yours." };
  }
  if (row.status !== "notified") return { ok: false, error: "This suggestion is already closed." };
  const side = row.aSlug === creator.slug ? "a" : "b";
  const aResponse = side === "a" ? response : row.aResponse;
  const bResponse = side === "b" ? response : row.bResponse;
  const status = statusAfterResponse(aResponse, bResponse);
  await prisma.influencerPairing.update({
    where: { id },
    data: { aResponse, bResponse, status, ...(status === "connected" ? { connectedAt: new Date() } : {}) },
  });

  if (status === "connected") {
    const { a, b } = await pairingPeople(row.aSlug, row.bSlug);
    const { syncAccountNotices } = await import("@/lib/account-notices");
    for (const [me, other] of [
      [a, b],
      [b, a],
    ] as const) {
      if (!me?.userId || !other) continue;
      const href = proposeHref(row.aSlug, row.bSlug, me.slug);
      await syncAccountNotices(me.userId, [
        {
          kind: "pairing_connected",
          sourceId: row.id,
          title: `You and ${other.displayName} are both interested`,
          detail: "Either of you can now send a collaboration proposal.",
          href,
        },
      ]);
      await queueEmail(
        me.user?.email ?? "",
        `${other.displayName} is interested too`,
        [
          `Hi ${me.displayName},`,
          "",
          `You and ${other.displayName} both said you're interested in collaborating.`,
          `Send a proposal when you're ready: ${appOrigin()}${href}`,
        ].join("\n"),
        "pairing_connected",
      );
    }
  }
  return { ok: true, status };
}

export type MemberPairing = {
  id: string;
  status: PairingStatus;
  score: number;
  explanation: string;
  reasons: string[];
  myResponse: string | null;
  other: { slug: string; displayName: string; title: string; image: string; city: string };
  proposeHref: string;
};

/** Suggestions shown to one influencer (sent ones only, never admin drafts). */
export async function listPairingsForUser(userId: string): Promise<{ slug: string | null; pairings: MemberPairing[] }> {
  const creator = await prisma.creator.findUnique({ where: { userId }, select: { slug: true } });
  if (!creator) return { slug: null, pairings: [] };
  const rows = await prisma.influencerPairing.findMany({
    where: {
      OR: [{ aSlug: creator.slug }, { bSlug: creator.slug }],
      status: { in: ["notified", "connected", "declined"] },
    },
    orderBy: [{ status: "desc" }, { score: "desc" }],
    take: 30,
  });
  const { getDirectoryCreator } = await import("@/lib/directory");
  const { publicStoredImage } = await import("@/lib/seed-data");
  const out: MemberPairing[] = [];
  for (const row of rows) {
    const mine = row.aSlug === creator.slug ? "a" : "b";
    const otherSlug = mine === "a" ? row.bSlug : row.aSlug;
    const other = await getDirectoryCreator(otherSlug);
    if (!other) continue;
    const myResponse = mine === "a" ? row.aResponse : row.bResponse;
    out.push({
      id: row.id,
      status: row.status as PairingStatus,
      score: row.score,
      explanation: row.explanation,
      reasons: Array.isArray(row.reasonsJson) ? (row.reasonsJson as unknown[]).filter((r): r is string => typeof r === "string") : [],
      myResponse,
      other: {
        slug: other.slug,
        displayName: other.displayName,
        title: other.title,
        image: publicStoredImage(other.image),
        city: [other.locationCity, other.locationCountry].filter(Boolean).join(", "),
      },
      proposeHref: proposeHref(row.aSlug, row.bSlug, creator.slug),
    });
  }
  const order: Record<string, number> = { connected: 0, notified: 1, declined: 2 };
  out.sort((x, y) => (order[x.status] ?? 9) - (order[y.status] ?? 9) || y.score - x.score);
  return { slug: creator.slug, pairings: out };
}

export type AdminPairingRow = {
  id: string;
  aSlug: string;
  bSlug: string;
  aName: string;
  bName: string;
  score: number;
  status: PairingStatus;
  explanation: string;
  explanationSource: string;
  aResponse: string | null;
  bResponse: string | null;
  createdAt: Date;
  notifiedAt: Date | null;
};

export async function listPairingsForAdmin(filter?: { status?: string }): Promise<{
  rows: AdminPairingRow[];
  counts: Record<string, number>;
}> {
  const where = filter?.status && filter.status !== "all" ? { status: filter.status } : {};
  const [rows, grouped] = await Promise.all([
    prisma.influencerPairing.findMany({ where, orderBy: [{ createdAt: "desc" }, { score: "desc" }], take: 200 }),
    prisma.influencerPairing.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const slugs = [...new Set(rows.flatMap((r) => [r.aSlug, r.bSlug]))];
  const names = new Map(
    (await prisma.creator.findMany({ where: { slug: { in: slugs } }, select: { slug: true, displayName: true } })).map((c) => [
      c.slug,
      c.displayName,
    ]),
  );
  const counts: Record<string, number> = {};
  for (const g of grouped) counts[g.status] = g._count._all;
  return {
    counts,
    rows: rows.map((r) => ({
      id: r.id,
      aSlug: r.aSlug,
      bSlug: r.bSlug,
      aName: names.get(r.aSlug) ?? r.aSlug,
      bName: names.get(r.bSlug) ?? r.bSlug,
      score: r.score,
      status: r.status as PairingStatus,
      explanation: r.explanation,
      explanationSource: r.explanationSource,
      aResponse: r.aResponse,
      bResponse: r.bResponse,
      createdAt: r.createdAt,
      notifiedAt: r.notifiedAt,
    })),
  };
}

/** Pairs where both influencers said yes, newest first, for the homepage match cards. */
export async function connectedPairingsForHomepage(limit = 6) {
  return prisma.influencerPairing.findMany({
    where: { status: "connected" },
    orderBy: [{ connectedAt: "desc" }, { score: "desc" }],
    select: { id: true, aSlug: true, bSlug: true },
    take: limit,
  });
}
