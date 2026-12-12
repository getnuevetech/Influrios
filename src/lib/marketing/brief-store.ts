/**
 * Database side of the business campaign brief page (/campaign-brief). Writes only marketing tables:
 * a saved brief is never a workspace brief, and "Request introductions" only queues a review for the
 * Influrios team in Marketing admin.
 */
import { prisma } from "@/lib/db";
import { BRIEF_PARTNERS, MAX_BRIEFS_PER_IP_HOUR, briefOf, draftBrief, type Brief, type BriefInput, type CampaignGoal } from "@/lib/marketing/brief";
import { hashEmail, issueChallenge, looksLikeEmail, normalizeEmail, redeemChallenge } from "@/lib/marketing/codes";
import { possibleCollaborations, type MarketingVisitor, type PossibleCollaborations, type PossiblePartner } from "@/lib/marketing/demo";
import { activeDemoProfiles, marketingPossibleCollaborations } from "@/lib/marketing/demo-store";
import { orderByIds } from "@/lib/marketing/ideas";
import { accountClockFor, addDays } from "@/lib/marketing/lifecycle";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { appOrigin, emailVars, mainUserExists, newSession, recordMarketingEvent, sendMarketingEmail } from "@/lib/marketing/store";

type DraftRow = NonNullable<Awaited<ReturnType<typeof prisma.marketingBusinessDraft.findUnique>>>;

export function businessVisitorFor(draft: Pick<DraftRow, "id" | "brandName" | "specialty" | "country" | "city" | "budgetMin" | "budgetMax">): MarketingVisitor {
  return {
    key: draft.id,
    kind: "business",
    displayName: draft.brandName,
    specialties: [draft.specialty],
    country: draft.country,
    city: draft.city,
    budgetMin: draft.budgetMin,
    budgetMax: draft.budgetMax,
  };
}

/** Builds the first brief and its influencer pairings. Rate-limited per network. */
export async function createBriefDraft(
  input: BriefInput & { guestKeyHash: string; ipHash: string; source?: string; campaign?: string; medium?: string },
  now = new Date(),
) {
  const recent = await prisma.marketingBusinessDraft.count({ where: { ipHash: input.ipHash, createdAt: { gte: new Date(now.getTime() - 3_600_000) } } });
  if (input.ipHash && recent >= MAX_BRIEFS_PER_IP_HOUR) throw new Error("Too many briefs from this network. Try again in an hour.");
  const settings = await getIntakeSettings();
  const visitor = businessVisitorFor({ id: "new", ...input });
  // The main engine scores the influencers; the main AI ranking reorders them when it is set up.
  const result = await marketingPossibleCollaborations(visitor, { funnel: "business", limit: BRIEF_PARTNERS, useAi: true });
  const row = await prisma.marketingBusinessDraft.create({
    data: {
      guestKeyHash: input.guestKeyHash,
      ipHash: input.ipHash,
      website: input.website,
      brandName: input.brandName,
      specialty: input.specialty,
      country: input.country,
      city: input.city,
      goal: input.goal,
      budgetMin: input.budgetMin,
      budgetMax: input.budgetMax,
      timing: input.timing,
      brief: draftBrief(input),
      partnerIds: result.influencers.map((partner) => partner.id),
      expiresAt: addDays(now, settings.guestDraftDays),
      source: (input.source ?? "").slice(0, 80),
      campaign: (input.campaign ?? "").slice(0, 80),
      medium: (input.medium ?? "").slice(0, 80),
    },
  });
  await recordMarketingEvent("business", "brief_built", { source: row.source, campaign: row.campaign, medium: row.medium });
  return row;
}

/** The draft, only for its owner: the browser that made it while a guest, or the signed-in account once saved. */
export async function draftForOwner(id: string, owner: { guestKeyHash: string; accountId: string | null }, now = new Date()) {
  if (!id) return null;
  const row = await prisma.marketingBusinessDraft.findUnique({ where: { id } });
  if (!row) return null;
  if (row.accountId) return row.accountId === owner.accountId ? row : null;
  if (row.guestKeyHash !== owner.guestKeyHash) return null;
  return row.expiresAt.getTime() > now.getTime() ? row : null;
}

export function briefFor(draft: DraftRow): Brief {
  const fallback = draftBrief({ ...draft, goal: draft.goal as CampaignGoal });
  return briefOf(draft.brief, fallback);
}

/** The influencers shown on this brief, in the order first shown. */
export async function briefPartners(draft: DraftRow): Promise<PossibleCollaborations> {
  const all = possibleCollaborations(businessVisitorFor(draft), await activeDemoProfiles(), { limit: 200 });
  return { ...all, influencers: orderByIds(all.influencers, draft.partnerIds).slice(0, BRIEF_PARTNERS) };
}

export type FitFilters = { specialty: string; country: string; city: string; platform: string };

/**
 * "Review influencer fit" with the business's own filters: the demo influencers that match every filter,
 * ranked by the main pairing engine for this brief. An empty filter means any. Example profiles only.
 */
export async function briefFitPartners(draft: DraftRow, filters: FitFilters, limit = BRIEF_PARTNERS): Promise<PossiblePartner[]> {
  const demos = await activeDemoProfiles();
  const city = filters.city.trim().toLowerCase();
  const matching = demos.filter(
    (demo) =>
      demo.kind === "influencer" &&
      (!filters.specialty || demo.specialties.includes(filters.specialty)) &&
      (!filters.country || demo.country === filters.country) &&
      (!city || demo.city.toLowerCase() === city) &&
      (!filters.platform || demo.socials.some((social) => social.platform === filters.platform)),
  );
  const visitor = businessVisitorFor({ ...draft, specialty: filters.specialty || draft.specialty, country: filters.country || draft.country, city: filters.city || draft.city });
  return possibleCollaborations(visitor, matching, { limit }).influencers;
}

/** City choices for the filter: the cities that example influencers in that country are in. */
export async function fitCities(country: string) {
  const demos = await activeDemoProfiles();
  return [...new Set(demos.filter((demo) => demo.kind === "influencer" && (!country || demo.country === country) && demo.city).map((demo) => demo.city))].sort();
}

export async function saveBriefEdits(draft: DraftRow, brief: Brief) {
  await prisma.marketingBusinessDraft.update({ where: { id: draft.id }, data: { brief } });
}

function briefUrl(id: string) {
  return `${appOrigin()}/campaign-brief?r=${id}`;
}

export async function sendBriefSaveCode(input: { draftId: string; email: string; guestKeyHash: string }) {
  if (!looksLikeEmail(input.email)) return { ok: false as const, message: "Enter a valid email address." };
  const draft = await draftForOwner(input.draftId, { guestKeyHash: input.guestKeyHash, accountId: null });
  if (!draft) return { ok: false as const, message: "This brief has expired. Build it again." };
  const issued = await issueChallenge({ purpose: "brief_save", subjectId: draft.id, email: input.email, guestKeyHash: input.guestKeyHash });
  if (!issued) return { ok: false as const, message: "Too many codes asked for. Wait 15 minutes and try again." };
  const sent = await sendMarketingEmail(normalizeEmail(input.email), "code", emailVars({ verification_code: issued.code, card_url: briefUrl(draft.id) }));
  if (!sent.ok) return { ok: false as const, message: "We could not send the email right now. Try again shortly." };
  await recordMarketingEvent("business", "code_sent", { dedupeKey: null });
  return { ok: true as const };
}

export type BriefSaveResult = { ok: true; token: string; expiresAt: Date; draftId: string } | { ok: false; message: string; member?: boolean };

/**
 * The code saves the brief to a temporary business account (or the email's existing temporary account).
 * An email that already has a member account gets no temporary account.
 */
export async function saveBriefWithCode(input: { draftId: string; code: string; guestKeyHash: string }): Promise<BriefSaveResult> {
  const draft = await draftForOwner(input.draftId, { guestKeyHash: input.guestKeyHash, accountId: null });
  if (!draft) return { ok: false, message: "This brief has expired. Build it again." };
  const redeemed = await redeemChallenge({ purpose: "brief_save", subjectId: draft.id, code: input.code, guestKeyHash: input.guestKeyHash });
  if (!redeemed.ok) return { ok: false, message: redeemed.message };
  const email = normalizeEmail(redeemed.email);
  if (await mainUserExists(email)) {
    return { ok: false, member: true, message: "This email already has an Influrios account. Sign in to plan campaigns there." };
  }
  const emailHash = hashEmail(email);
  const settings = await getIntakeSettings();
  const account =
    (await prisma.marketingAccount.findUnique({ where: { emailHash } })) ??
    (await prisma.marketingAccount.create({
      data: {
        kind: "business",
        email,
        emailHash,
        displayName: draft.brandName,
        ...accountClockFor(new Date(), settings),
        source: draft.source,
        campaign: draft.campaign,
        medium: draft.medium,
      },
    }));
  await prisma.marketingBusinessDraft.update({ where: { id: draft.id }, data: { accountId: account.id, savedAt: new Date() } });
  await recordMarketingEvent("business", "brief_saved", { dedupeKey: `brief_saved:${draft.id}`, source: draft.source, campaign: draft.campaign, medium: draft.medium });
  await sendMarketingEmail(email, "brief_saved", emailVars({ card_url: briefUrl(draft.id), end_date: account.endsAt.toISOString().slice(0, 10), finish_url: briefUrl(draft.id) })).catch(() => undefined);
  const session = await newSession(account.id, account.deleteAfter);
  return { ok: true, ...session, draftId: draft.id };
}

export async function sendBriefReturnCode(input: { email: string; guestKeyHash: string }) {
  if (!looksLikeEmail(input.email)) return { ok: false as const, message: "Enter a valid email address." };
  const email = normalizeEmail(input.email);
  const emailHash = hashEmail(email);
  const account = await prisma.marketingAccount.findUnique({ where: { emailHash }, select: { briefs: { select: { id: true }, take: 1 } } });
  if (!account?.briefs.length) return { ok: true as const };
  const issued = await issueChallenge({ purpose: "brief_return", subjectId: emailHash, email, guestKeyHash: input.guestKeyHash });
  if (!issued) return { ok: false as const, message: "Too many codes asked for. Wait 15 minutes and try again." };
  await sendMarketingEmail(email, "code", emailVars({ verification_code: issued.code, card_url: `${appOrigin()}/campaign-brief` }));
  return { ok: true as const };
}

export async function signInForBrief(input: { email: string; code: string; guestKeyHash: string }): Promise<BriefSaveResult> {
  if (!looksLikeEmail(input.email)) return { ok: false, message: "Enter a valid email address." };
  const emailHash = hashEmail(input.email);
  const redeemed = await redeemChallenge({ purpose: "brief_return", subjectId: emailHash, code: input.code, guestKeyHash: input.guestKeyHash });
  if (!redeemed.ok) return { ok: false, message: redeemed.message };
  const account = await prisma.marketingAccount.findUnique({ where: { emailHash }, include: { briefs: { orderBy: { savedAt: "desc" }, take: 1, select: { id: true } } } });
  if (!account?.briefs.length) return { ok: false, message: "We could not find a saved brief for this email." };
  const session = await newSession(account.id, account.deleteAfter);
  return { ok: true, ...session, draftId: account.briefs[0]!.id };
}

/**
 * "Request introductions": one review request per brief and account, for the Influrios team. Only for a
 * saved brief while the review switch is on. It contacts nobody and publishes nothing.
 */
export async function requestIntroductions(draftId: string, accountId: string, note = "") {
  const settings = await getIntakeSettings();
  if (!settings.businessReviewEnabled) return { ok: false as const, message: "Introductions are not open yet." };
  const draft = await prisma.marketingBusinessDraft.findFirst({ where: { id: draftId, accountId } });
  if (!draft) return { ok: false as const, message: "Save your brief first." };
  const existing = await prisma.marketingReviewRequest.findUnique({ where: { draftId_accountId: { draftId, accountId } } });
  if (existing) return { ok: true as const, created: false };
  await prisma.marketingReviewRequest.create({ data: { draftId, accountId, note: note.trim().slice(0, 1000) } });
  await recordMarketingEvent("business", "introductions_requested", { dedupeKey: `intro:${draftId}` });
  return { ok: true as const, created: true };
}

export async function reviewRequestFor(draftId: string, accountId: string) {
  return prisma.marketingReviewRequest.findUnique({ where: { draftId_accountId: { draftId, accountId } } }).catch(() => null);
}

export const REVIEW_STATUSES = ["new", "in_review", "done", "closed"] as const;

/** Admin: move a review request along. Audited by the caller. */
export async function setReviewStatus(id: string, status: (typeof REVIEW_STATUSES)[number], actor: string, note?: string) {
  await prisma.marketingReviewRequest.update({
    where: { id },
    data: { status, assignedTo: status === "in_review" ? actor : undefined, ...(note !== undefined ? { note: note.slice(0, 1000) } : {}) },
  });
}

/** "Finish signup" for a business: counted here; the existing business signup does the rest. */
export async function startBriefSignup(accountId: string) {
  await prisma.marketingAccount.update({ where: { id: accountId }, data: { finishStartedAt: new Date() } }).catch(() => undefined);
  await recordMarketingEvent("business", "finish_started", { dedupeKey: `finish:${accountId}` });
}
