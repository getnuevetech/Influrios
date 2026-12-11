/**
 * Database side of the global collaboration page (/global-collab). Writes only marketing tables; the
 * one exception is "Finish signup", which opens the existing claim flow as the other pages do.
 */
import { prisma } from "@/lib/db";
import { hashEmail, issueChallenge, looksLikeEmail, normalizeEmail, redeemChallenge } from "@/lib/marketing/codes";
import { conceptPartnerIds, conceptPlan, conceptVisitor, countryLabel, MAX_CONCEPTS_PER_IP_HOUR, type ConceptInput, type ConceptPlan, type ContentFormat } from "@/lib/marketing/concept";
import { activeDemoProfiles, marketingPairReport } from "@/lib/marketing/demo-store";
import { IDEAS_PLATFORMS } from "@/lib/marketing/ideas";
import { accountClockFor, addDays } from "@/lib/marketing/lifecycle";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { appOrigin, emailVars, mainUserExists, newSession, recordMarketingEvent, sendMarketingEmail, startFinishSignup } from "@/lib/marketing/store";
import type { OpportunityReport } from "@/lib/pairing-groups";

type ConceptRow = NonNullable<Awaited<ReturnType<typeof prisma.marketingGlobalConcept.findUnique>>>;

export function conceptInputOf(row: Pick<ConceptRow, "homeCountry" | "targetCountries" | "specialty" | "language" | "format">): ConceptInput {
  return { homeCountry: row.homeCountry, targetCountries: row.targetCountries, specialty: row.specialty, language: row.language, format: row.format as ContentFormat };
}

function visitorOf(row: Pick<ConceptRow, "id" | "handle" | "homeCountry" | "targetCountries" | "specialty" | "language" | "format">) {
  return conceptVisitor(row.id, conceptInputOf(row), row.handle ? `@${row.handle}` : "You");
}

/** Builds the concept for a new visit and keeps which partners were shown. Rate-limited per network. */
export async function createGlobalConcept(
  input: ConceptInput & { guestKeyHash: string; ipHash: string; source?: string; campaign?: string; medium?: string },
  now = new Date(),
) {
  const recent = await prisma.marketingGlobalConcept.count({
    where: { ipHash: input.ipHash, createdAt: { gte: new Date(now.getTime() - 3_600_000) } },
  });
  if (input.ipHash && recent >= MAX_CONCEPTS_PER_IP_HOUR) throw new Error("Too many searches from this network. Try again in an hour.");
  const settings = await getIntakeSettings();
  const plan = conceptPlan(conceptVisitor("new", input), input, await activeDemoProfiles());
  const row = await prisma.marketingGlobalConcept.create({
    data: {
      guestKeyHash: input.guestKeyHash,
      ipHash: input.ipHash,
      homeCountry: input.homeCountry,
      targetCountries: input.targetCountries,
      specialty: input.specialty,
      language: input.language,
      format: input.format,
      partnerIds: conceptPartnerIds(plan),
      expiresAt: addDays(now, settings.guestDraftDays),
      source: (input.source ?? "").slice(0, 80),
      campaign: (input.campaign ?? "").slice(0, 80),
      medium: (input.medium ?? "").slice(0, 80),
    },
  });
  await recordMarketingEvent("global", "concept_viewed", { source: row.source, campaign: row.campaign, medium: row.medium });
  return row;
}

/** The concept, only for its owner: the browser that made it while unsaved, or the signed-in account once saved. */
export async function conceptForOwner(id: string, owner: { guestKeyHash: string; accountId: string | null }, now = new Date()) {
  if (!id) return null;
  const row = await prisma.marketingGlobalConcept.findUnique({ where: { id } });
  if (!row) return null;
  if (row.accountId) return row.accountId === owner.accountId ? row : null;
  if (row.guestKeyHash !== owner.guestKeyHash) return null;
  return row.expiresAt.getTime() > now.getTime() ? row : null;
}

/** The plan with the partners first shown, plus the main AI text for the first pairing (kept once written). */
export async function conceptResult(row: ConceptRow): Promise<{ plan: ConceptPlan; report: OpportunityReport | null }> {
  const visitor = visitorOf(row);
  const plan = conceptPlan(visitor, conceptInputOf(row), await activeDemoProfiles(), row.partnerIds);
  let report = (row.report as OpportunityReport | null) ?? null;
  const first = plan.roles.find((role) => role.partner)?.partner;
  if (!report && first) {
    report = await marketingPairReport(visitor, first.id, { funnel: "global", useAi: true }).catch(() => null);
    if (report) await prisma.marketingGlobalConcept.update({ where: { id: row.id }, data: { report: report as object } }).catch(() => undefined);
  }
  return { plan, report };
}

function conceptUrl(id: string) {
  return `${appOrigin()}/global-collab?r=${id}`;
}

function cleanHandle(value: string) {
  return value.trim().replace(/^@+/, "").replace(/[^A-Za-z0-9._]/g, "").slice(0, 40);
}

/** Sends the code that saves the concept. The handle and platform given here prefill signup later. */
export async function sendConceptSaveCode(input: { conceptId: string; email: string; platform: string; handle: string; guestKeyHash: string }) {
  if (!looksLikeEmail(input.email)) return { ok: false as const, message: "Enter a valid email address." };
  const handle = cleanHandle(input.handle);
  if (!handle) return { ok: false as const, message: "Enter your social handle." };
  const platform = IDEAS_PLATFORMS.some(([value]) => value === input.platform) ? input.platform : "";
  if (!platform) return { ok: false as const, message: "Choose your social platform." };
  const concept = await conceptForOwner(input.conceptId, { guestKeyHash: input.guestKeyHash, accountId: null });
  if (!concept) return { ok: false as const, message: "This concept has expired. Start again." };
  await prisma.marketingGlobalConcept.update({ where: { id: concept.id }, data: { handle, platform } });
  const issued = await issueChallenge({ purpose: "concept_save", subjectId: concept.id, email: input.email, guestKeyHash: input.guestKeyHash });
  if (!issued) return { ok: false as const, message: "Too many codes asked for. Wait 15 minutes and try again." };
  const sent = await sendMarketingEmail(normalizeEmail(input.email), "code", emailVars({ verification_code: issued.code, card_url: conceptUrl(concept.id) }));
  if (!sent.ok) return { ok: false as const, message: "We could not send the email right now. Try again shortly." };
  await recordMarketingEvent("global", "code_sent", { dedupeKey: null });
  return { ok: true as const };
}

export type ConceptSaveResult = { ok: true; token: string; expiresAt: Date; conceptId: string } | { ok: false; message: string; member?: boolean };

/**
 * The code saves the concept to a temporary account: a new one, or the email's existing one from another
 * marketing page. An email that already has a member account gets no temporary account.
 */
export async function saveConceptWithCode(input: { conceptId: string; code: string; guestKeyHash: string }): Promise<ConceptSaveResult> {
  const concept = await conceptForOwner(input.conceptId, { guestKeyHash: input.guestKeyHash, accountId: null });
  if (!concept) return { ok: false, message: "This concept has expired. Start again." };
  const redeemed = await redeemChallenge({ purpose: "concept_save", subjectId: concept.id, code: input.code, guestKeyHash: input.guestKeyHash });
  if (!redeemed.ok) return { ok: false, message: redeemed.message };
  const email = normalizeEmail(redeemed.email);
  if (await mainUserExists(email)) {
    return { ok: false, member: true, message: "This email already has an Influrios account. Sign in to it to find collaborators." };
  }
  const emailHash = hashEmail(email);
  const settings = await getIntakeSettings();
  const account =
    (await prisma.marketingAccount.findUnique({ where: { emailHash } })) ??
    (await prisma.marketingAccount.create({
      data: {
        kind: "influencer",
        email,
        emailHash,
        displayName: concept.handle ? `@${concept.handle}` : "",
        ...accountClockFor(new Date(), settings),
        source: concept.source,
        campaign: concept.campaign,
        medium: concept.medium,
      },
    }));
  await prisma.marketingGlobalConcept.update({ where: { id: concept.id }, data: { accountId: account.id, savedAt: new Date() } });
  await recordMarketingEvent("global", "concept_saved", { dedupeKey: `concept_saved:${concept.id}`, source: concept.source, campaign: concept.campaign, medium: concept.medium });
  await sendMarketingEmail(email, "concept_saved", emailVars({ card_url: conceptUrl(concept.id), end_date: account.endsAt.toISOString().slice(0, 10), finish_url: conceptUrl(concept.id) })).catch(
    () => undefined,
  );
  const session = await newSession(account.id, account.deleteAfter);
  return { ok: true, ...session, conceptId: concept.id };
}

/** Return visit: a sign-in code, sent only if the email has a saved concept, with the same answer either way. */
export async function sendConceptReturnCode(input: { email: string; guestKeyHash: string }) {
  if (!looksLikeEmail(input.email)) return { ok: false as const, message: "Enter a valid email address." };
  const email = normalizeEmail(input.email);
  const emailHash = hashEmail(email);
  const account = await prisma.marketingAccount.findUnique({ where: { emailHash }, select: { id: true, concepts: { select: { id: true }, take: 1 } } });
  if (!account?.concepts.length) return { ok: true as const };
  const issued = await issueChallenge({ purpose: "concept_return", subjectId: emailHash, email, guestKeyHash: input.guestKeyHash });
  if (!issued) return { ok: false as const, message: "Too many codes asked for. Wait 15 minutes and try again." };
  await sendMarketingEmail(email, "code", emailVars({ verification_code: issued.code, card_url: `${appOrigin()}/global-collab` }));
  return { ok: true as const };
}

export async function signInForConcept(input: { email: string; code: string; guestKeyHash: string }): Promise<ConceptSaveResult> {
  if (!looksLikeEmail(input.email)) return { ok: false, message: "Enter a valid email address." };
  const emailHash = hashEmail(input.email);
  const redeemed = await redeemChallenge({ purpose: "concept_return", subjectId: emailHash, code: input.code, guestKeyHash: input.guestKeyHash });
  if (!redeemed.ok) return { ok: false, message: redeemed.message };
  const account = await prisma.marketingAccount.findUnique({
    where: { emailHash },
    include: { concepts: { orderBy: { savedAt: "desc" }, take: 1, select: { id: true } } },
  });
  if (!account?.concepts.length) return { ok: false, message: "We could not find a saved concept for this email." };
  const session = await newSession(account.id, account.deleteAfter);
  return { ok: true, ...session, conceptId: account.concepts[0]!.id };
}

/**
 * "Finish signup": the existing influencer signup, prefilled from the saved handle, specialty and home
 * country. A person who also saved a Card continues from that Card instead, so it carries over.
 */
export async function startConceptSignup(accountId: string, conceptId: string) {
  const account = await prisma.marketingAccount.findUnique({ where: { id: accountId }, include: { card: true } });
  if (!account) throw new Error("Your saved concept was not found.");
  if (account.card) {
    const started = await startFinishSignup(account.id);
    const card = started.card;
    return {
      draftId: started.draftId,
      profile: { displayName: card.displayName, specialty: card.specialty, city: card.locationCity, country: card.locationCountry, image: card.avatarUrl },
    };
  }
  const concept = await prisma.marketingGlobalConcept.findFirst({ where: { id: conceptId, accountId } });
  if (!concept?.handle) throw new Error("Your saved concept was not found.");
  const profile = { displayName: "", specialty: concept.specialty, city: "", country: countryLabel(concept.homeCountry), image: "" };
  const { createDraftFromHandle, getDraft } = await import("@/lib/claim");
  const earlier = account.claimDraftId ? await getDraft(account.claimDraftId).catch(() => null) : null;
  if (earlier && earlier.stage !== "published") return { draftId: earlier.id, profile };
  const draft = await createDraftFromHandle(concept.handle, "MARKETING_INFLUENCER", concept.platform.toLowerCase(), "marketing_global");
  await prisma.marketingAccount.update({ where: { id: account.id }, data: { claimDraftId: draft.id, claimSlug: draft.slug, finishStartedAt: new Date() } });
  await recordMarketingEvent("global", "finish_started", { dedupeKey: `finish:${account.id}` });
  return { draftId: draft.id, profile };
}
