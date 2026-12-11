/**
 * Database side of the influencer collaboration page (/collab-ideas). Writes only marketing tables;
 * the one exception is "Finish signup", which opens the existing claim flow as the Card page does.
 */
import { prisma } from "@/lib/db";
import { resolveCountry } from "@/lib/countries";
import { hashEmail, issueChallenge, looksLikeEmail, normalizeEmail, redeemChallenge } from "@/lib/marketing/codes";
import { possibleCollaborations, visitorAsMember, type MarketingVisitor, type PossibleCollaborations } from "@/lib/marketing/demo";
import { activeDemoProfiles, marketingPairReport } from "@/lib/marketing/demo-store";
import { MAX_IDEAS_PER_IP_HOUR, orderByIds, PARTNERS_PER_KIND, type IdeasInput } from "@/lib/marketing/ideas";
import { accountClockFor, addDays } from "@/lib/marketing/lifecycle";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { appOrigin, emailVars, mainUserExists, newSession, recordMarketingEvent, sendMarketingEmail, startFinishSignup } from "@/lib/marketing/store";
import { pairFit, type OpportunityReport } from "@/lib/pairing-groups";
import { specialtyLabel } from "@/lib/seed-data";

type IntakeRow = NonNullable<Awaited<ReturnType<typeof prisma.marketingInfluencerIntake.findUnique>>>;

export function visitorFor(intake: Pick<IntakeRow, "id" | "handle" | "platform" | "specialty" | "country" | "city">): MarketingVisitor {
  return {
    key: intake.id,
    kind: "influencer",
    displayName: `@${intake.handle}`,
    specialties: [intake.specialty],
    country: intake.country,
    city: intake.city,
    socials: [{ platform: intake.platform as "INSTAGRAM", followers: 0 }],
  };
}

/** Builds the result for a new visit and keeps which partners were shown. Rate-limited per network. */
export async function createIdeasIntake(
  input: IdeasInput & { guestKeyHash: string; ipHash: string; source?: string; campaign?: string; medium?: string },
  now = new Date(),
) {
  const recent = await prisma.marketingInfluencerIntake.count({
    where: { ipHash: input.ipHash, createdAt: { gte: new Date(now.getTime() - 3_600_000) } },
  });
  if (input.ipHash && recent >= MAX_IDEAS_PER_IP_HOUR) throw new Error("Too many searches from this network. Try again in an hour.");
  const settings = await getIntakeSettings();
  const draft = { id: "new", handle: input.handle, platform: input.platform, specialty: input.specialty, country: input.country, city: input.city };
  const result = possibleCollaborations(visitorFor(draft), await activeDemoProfiles(), { limit: PARTNERS_PER_KIND });
  const row = await prisma.marketingInfluencerIntake.create({
    data: {
      guestKeyHash: input.guestKeyHash,
      ipHash: input.ipHash,
      platform: input.platform,
      handle: input.handle,
      specialty: input.specialty,
      country: input.country,
      city: input.city,
      partnerIds: [...result.businesses, ...result.influencers].map((partner) => partner.id),
      expiresAt: addDays(now, settings.guestDraftDays),
      source: (input.source ?? "").slice(0, 80),
      campaign: (input.campaign ?? "").slice(0, 80),
      medium: (input.medium ?? "").slice(0, 80),
    },
  });
  await recordMarketingEvent("influencer", "ideas_viewed", { source: row.source, campaign: row.campaign, medium: row.medium });
  return row;
}

/**
 * The intake, only for its owner: the browser that made it while it is a guest result, or the signed-in
 * marketing account once saved. An unsaved result past its expiry is gone.
 */
export async function intakeForOwner(id: string, owner: { guestKeyHash: string; accountId: string | null }, now = new Date()) {
  if (!id) return null;
  const row = await prisma.marketingInfluencerIntake.findUnique({ where: { id } });
  if (!row) return null;
  if (row.accountId) return row.accountId === owner.accountId ? row : null;
  if (row.guestKeyHash !== owner.guestKeyHash) return null;
  return row.expiresAt.getTime() > now.getTime() ? row : null;
}

export type MemberMatch = { slug: string; displayName: string; field: string; place: string; image: string; score: number; reasons: string[] };

/**
 * Real members open to collaborations, for a verified visitor only: from the public directory (its own
 * visibility rules), scored by the main engine's pairFit, which drops anyone not open to collaborations.
 */
export async function memberMatchesFor(intake: IntakeRow, limit = 3): Promise<MemberMatch[]> {
  if (!intake.accountId) return [];
  const { listDirectoryCreators } = await import("@/lib/directory");
  const creators = await listDirectoryCreators().catch(() => []);
  const me = visitorAsMember(visitorFor(intake));
  return creators
    .map((creator) => ({ creator, fit: pairFit(me, creator) }))
    .filter((row) => row.fit && row.fit.score >= 30)
    .sort((a, b) => b.fit!.score - a.fit!.score)
    .slice(0, limit)
    .map(({ creator, fit }) => ({
      slug: creator.slug,
      displayName: creator.displayName,
      field: specialtyLabel(creator.specialties[0] ?? ""),
      place: [creator.locationCity, creator.locationCountry].filter(Boolean).join(", "),
      image: creator.image,
      score: fit!.score,
      reasons: fit!.reasons.slice(0, 2),
    }));
}

/** The partners shown on this intake, in the order first shown, plus the AI text for the top creator pairing. */
export async function ideasResult(intake: IntakeRow): Promise<{ result: PossibleCollaborations; report: OpportunityReport | null }> {
  const visitor = visitorFor(intake);
  const all = possibleCollaborations(visitor, await activeDemoProfiles(), { limit: 200 });
  const result = {
    ...all,
    businesses: orderByIds(all.businesses, intake.partnerIds).slice(0, PARTNERS_PER_KIND),
    influencers: orderByIds(all.influencers, intake.partnerIds).slice(0, PARTNERS_PER_KIND),
  };
  let report = (intake.report as OpportunityReport | null) ?? null;
  const top = result.influencers[0];
  if (!report && top) {
    report = await marketingPairReport(visitor, top.id, { funnel: "influencer", useAi: true }).catch(() => null);
    if (report) await prisma.marketingInfluencerIntake.update({ where: { id: intake.id }, data: { report: report as object } }).catch(() => undefined);
  }
  return { result, report };
}

function ideasUrl(id: string) {
  return `${appOrigin()}/collab-ideas?r=${id}`;
}

/** Sends the code that saves these ideas. */
export async function sendIdeasSaveCode(input: { intakeId: string; email: string; guestKeyHash: string }) {
  if (!looksLikeEmail(input.email)) return { ok: false as const, message: "Enter a valid email address." };
  const intake = await intakeForOwner(input.intakeId, { guestKeyHash: input.guestKeyHash, accountId: null });
  if (!intake) return { ok: false as const, message: "These ideas have expired. Search again." };
  const issued = await issueChallenge({ purpose: "ideas_save", subjectId: intake.id, email: input.email, guestKeyHash: input.guestKeyHash });
  if (!issued) return { ok: false as const, message: "Too many codes asked for. Wait 15 minutes and try again." };
  const sent = await sendMarketingEmail(normalizeEmail(input.email), "code", emailVars({ verification_code: issued.code, card_url: ideasUrl(intake.id) }));
  if (!sent.ok) return { ok: false as const, message: "We could not send the email right now. Try again shortly." };
  await recordMarketingEvent("influencer", "code_sent", { dedupeKey: null });
  return { ok: true as const };
}

export type IdeasSaveResult = { ok: true; token: string; expiresAt: Date; intakeId: string } | { ok: false; message: string; member?: boolean };

/**
 * The code saves the ideas to a temporary account: a new one, or the email's existing one (for example
 * from the Card page). No Card is made; "Create my Card" is a separate choice. An email that already has
 * a member account gets no temporary account.
 */
export async function saveIdeasWithCode(input: { intakeId: string; code: string; guestKeyHash: string }): Promise<IdeasSaveResult> {
  const intake = await intakeForOwner(input.intakeId, { guestKeyHash: input.guestKeyHash, accountId: null });
  if (!intake) return { ok: false, message: "These ideas have expired. Search again." };
  const redeemed = await redeemChallenge({ purpose: "ideas_save", subjectId: intake.id, code: input.code, guestKeyHash: input.guestKeyHash });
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
        displayName: `@${intake.handle}`,
        ...accountClockFor(new Date(), settings),
        source: intake.source,
        campaign: intake.campaign,
        medium: intake.medium,
      },
    }));
  await prisma.marketingInfluencerIntake.update({ where: { id: intake.id }, data: { accountId: account.id, savedAt: new Date() } });
  await recordMarketingEvent("influencer", "ideas_saved", { dedupeKey: `ideas_saved:${intake.id}`, source: intake.source, campaign: intake.campaign, medium: intake.medium });
  await sendMarketingEmail(
    email,
    "ideas_saved",
    emailVars({ card_url: ideasUrl(intake.id), end_date: account.endsAt.toISOString().slice(0, 10), finish_url: ideasUrl(intake.id) }),
  ).catch(() => undefined);
  const session = await newSession(account.id, account.deleteAfter);
  return { ok: true, ...session, intakeId: intake.id };
}

/** Return visit: a sign-in code, sent only if the email has saved ideas, with the same answer either way. */
export async function sendIdeasReturnCode(input: { email: string; guestKeyHash: string }) {
  if (!looksLikeEmail(input.email)) return { ok: false as const, message: "Enter a valid email address." };
  const email = normalizeEmail(input.email);
  const emailHash = hashEmail(email);
  const account = await prisma.marketingAccount.findUnique({ where: { emailHash }, select: { id: true, ideas: { select: { id: true }, take: 1 } } });
  if (!account?.ideas.length) return { ok: true as const };
  const issued = await issueChallenge({ purpose: "ideas_return", subjectId: emailHash, email, guestKeyHash: input.guestKeyHash });
  if (!issued) return { ok: false as const, message: "Too many codes asked for. Wait 15 minutes and try again." };
  await sendMarketingEmail(email, "code", emailVars({ verification_code: issued.code, card_url: `${appOrigin()}/collab-ideas` }));
  return { ok: true as const };
}

export async function signInForIdeas(input: { email: string; code: string; guestKeyHash: string }): Promise<IdeasSaveResult> {
  if (!looksLikeEmail(input.email)) return { ok: false, message: "Enter a valid email address." };
  const emailHash = hashEmail(input.email);
  const redeemed = await redeemChallenge({ purpose: "ideas_return", subjectId: emailHash, code: input.code, guestKeyHash: input.guestKeyHash });
  if (!redeemed.ok) return { ok: false, message: redeemed.message };
  const account = await prisma.marketingAccount.findUnique({
    where: { emailHash },
    include: { ideas: { orderBy: { savedAt: "desc" }, take: 1, select: { id: true } } },
  });
  if (!account?.ideas.length) return { ok: false, message: "We could not find saved ideas for this email." };
  const session = await newSession(account.id, account.deleteAfter);
  return { ok: true, ...session, intakeId: account.ideas[0]!.id };
}

/**
 * "Finish signup": opens the existing influencer signup, prefilled from the saved handle and specialty.
 * A person who also saved a Card continues from that Card instead, so it carries over.
 */
export async function startIdeasSignup(accountId: string, intakeId: string) {
  const account = await prisma.marketingAccount.findUnique({ where: { id: accountId }, include: { card: true } });
  if (!account) throw new Error("Your saved ideas were not found.");
  if (account.card) {
    const started = await startFinishSignup(account.id);
    const card = started.card;
    return {
      draftId: started.draftId,
      profile: { displayName: card.displayName, specialty: card.specialty, city: card.locationCity, country: card.locationCountry, image: card.avatarUrl },
    };
  }
  const intake = await prisma.marketingInfluencerIntake.findFirst({ where: { id: intakeId, accountId } });
  if (!intake) throw new Error("Your saved ideas were not found.");
  const profile = { displayName: "", specialty: intake.specialty, city: intake.city, country: resolveCountry(intake.country)?.name ?? "", image: "" };
  const { createDraftFromHandle, getDraft } = await import("@/lib/claim");
  const earlier = account.claimDraftId ? await getDraft(account.claimDraftId).catch(() => null) : null;
  if (earlier && earlier.stage !== "published") return { draftId: earlier.id, profile };
  const draft = await createDraftFromHandle(intake.handle, "MARKETING_INFLUENCER", intake.platform.toLowerCase(), "marketing_influencer");
  await prisma.marketingAccount.update({ where: { id: account.id }, data: { claimDraftId: draft.id, claimSlug: draft.slug, finishStartedAt: new Date() } });
  await recordMarketingEvent("influencer", "finish_started", { dedupeKey: `finish:${account.id}` });
  return { draftId: draft.id, profile };
}
