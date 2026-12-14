/**
 * Influencer pairing catalog: suggested collaborations between 2 or 3 influencers whose categories and
 * field of play fit together (claimed, open-to-collab profiles only).
 *
 * Each group gets an opportunity report (benefits, combined reach, content ideas, business and earning
 * opportunities). The assigned AI provider for "collaboration_opportunity_report" writes it when set;
 * the rules report is used otherwise, and its numbers always come from the profiles. Every member gets
 * a bell notice and an email; when all say "interested" each is pointed to the proposal page. An
 * unanswered suggestion closes after 14 days.
 */
import { prisma } from "@/lib/db";

export const PAIRING_SETTINGS_KEY = "pairing.settings";

export type PairingSettings = {
  /** The daily sweep looks for new pairs. "Find pairs now" works either way. */
  enabled: boolean;
  /** New pairs are sent to both influencers at once. Off: an admin sends each one. */
  autoNotify: boolean;
  /** Lowest match score kept (40–95). Scores use the whole 0–100 range. */
  minScore: number;
  /** Most open suggestions one influencer can hold at a time. */
  maxPerInfluencer: number;
  /** Suggest groups of three as well as pairs. */
  allowTrios: boolean;
  lastRunAt: string | null;
};

export const DEFAULT_PAIRING_SETTINGS: PairingSettings = {
  enabled: true,
  autoNotify: false,
  minScore: 60,
  maxPerInfluencer: 3,
  allowTrios: true,
  lastRunAt: null,
};

export type PairingStatus = "suggested" | "notified" | "connected" | "declined" | "dismissed" | "expired";
export type PairingResponse = "interested" | "not_now";

/** Statuses that count toward an influencer's open-suggestion cap. */
const OPEN_STATUSES: PairingStatus[] = ["suggested", "notified"];

/** Limit provider calls per run; the rest use the rules explanation. */
const AI_EXPLANATIONS_PER_RUN = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days an influencer has to answer before a suggestion closes and frees their slot. */
export const PAIRING_ANSWER_DAYS = 14;

/** The members of a row, in order. */
export function pairingSlugs(row: { aSlug: string; bSlug: string; cSlug?: string | null }) {
  return [row.aSlug, row.bSlug, ...(row.cSlug ? [row.cSlug] : [])];
}

function responsesOf(row: { aResponse: string | null; bResponse: string | null; cSlug?: string | null; cResponse?: string | null }) {
  return [row.aResponse, row.bResponse, ...(row.cSlug ? [row.cResponse ?? null] : [])];
}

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
    minScore: clampInt(row.minScore, 40, 95, DEFAULT_PAIRING_SETTINGS.minScore),
    maxPerInfluencer: clampInt(row.maxPerInfluencer, 1, 10, DEFAULT_PAIRING_SETTINGS.maxPerInfluencer),
    allowTrios: typeof row.allowTrios === "boolean" ? row.allowTrios : DEFAULT_PAIRING_SETTINGS.allowTrios,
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

export function proposeHref(aSlug: string, bSlug: string, fromSlug: string, cSlug?: string | null) {
  const others = [aSlug, bSlug, ...(cSlug ? [cSlug] : [])].filter((slug) => slug !== fromSlug);
  const third = others[1] ? `&c=${encodeURIComponent(others[1])}` : "";
  return `/collaboration/propose?a=${encodeURIComponent(fromSlug)}&b=${encodeURIComponent(others[0] ?? "")}${third}&from=${encodeURIComponent(fromSlug)}`;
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

/** Find new groups (pairs and, when allowed, groups of three) and add them to the catalog. */
export async function generatePairings(options?: { notify?: boolean }): Promise<GenerateResult> {
  const settings = await getPairingSettings();
  const { buildGroups, groupKey, opportunityReport, selectGroups } = await import("@/lib/pairing-groups");
  const { creators } = await claimedCreators();
  const candidates = buildGroups(creators, { minScore: settings.minScore, allowTrios: settings.allowTrios });
  const existing = await prisma.influencerPairing.findMany({ select: { groupKey: true, aSlug: true, bSlug: true, cSlug: true, status: true } });
  const known = new Set(existing.map((row) => row.groupKey));
  const openCounts = new Map<string, number>();
  for (const row of existing) {
    if (!OPEN_STATUSES.includes(row.status as PairingStatus)) continue;
    for (const slug of pairingSlugs(row)) openCounts.set(slug, (openCounts.get(slug) ?? 0) + 1);
  }
  // Suggested collabs row on each influencer's plan: 0 keeps them out, otherwise it caps their open suggestions.
  const { creatorEntitlementsForSlug } = await import("@/lib/entitlements-db");
  const planMax = new Map<string, number>();
  for (const creator of creators) {
    const limits = await creatorEntitlementsForSlug(creator.slug).catch(() => null);
    if (limits) planMax.set(creator.slug, limits.pairingsMax);
  }
  const picked = selectGroups(candidates, { maxPerInfluencer: settings.maxPerInfluencer, openCounts, known, planMax });
  const { writeOpportunityReport } = await import("@/lib/ai-runtime");
  let created = 0;
  let notified = 0;
  let aiExplained = 0;
  for (const [index, group] of picked.entries()) {
    const slugs = group.members.map((member) => member.slug).sort();
    const rules = opportunityReport(group.members);
    const report = index < AI_EXPLANATIONS_PER_RUN ? await writeOpportunityReport(group.members, rules).catch(() => rules) : rules;
    if (report.source === "provider") aiExplained += 1;
    const row = await prisma.influencerPairing
      .create({
        data: {
          aSlug: slugs[0]!,
          bSlug: slugs[1]!,
          cSlug: slugs[2] ?? null,
          groupKey: groupKey(slugs),
          score: group.score,
          breakdownJson: { pairScores: group.pairScores },
          reasonsJson: group.reasons.slice(0, 6),
          explanation: report.summary.slice(0, 600),
          explanationSource: report.source,
          reportJson: report as never,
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
  return { considered: candidates.length, created, notified, aiExplained };
}

/** Suggestions nobody finished answering within the answer window close, freeing the members' slots. */
export async function expireUnansweredPairings(now = new Date()) {
  const closed = await prisma.influencerPairing.updateMany({
    where: { status: "notified", expiresAt: { lt: now } },
    data: { status: "expired" },
  });
  return closed.count;
}

/** Daily sweep: runs once a day while pairing is on. */
export async function runPairingSweep(now = new Date()) {
  const settings = await getPairingSettings();
  await expireUnansweredPairings(now).catch(() => 0);
  if (!settings.enabled) return { ran: false as const, reason: "off" };
  if (settings.lastRunAt && now.getTime() - new Date(settings.lastRunAt).getTime() < DAY_MS) {
    return { ran: false as const, reason: "ran_today" };
  }
  return { ran: true as const, ...(await generatePairings()) };
}

function appOrigin() {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "https://influrios.com").replace(/\/$/, "");
}

async function pairingPeople(slugs: string[]) {
  const rows = await prisma.creator.findMany({
    where: { slug: { in: slugs } },
    select: { slug: true, displayName: true, userId: true, user: { select: { email: true, suspendedAt: true } } },
  });
  return slugs.map((slug) => rows.find((row) => row.slug === slug) ?? null);
}

function names(list: { displayName: string }[]) {
  const all = list.map((row) => row.displayName);
  return all.length <= 1 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}

async function queueEmail(to: string, subject: string, text: string, notificationKind: string) {
  if (!to) return;
  await prisma.job.create({
    data: { kind: "collab_notification", status: "queued", payload: { to, subject, text, notificationKind } },
  });
}

/** Tell every member about a suggested group, with its opportunity report. */
export async function notifyPairing(id: string): Promise<{ ok: boolean; error?: string }> {
  const row = await prisma.influencerPairing.findUnique({ where: { id } });
  if (!row) return { ok: false, error: "That suggestion no longer exists." };
  if (row.status !== "suggested") return { ok: false, error: "This suggestion was already sent or closed." };
  const people = await pairingPeople(pairingSlugs(row));
  if (people.some((person) => !person?.userId)) return { ok: false, error: "Every profile must be claimed by an account." };
  if (people.some((person) => person?.user?.suspendedAt)) return { ok: false, error: "One of these accounts is suspended." };
  const members = people as NonNullable<(typeof people)[number]>[];
  const { syncAccountNotices } = await import("@/lib/account-notices");
  const link = `${appOrigin()}/collaboration/pairings`;
  const report = readReport(row.reportJson);
  for (const me of members) {
    const others = members.filter((other) => other.slug !== me.slug);
    await syncAccountNotices(me.userId as string, [
      {
        kind: "pairing_suggested",
        sourceId: row.id,
        title: `Suggested collaboration with ${names(others)}`,
        detail: row.explanation.slice(0, 240),
        href: "/collaboration/pairings",
      },
    ]);
    const benefits = report?.memberBenefits?.[me.slug] ?? [];
    await queueEmail(
      me.user?.email ?? "",
      `You and ${names(others)} could collaborate`,
      [
        `Hi ${me.displayName},`,
        "",
        `Influrios thinks you and ${names(others)} would make a strong collaboration (match score ${row.score}).`,
        "",
        row.explanation,
        ...(benefits.length ? ["", "What's in it for you:", ...benefits.map((line) => `- ${line}`)] : []),
        ...(report?.earningRange && report.earningRange.high > 0
          ? ["", `Estimated value of one joint brand deal: ${report.earningRange.low.toLocaleString("en-US")}–${report.earningRange.high.toLocaleString("en-US")} ${report.earningRange.currency}.`]
          : []),
        "",
        `See the full opportunity report and answer: ${link}`,
        `If everyone says yes, we'll connect you so you can set up the collaboration. This suggestion is open for ${PAIRING_ANSWER_DAYS} days.`,
      ].join("\n"),
      "pairing_suggested",
    );
  }
  const now = new Date();
  await prisma.influencerPairing.update({
    where: { id },
    data: { status: "notified", notifiedAt: now, expiresAt: new Date(now.getTime() + PAIRING_ANSWER_DAYS * DAY_MS) },
  });
  return { ok: true };
}

export async function dismissPairing(id: string) {
  await prisma.influencerPairing.updateMany({
    where: { id, status: { in: ["suggested", "notified"] } },
    data: { status: "dismissed" },
  });
}

/** A member's answer. Everyone "interested" connects the group and points each to the proposal page. */
export async function respondToPairing(
  userId: string,
  id: string,
  response: PairingResponse,
): Promise<{ ok: boolean; status?: PairingStatus; error?: string }> {
  const creator = await prisma.creator.findUnique({ where: { userId }, select: { slug: true } });
  if (!creator) return { ok: false, error: "Only influencers can answer a suggested collaboration." };
  const row = await prisma.influencerPairing.findUnique({ where: { id } });
  if (!row || !pairingSlugs(row).includes(creator.slug)) return { ok: false, error: "That suggestion isn't yours." };
  if (row.status !== "notified") return { ok: false, error: "This suggestion is already closed." };
  if (row.expiresAt && row.expiresAt < new Date()) {
    await prisma.influencerPairing.update({ where: { id }, data: { status: "expired" } });
    return { ok: false, error: "This suggestion has closed." };
  }
  const answers = {
    aResponse: row.aSlug === creator.slug ? response : row.aResponse,
    bResponse: row.bSlug === creator.slug ? response : row.bResponse,
    cResponse: row.cSlug && row.cSlug === creator.slug ? response : row.cResponse,
  };
  const { groupStatusAfterResponses } = await import("@/lib/pairing-groups");
  const status = groupStatusAfterResponses(responsesOf({ ...answers, cSlug: row.cSlug }));
  await prisma.influencerPairing.update({
    where: { id },
    data: { ...answers, status, ...(status === "connected" ? { connectedAt: new Date() } : {}) },
  });

  if (status === "connected") {
    const members = (await pairingPeople(pairingSlugs(row))).filter((person): person is NonNullable<typeof person> => Boolean(person));
    const { syncAccountNotices } = await import("@/lib/account-notices");
    for (const me of members) {
      if (!me.userId) continue;
      const others = members.filter((other) => other.slug !== me.slug);
      const href = `/collaboration/peer/new?pairing=${row.id}`;
      await syncAccountNotices(me.userId, [
        {
          kind: "pairing_connected",
          sourceId: row.id,
          title: `${names(others)} ${others.length > 1 ? "are" : "is"} interested too`,
          detail: "Everyone said yes. Any of you can now set up the collaboration.",
          href,
        },
      ]);
      await queueEmail(
        me.user?.email ?? "",
        `${names(others)} ${others.length > 1 ? "are" : "is"} interested too`,
        [`Hi ${me.displayName},`, "", `Everyone in your suggested collaboration said yes.`, `Set it up when you're ready: ${appOrigin()}${href}`].join("\n"),
        "pairing_connected",
      );
    }
  }
  return { ok: true, status };
}

export type PairingReport = import("@/lib/pairing-groups").OpportunityReport;

function readReport(value: unknown): PairingReport | null {
  return value && typeof value === "object" && typeof (value as { summary?: unknown }).summary === "string" ? (value as PairingReport) : null;
}

export type MemberPairing = {
  id: string;
  status: PairingStatus;
  score: number;
  explanation: string;
  reasons: string[];
  myResponse: string | null;
  /** The other members of the group (one for a pair, two for a group of three). */
  others: { slug: string; displayName: string; title: string; image: string; city: string; answered: boolean }[];
  report: PairingReport | null;
  expiresAt: Date | null;
  proposeHref: string;
};

/** Suggestions shown to one influencer (sent ones only, never admin drafts). */
export async function listPairingsForUser(userId: string): Promise<{ slug: string | null; pairings: MemberPairing[] }> {
  const creator = await prisma.creator.findUnique({ where: { userId }, select: { slug: true } });
  if (!creator) return { slug: null, pairings: [] };
  const rows = await prisma.influencerPairing.findMany({
    where: {
      OR: [{ aSlug: creator.slug }, { bSlug: creator.slug }, { cSlug: creator.slug }],
      status: { in: ["notified", "connected", "declined", "expired"] },
    },
    orderBy: [{ status: "desc" }, { score: "desc" }],
    take: 30,
  });
  const { getDirectoryCreator } = await import("@/lib/directory");
  const { publicStoredImage } = await import("@/lib/seed-data");
  const out: MemberPairing[] = [];
  for (const row of rows) {
    const slugs = pairingSlugs(row);
    const responses = responsesOf(row);
    const others: MemberPairing["others"] = [];
    for (const [index, slug] of slugs.entries()) {
      if (slug === creator.slug) continue;
      const other = await getDirectoryCreator(slug);
      if (!other) continue;
      others.push({
        slug: other.slug,
        displayName: other.displayName,
        title: other.title,
        image: publicStoredImage(other.image),
        city: [other.locationCity, other.locationCountry].filter(Boolean).join(", "),
        answered: Boolean(responses[index]),
      });
    }
    if (!others.length) continue;
    out.push({
      id: row.id,
      status: row.status as PairingStatus,
      score: row.score,
      explanation: row.explanation,
      reasons: Array.isArray(row.reasonsJson) ? (row.reasonsJson as unknown[]).filter((r): r is string => typeof r === "string") : [],
      myResponse: responses[slugs.indexOf(creator.slug)] ?? null,
      others,
      report: readReport(row.reportJson),
      expiresAt: row.expiresAt,
      proposeHref: proposeHref(row.aSlug, row.bSlug, creator.slug, row.cSlug),
    });
  }
  const order: Record<string, number> = { connected: 0, notified: 1, declined: 2, expired: 3 };
  out.sort((x, y) => (order[x.status] ?? 9) - (order[y.status] ?? 9) || y.score - x.score);
  return { slug: creator.slug, pairings: out };
}

export type AdminPairingRow = {
  id: string;
  members: { slug: string; name: string; response: string | null }[];
  score: number;
  status: PairingStatus;
  explanation: string;
  explanationSource: string;
  report: PairingReport | null;
  createdAt: Date;
  notifiedAt: Date | null;
  expiresAt: Date | null;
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
  const slugs = [...new Set(rows.flatMap((r) => pairingSlugs(r)))];
  const nameOf = new Map(
    (await prisma.creator.findMany({ where: { slug: { in: slugs } }, select: { slug: true, displayName: true } })).map((c) => [c.slug, c.displayName]),
  );
  const counts: Record<string, number> = {};
  for (const g of grouped) counts[g.status] = g._count._all;
  return {
    counts,
    rows: rows.map((r) => {
      const responses = responsesOf(r);
      return {
        id: r.id,
        members: pairingSlugs(r).map((slug, index) => ({ slug, name: nameOf.get(slug) ?? slug, response: responses[index] ?? null })),
        score: r.score,
        status: r.status as PairingStatus,
        explanation: r.explanation,
        explanationSource: r.explanationSource,
        report: readReport(r.reportJson),
        createdAt: r.createdAt,
        notifiedAt: r.notifiedAt,
        expiresAt: r.expiresAt,
      };
    }),
  };
}

/** Pairs where both influencers said yes, newest first, for the homepage match cards. */
export async function connectedPairingsForHomepage(limit = 6) {
  return prisma.influencerPairing.findMany({
    where: { status: "connected" },
    orderBy: [{ connectedAt: "desc" }, { score: "desc" }],
    select: { id: true, aSlug: true, bSlug: true, cSlug: true },
    take: limit,
  });
}
