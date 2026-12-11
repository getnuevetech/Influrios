/**
 * Database side of the demo accounts: the MarketingDemoProfile table only. Every change is audited.
 * Pairing goes through the main engine (see demo.ts) and the main AI pipeline (ai-runtime.ts); results
 * are returned to the page and never saved.
 */
import { prisma } from "@/lib/db";
import { matchCreatorsForBrief, writeOpportunityReport } from "@/lib/ai-runtime";
import {
  builtInDemoProfiles,
  demoAsMember,
  demoSeedSet,
  possibleCollaborations,
  visitorAsMember,
  type DemoProfile,
  type DemoProfileInput,
  type DemoSocial,
  type MarketingVisitor,
  type PossibleCollaborations,
} from "@/lib/marketing/demo";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { opportunityReport, type OpportunityReport } from "@/lib/pairing-groups";
import { specialtyLabel } from "@/lib/seed-data";

type Row = Awaited<ReturnType<typeof prisma.marketingDemoProfile.findFirstOrThrow>>;

function socialsOf(value: unknown): DemoSocial[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const followers = Number(row.followers);
    return typeof row.platform === "string" && Number.isFinite(followers) ? [{ platform: row.platform as DemoSocial["platform"], followers }] : [];
  });
}

export function toDemoProfile(row: Row): DemoProfile {
  return {
    id: row.id,
    status: row.status,
    kind: row.kind === "business" ? "business" : "influencer",
    seedKey: row.seedKey,
    displayName: row.displayName,
    handle: row.handle,
    title: row.title,
    bio: row.bio,
    specialties: row.specialties,
    city: row.city,
    country: row.country,
    languages: row.languages,
    socials: socialsOf(row.socials),
    offer: row.offer,
    need: row.need,
    budgetMin: row.budgetMin,
    budgetMax: row.budgetMax,
    avatarSeed: row.avatarSeed,
    imageUrl: row.imageUrl,
  };
}

async function audit(actor: string, action: string, objectId: string, after?: Record<string, unknown>) {
  await prisma.auditLog
    .create({ data: { actor, action, objectType: "MarketingDemoProfile", objectId, ...(after ? { after: after as object } : {}) } })
    .catch(() => undefined);
}

export async function listDemoProfiles(filter: { kind?: string; status?: string; specialty?: string; country?: string; q?: string } = {}) {
  const rows = await prisma.marketingDemoProfile.findMany({
    where: {
      ...(filter.kind ? { kind: filter.kind } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.specialty ? { specialties: { has: filter.specialty } } : {}),
      ...(filter.country ? { country: filter.country } : {}),
      ...(filter.q ? { OR: [{ displayName: { contains: filter.q, mode: "insensitive" as const } }, { handle: { contains: filter.q, mode: "insensitive" as const } }] } : {}),
    },
    orderBy: [{ kind: "desc" }, { displayName: "asc" }],
    take: 500,
  });
  return rows.map(toDemoProfile);
}

/** Active demos, or none while the demo switch is off. */
/**
 * The demo partners the pages pair with: the admin-managed accounts when their switch is on and any are
 * active, otherwise the built-in set (same fictional profiles, never stored as members).
 */
export async function activeDemoProfiles() {
  const settings = await getIntakeSettings();
  if (settings.demoAccountsEnabled) {
    const rows = await prisma.marketingDemoProfile.findMany({ where: { status: "active" } }).catch(() => []);
    if (rows.length) return rows.map(toDemoProfile);
  }
  return builtInDemoProfiles();
}

/**
 * Adds the built-in rows that are missing. Rows already there, edited or archived, are left as they
 * are, so loading again never undoes an admin's change. A deleted seed row comes back.
 */
export async function loadDemoSeedSet(actor: string) {
  const set = demoSeedSet();
  const existing = new Set(
    (await prisma.marketingDemoProfile.findMany({ where: { seedKey: { not: null } }, select: { seedKey: true } })).map((row) => row.seedKey),
  );
  const missing = set.filter((row) => !existing.has(row.seedKey));
  if (missing.length) {
    await prisma.marketingDemoProfile.createMany({
      data: missing.map((row) => ({ ...row, socials: row.socials as object[], status: "active", updatedBy: actor })),
      skipDuplicates: true,
    });
  }
  await audit(actor, "marketing_demo_seed_loaded", "seed", { added: missing.length });
  return { added: missing.length, total: set.length };
}

export async function createDemoProfile(values: Omit<DemoProfileInput, "seedKey">, actor: string) {
  const row = await prisma.marketingDemoProfile.create({ data: { ...values, socials: values.socials as object[], seedKey: null, updatedBy: actor } });
  await audit(actor, "marketing_demo_created", row.id, { displayName: row.displayName, kind: row.kind });
  return row.id;
}

export async function updateDemoProfile(id: string, values: Omit<DemoProfileInput, "seedKey">, actor: string) {
  await prisma.marketingDemoProfile.update({ where: { id }, data: { ...values, socials: values.socials as object[], updatedBy: actor } });
  await audit(actor, "marketing_demo_updated", id, { displayName: values.displayName });
}

export async function setDemoStatus(id: string, status: "active" | "archived", actor: string) {
  await prisma.marketingDemoProfile.update({ where: { id }, data: { status, updatedBy: actor } });
  await audit(actor, status === "active" ? "marketing_demo_activated" : "marketing_demo_archived", id);
}

/** Gone for good. A seed row can be added back with Load built-in set. */
export async function deleteDemoProfile(id: string, actor: string) {
  await prisma.marketingDemoProfile.delete({ where: { id } });
  await audit(actor, "marketing_demo_deleted", id);
}

/* ---------------------------------------------------------------------------------------------- */
/* Pairing for the collaboration pages                                                             */
/* ---------------------------------------------------------------------------------------------- */

function startOfDay(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Whether today's AI allowance for the marketing pages has room, and records one run when it does. */
async function takeAiRun(funnel: "card" | "influencer" | "business" | "global", now = new Date()) {
  const settings = await getIntakeSettings();
  const used = await prisma.marketingEvent.count({ where: { eventType: "ai_run", createdAt: { gte: startOfDay(now) } } }).catch(() => Number.MAX_SAFE_INTEGER);
  if (used >= settings.aiDailyRuns) return null;
  await prisma.marketingEvent.create({ data: { funnel, eventType: "ai_run" } }).catch(() => undefined);
  return settings;
}

function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([work.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

/**
 * Possible collaborations for a visitor from the active demos (none while the switch is off), scored by
 * the main pairing engine. For a business, the main AI ranking (matchCreatorsForBrief, the same
 * "business_creator_match" function and route as the app) reorders the influencers when it is set up
 * and today's allowance has room; otherwise the rules order stands.
 */
export async function marketingPossibleCollaborations(
  visitor: MarketingVisitor,
  options: { funnel: "influencer" | "business" | "global"; limit?: number; useAi?: boolean },
): Promise<PossibleCollaborations & { source: "rules" | "provider" }> {
  const demos = await activeDemoProfiles();
  const result = possibleCollaborations(visitor, demos, { limit: options.limit, crossCountry: options.funnel === "global" });
  if (visitor.kind !== "business" || !options.useAi || result.influencers.length < 2) return { ...result, source: "rules" };
  const settings = await takeAiRun(options.funnel);
  if (!settings) return { ...result, source: "rules" };
  const brief = [
    `A ${visitor.specialties.map(specialtyLabel).join(", ")} business`,
    visitor.country ? `in ${visitor.country}` : "",
    visitor.budgetMax ? `with a budget of ${visitor.budgetMin ?? 0} to ${visitor.budgetMax} USD per collaboration` : "",
    visitor.platforms?.length ? `wanting content on ${visitor.platforms.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const byId = new Map(demos.map((demo) => [demo.id, demo]));
  const ranked = await withTimeout(
    matchCreatorsForBrief({
      brief,
      creators: result.influencers.map((partner) => ({ slug: partner.id, specialties: byId.get(partner.id)?.specialties ?? [] })),
    }),
    settings.aiTimeoutMs,
    { slugs: [] as string[], source: "rules" as const },
  );
  if (ranked.source !== "provider") return { ...result, source: "rules" };
  const order = new Map(ranked.slugs.map((slug, index) => [slug, index]));
  const influencers = [...result.influencers].sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
  return { ...result, influencers, source: "provider" };
}

/**
 * The opportunity report for "You × partner" with a demo influencer: the main engine's rules report,
 * written up by the main AI pipeline (writeOpportunityReport) when it is set up and today's allowance
 * has room. Numbers always come from the rules.
 */
export async function marketingPairReport(
  visitor: MarketingVisitor,
  demoId: string,
  options: { funnel: "card" | "influencer" | "global"; useAi?: boolean },
): Promise<OpportunityReport | null> {
  const demos = await activeDemoProfiles();
  const demo = demos.find((row) => row.id === demoId && row.kind === "influencer");
  if (!demo || visitor.kind !== "influencer") return null;
  const members = [visitorAsMember(visitor), demoAsMember(demo)];
  const rules = opportunityReport(members);
  if (!options.useAi) return rules;
  const settings = await takeAiRun(options.funnel);
  if (!settings) return rules;
  return withTimeout(writeOpportunityReport(members, rules), settings.aiTimeoutMs, rules);
}

/**
 * Card page: the main AI pipeline's text for the "You × influencer" idea, behind cardAiIdeasEnabled.
 * Kept on the draft or Card once the provider has written it, so a reload does not ask again. Returns
 * null when the switch is off, the allowance is used up or only the rules text came back.
 */
export async function cardIdeasReport(
  owner: { kind: "draft" | "card"; id: string; cached: unknown },
  visitor: MarketingVisitor,
  partnerId: string,
): Promise<OpportunityReport | null> {
  const cached = owner.cached as OpportunityReport | null;
  if (cached?.source === "provider" && cached.contentIdeas?.length) return cached;
  const settings = await getIntakeSettings();
  if (!settings.cardAiIdeasEnabled) return null;
  const report = await marketingPairReport(visitor, partnerId, { funnel: "card", useAi: true }).catch(() => null);
  if (report?.source !== "provider" || !report.contentIdeas?.length) return null;
  const data = { ideasReport: report as object };
  if (owner.kind === "draft") await prisma.marketingCardDraft.update({ where: { id: owner.id }, data }).catch(() => undefined);
  else await prisma.marketingCard.update({ where: { id: owner.id }, data }).catch(() => undefined);
  return report;
}
