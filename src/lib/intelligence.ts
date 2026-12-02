/**
 * Audience snapshots read claimed creator demographics.
 * Niche rows compare open requests with directory creator counts.
 * A relationship row is a managed introduction.
 * Ops notes / watched specialties / last export live in IntelligenceSettings.
 */
import { promises as fs } from "fs";
import path from "path";
import { prisma } from "@/lib/db";
import { getDirectoryCreator, listDirectoryCreators } from "@/lib/directory";
import { isLaunchSampleBusinessRequest } from "@/lib/marketplace-listings";
import { getManagedMatching } from "@/lib/managed-matching";
import { SPECIALTY_TAXONOMY, specialtyLabel, type SeedCreator } from "@/lib/seed-data";

export type AudienceSnapshot = {
  creatorSlug: string;
  displayName: string;
  source: "claimed_metrics" | "unavailable";
  refreshedAt: string;
  gender: { female: number; male: number; other: number };
  ages: { range: string; pct: number }[];
  topLocations: { name: string; pct: number }[];
  engagementRate: string;
  totalReach: string;
  primaryPlatforms: string[];
};

export type NicheBalance = "more_requests" | "more_creators" | "even";

export type NicheTrend = {
  specialty: string;
  label: string;
  requestCount: number;
  creatorSupply: number;
  balance: NicheBalance;
  note: string;
};

export type RelationshipSignal = {
  id: string;
  kind: "intro_pipeline";
  title: string;
  parties: string[];
  status: string;
  note: string;
};

export const NICHE_BALANCE_LABEL: Record<NicheBalance, string> = {
  more_requests: "More requests",
  more_creators: "More creators",
  even: "Even",
};

export type IntelligenceStore = {
  notes: string;
  lastExportAt?: string;
  watchedSpecialties: string[];
};

const DATA_DIR = path.join(process.cwd(), "data");
const LEGACY_STORE_PATH = path.join(DATA_DIR, "intelligence.json");
const LEGACY_MIGRATED_PATH = path.join(DATA_DIR, "intelligence.json.migrated");
const SETTINGS_ID = "default";

const DEFAULT_STORE: IntelligenceStore = {
  notes: "",
  watchedSpecialties: [],
};

function storeFromRow(row: {
  notes: string;
  watchedSpecialties: string[];
  lastExportAt: Date | null;
}): IntelligenceStore {
  return {
    notes: row.notes,
    watchedSpecialties: row.watchedSpecialties,
    lastExportAt: row.lastExportAt?.toISOString(),
  };
}

async function readLegacyStore(): Promise<IntelligenceStore | null> {
  try {
    const raw = await fs.readFile(LEGACY_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<IntelligenceStore>;
    return {
      notes: typeof parsed.notes === "string" ? parsed.notes : DEFAULT_STORE.notes,
      watchedSpecialties: Array.isArray(parsed.watchedSpecialties)
        ? parsed.watchedSpecialties.filter((item): item is string => typeof item === "string")
        : [...DEFAULT_STORE.watchedSpecialties],
      lastExportAt: typeof parsed.lastExportAt === "string" ? parsed.lastExportAt : undefined,
    };
  } catch {
    return null;
  }
}

async function markLegacyMigrated() {
  try {
    await fs.rename(LEGACY_STORE_PATH, LEGACY_MIGRATED_PATH);
  } catch {
    try {
      await fs.unlink(LEGACY_STORE_PATH);
    } catch {
      /* ignore */
    }
  }
}

async function ensureStore(): Promise<IntelligenceStore> {
  const existing = await prisma.intelligenceSettings.findUnique({ where: { id: SETTINGS_ID } });
  if (existing) return storeFromRow(existing);

  const legacy = await readLegacyStore();
  const seed = legacy ?? DEFAULT_STORE;
  const row = await prisma.intelligenceSettings.create({
    data: {
      id: SETTINGS_ID,
      notes: seed.notes,
      watchedSpecialties: seed.watchedSpecialties,
      lastExportAt: seed.lastExportAt ? new Date(seed.lastExportAt) : null,
    },
  });
  if (legacy) await markLegacyMigrated();
  return storeFromRow(row);
}

export async function getIntelligenceStore(): Promise<IntelligenceStore> {
  return ensureStore();
}

export async function saveIntelligenceNotes(input: { notes: string; watchedSpecialties: string[] }) {
  const notes = input.notes.trim().slice(0, 2000);
  const watched = [...new Set(input.watchedSpecialties.map(specialtyKey).filter(Boolean))].slice(0, 30);
  await prisma.intelligenceSettings.upsert({
    where: { id: SETTINGS_ID },
    create: { id: SETTINGS_ID, notes, watchedSpecialties: watched },
    update: { notes, watchedSpecialties: watched },
  });
}

export async function markIntelligenceExport(): Promise<void> {
  const at = new Date();
  await prisma.intelligenceSettings.upsert({
    where: { id: SETTINGS_ID },
    create: {
      id: SETTINGS_ID,
      notes: DEFAULT_STORE.notes,
      watchedSpecialties: DEFAULT_STORE.watchedSpecialties,
      lastExportAt: at,
    },
    update: { lastExportAt: at },
  });
}

export function buildAudienceSnapshot(creator: SeedCreator): AudienceSnapshot {
  const demo = creator.demographics;
  const female = demo?.female ?? 0;
  const male = demo?.male ?? 0;
  const other = demo ? Math.max(0, 100 - female - male) : 0;

  return {
    creatorSlug: creator.slug,
    displayName: creator.displayName,
    source: demo ? "claimed_metrics" : "unavailable",
    refreshedAt: new Date().toISOString(),
    gender: { female, male, other },
    ages: demo?.ages ?? [],
    topLocations: demo?.locations.slice(0, 5) ?? [],
    engagementRate: creator.stats?.engagementRate ?? "",
    totalReach: creator.stats?.totalReach ?? formatRoughReach(creator),
    primaryPlatforms: creator.socials.slice(0, 3).map((s) => s.platform),
  };
}

function formatRoughReach(creator: SeedCreator): string {
  const total = creator.socials.reduce((sum, s) => sum + s.followers, 0);
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(1)}M`;
  if (total >= 1_000) return `${Math.round(total / 1_000)}K`;
  return String(total);
}

export async function getAllAudienceSnapshots(): Promise<AudienceSnapshot[]> {
  return (await listDirectoryCreators()).map(buildAudienceSnapshot);
}

export async function getAudienceSnapshot(slug: string): Promise<AudienceSnapshot | null> {
  const creator = await getDirectoryCreator(slug);
  return creator ? buildAudienceSnapshot(creator) : null;
}

export function specialtyKey(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function nicheBalance(requestCount: number, creatorSupply: number): NicheBalance {
  if (requestCount > creatorSupply) return "more_requests";
  if (requestCount < creatorSupply) return "more_creators";
  return "even";
}

export function nicheBalanceNote(balance: NicheBalance): string {
  if (balance === "more_requests") return "More open requests than creators in the directory.";
  if (balance === "more_creators") return "More creators in the directory than open requests.";
  return "Open requests match the creator count.";
}

/** One collaboration names each distinct specialty once. */
export function requestSpecialtiesForCollaboration(row: {
  offerSpecialty?: string | null;
  needSpecialty?: string | null;
}): string[] {
  const offer = specialtyKey(row.offerSpecialty);
  const need = specialtyKey(row.needSpecialty);
  if (offer && need && offer !== need) return [offer, need];
  if (offer) return [offer];
  if (need) return [need];
  return [];
}

export function nicheTrendsFromCounts(input: {
  supply: { specialty: string; creators: number }[];
  requests: Array<string | null | undefined>;
}): NicheTrend[] {
  const supply = new Map<string, number>();
  for (const row of input.supply) {
    const key = specialtyKey(row.specialty);
    if (!key || row.creators < 1) continue;
    supply.set(key, (supply.get(key) ?? 0) + row.creators);
  }
  const requests = new Map<string, number>();
  for (const raw of input.requests) {
    const key = specialtyKey(raw);
    if (!key) continue;
    requests.set(key, (requests.get(key) ?? 0) + 1);
  }
  const keys = new Set([...supply.keys(), ...requests.keys()]);
  return [...keys]
    .map((specialty) => {
      const creatorSupply = supply.get(specialty) ?? 0;
      const requestCount = requests.get(specialty) ?? 0;
      const balance = nicheBalance(requestCount, creatorSupply);
      return {
        specialty,
        label: specialtyLabel(specialty),
        requestCount,
        creatorSupply,
        balance,
        note: nicheBalanceNote(balance),
      };
    })
    .sort(
      (a, b) =>
        b.requestCount - a.requestCount ||
        b.creatorSupply - a.creatorSupply ||
        a.specialty.localeCompare(b.specialty),
    );
}

/**
 * Map a request's specialty text to a known specialty slug (slug, name or synonym, any case).
 * Free text such as a campaign title is not a niche: it is counted as unmatched and never shown,
 * so one business's campaign names don't appear to others.
 */
export function resolveNicheRequests(
  requests: Array<string | null | undefined>,
  known: Map<string, string>,
): { matched: string[]; unmatched: number } {
  const matched: string[] = [];
  let unmatched = 0;
  for (const raw of requests) {
    const key = specialtyKey(raw);
    if (!key) continue;
    const slug = known.get(key);
    if (slug) matched.push(slug);
    else unmatched += 1;
  }
  return { matched, unmatched };
}

async function knownSpecialtyTerms(): Promise<Map<string, string>> {
  const known = new Map<string, string>();
  const add = (term: string | null | undefined, slug: string) => {
    const key = specialtyKey(term);
    if (key && !known.has(key)) known.set(key, specialtyKey(slug));
  };
  for (const parent of SPECIALTY_TAXONOMY) {
    add(parent.slug, parent.slug);
    add(parent.name, parent.slug);
    for (const child of parent.children ?? []) {
      add(child.slug, child.slug);
      add(child.name, child.slug);
    }
  }
  const rows = await prisma.specialty
    .findMany({ select: { slug: true, name: true, synonyms: { select: { term: true } } } })
    .catch(() => []);
  for (const row of rows) {
    add(row.slug, row.slug);
    add(row.name, row.slug);
    for (const synonym of row.synonyms) add(synonym.term, row.slug);
  }
  return known;
}

/**
 * Open requests are draft or active briefs, collaborations that are still
 * draft, sent, or accepted, agency campaigns that are not wrapped, and
 * published marketplace listings. Retired launch-sample rows are excluded.
 * Searches are not stored, so they are not counted. Growth is not estimated.
 */
async function nicheInputs() {
  const supply = new Map<string, number>();
  for (const creator of await listDirectoryCreators()) {
    for (const specialty of creator.specialties) {
      const key = specialtyKey(specialty);
      if (!key) continue;
      supply.set(key, (supply.get(key) ?? 0) + 1);
    }
  }

  const [briefs, collaborations, campaigns, listings] = await Promise.all([
    prisma.businessBrief.findMany({
      where: { status: { in: ["draft", "active"] } },
      select: { specialty: true },
    }),
    prisma.collaboration.findMany({
      where: { status: { in: ["draft", "sent", "accepted"] } },
      select: { offerSpecialty: true, needSpecialty: true },
    }),
    prisma.agencyCampaign.findMany({
      where: { status: { in: ["briefing", "casting", "live"] } },
      select: { specialty: true },
    }),
    prisma.marketplaceBusinessRequest.findMany({
      where: { status: "published" },
      select: { id: true, brand: true, summary: true, category: true },
    }),
  ]);

  const requests: string[] = briefs.map((row) => row.specialty);
  for (const row of collaborations) requests.push(...requestSpecialtiesForCollaboration(row));
  for (const row of campaigns) requests.push(row.specialty);
  for (const row of listings) {
    if (isLaunchSampleBusinessRequest(row)) continue;
    requests.push(row.category);
  }

  return { supply, requests };
}

export async function getNicheOverview(): Promise<{ trends: NicheTrend[]; unmatched: number }> {
  const { supply, requests } = await nicheInputs();
  const { matched, unmatched } = resolveNicheRequests(requests, await knownSpecialtyTerms());
  const trends = nicheTrendsFromCounts({
    supply: [...supply.entries()].map(([specialty, creators]) => ({ specialty, creators })),
    requests: matched,
  });
  return { trends, unmatched };
}

export async function getNicheTrends(): Promise<NicheTrend[]> {
  return (await getNicheOverview()).trends;
}

/** A relationship signal shows the note that was entered. */
export function relationshipSignalNote(notes: string | null | undefined): string {
  return (notes ?? "").trim();
}

export type RelationshipSignalIntro = {
  id: string;
  businessId: string;
  businessName: string;
  creatorSlug: string;
  briefTitle: string;
  notes: string;
  status: string;
};

/**
 * Build relationship rows. Pass `workspaceId` to keep only that business's
 * intros (tenant scope). Business exports omit ops notes; admin keeps them.
 */
export function relationshipSignalsFromIntros(
  intros: RelationshipSignalIntro[],
  displayNames: Map<string, string>,
  opts?: { workspaceId?: string; includeNotes?: boolean },
): RelationshipSignal[] {
  const workspaceId = opts?.workspaceId?.trim() || "";
  const includeNotes = opts?.includeNotes !== false;
  const rows = workspaceId
    ? intros.filter((intro) => intro.businessId === workspaceId)
    : intros;
  return rows.map((intro) => ({
    id: `intro-${intro.id}`,
    kind: "intro_pipeline" as const,
    title: intro.briefTitle,
    parties: [intro.businessName, displayNames.get(intro.creatorSlug) ?? intro.creatorSlug],
    status: intro.status,
    note: includeNotes ? relationshipSignalNote(intro.notes) : "",
  }));
}

export async function getRelationshipSignals(opts?: {
  workspaceId?: string;
  includeNotes?: boolean;
}): Promise<RelationshipSignal[]> {
  const matching = await getManagedMatching();
  const creators = await listDirectoryCreators();
  const bySlug = new Map(creators.map((creator) => [creator.slug, creator.displayName]));
  return relationshipSignalsFromIntros(matching.intros, bySlug, opts);
}

export type IntelligenceExport = {
  exportedAt: string;
  source: "influrios-intelligence-directory";
  snapshots: AudienceSnapshot[];
  trends: NicheTrend[];
  signals: RelationshipSignal[];
};

export type BuildIntelligenceExportOpts = {
  slug?: string;
  /** When set, signals are limited to this workspace's managed intros. */
  workspaceId?: string;
  /** Admin keeps ops notes; business exports redact them (default true when unscoped). */
  includeNotes?: boolean;
};

export async function buildIntelligenceExport(
  opts: BuildIntelligenceExportOpts = {},
): Promise<IntelligenceExport> {
  const slug = opts.slug?.trim() || undefined;
  const workspaceId = opts.workspaceId?.trim() || undefined;
  const includeNotes = opts.includeNotes ?? !workspaceId;

  let snapshots: AudienceSnapshot[];
  if (slug) {
    const one = await getAudienceSnapshot(slug);
    if (!one) {
      const err = new Error("Creator not found.");
      (err as Error & { code?: string }).code = "slug_not_found";
      throw err;
    }
    snapshots = [one];
  } else {
    snapshots = await getAllAudienceSnapshots();
  }

  const signals = await getRelationshipSignals({ workspaceId, includeNotes });
  await markIntelligenceExport();
  return {
    exportedAt: new Date().toISOString(),
    source: "influrios-intelligence-directory",
    snapshots,
    trends: await getNicheTrends(),
    signals,
  };
}

export function intelligenceExportToCsv(payload: IntelligenceExport): string {
  const rows = [
    ["creatorSlug", "displayName", "engagementRate", "totalReach", "femalePct", "malePct", "topLocation", "source"],
  ];
  for (const s of payload.snapshots) {
    rows.push([
      s.creatorSlug,
      s.displayName,
      s.engagementRate,
      s.totalReach,
      String(s.gender.female),
      String(s.gender.male),
      s.topLocations[0]?.name ?? "",
      s.source,
    ]);
  }
  return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
}
