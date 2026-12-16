/**
 * The marketing store: temporary Cards and accounts made on the marketing pages.
 *
 * These rows live in their own tables. Nothing here writes to a main table, except when a person
 * finishes signup: then the existing claim flow creates their member account and Card, and
 * moveToMainAccount carries the short link over and deletes the marketing rows.
 */
import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { issueChallenge, hashEmail, looksLikeEmail, normalizeEmail, redeemChallenge } from "@/lib/marketing/codes";
import {
  accountAction,
  accountClockFor,
  addDays,
  cardNameCandidates,
  dueReminder,
  reminderAllowed,
} from "@/lib/marketing/lifecycle";
import { renderMarketingEmail, type MarketingEmailVars } from "@/lib/marketing/emails";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { unsubscribeToken } from "@/lib/marketing/unsubscribe";
import { attributionFor, currentLandingPageId, currentTouch } from "@/lib/marketing/traffic-store";

export const MARKETING_SESSION_COOKIE = "influrios_marketing";
export const MARKETING_SESSION_DAYS = 30;
/** Drafts one network address may start in an hour. */
export const MAX_DRAFTS_PER_IP_HOUR = 20;

export const CARD_PLATFORMS = ["INSTAGRAM", "TIKTOK", "YOUTUBE", "X", "FACEBOOK"] as const;
export type CardPlatform = (typeof CARD_PLATFORMS)[number];

export function hashGuestKey(raw: string) {
  return raw ? createHash("sha256").update(`marketing-guest:${raw}`).digest("hex") : "";
}

export function hashIp(ip: string) {
  return ip ? createHash("sha256").update(`marketing-ip:${ip}`).digest("hex") : "";
}

export function hashSessionToken(token: string) {
  return createHash("sha256").update(`marketing-session:${token}`).digest("hex");
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** A name is free only if no main Card, claim draft, short link, alias, Card campaign link, reserved word or marketing Card uses it. */
export async function cardNameTaken(name: string) {
  const { isReservedSlug } = await import("@/lib/short-link");
  if (isReservedSlug(name)) return true;
  const [reserved, link, alias, creator, session, card, campaign] = await Promise.all([
    prisma.reservedSlug.findUnique({ where: { slug: name }, select: { slug: true } }),
    prisma.shortLink.findUnique({ where: { slug: name }, select: { id: true } }),
    prisma.shortLinkAlias.findUnique({ where: { slug: name }, select: { id: true } }),
    prisma.creator.findUnique({ where: { slug: name }, select: { id: true } }),
    prisma.onboardingSession.findUnique({ where: { draftSlug: name }, select: { id: true } }),
    prisma.marketingCard.findUnique({ where: { name }, select: { id: true } }),
    prisma.campaignLink.findUnique({ where: { code: name }, select: { id: true } }),
  ]);
  return Boolean(reserved || link || alias || creator || session || card || campaign);
}

export async function allocateCardName(handle: string): Promise<string> {
  for (const name of cardNameCandidates(handle)) {
    if (!(await cardNameTaken(name))) return name;
  }
  const fallback = `card-${randomBytes(4).toString("hex")}`;
  return fallback;
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

export type CardDraftInput = {
  displayName: string;
  platform: string;
  handle: string;
  specialty: string;
  locationCity: string;
  locationCountry: string;
  avatarUrl: string;
  source: string;
  campaign: string;
  medium: string;
  /** Set only by "Connect Instagram, TikTok or YouTube". */
  followers?: number;
  socialConnected?: boolean;
};

export async function createCardDraft(input: CardDraftInput & { guestKeyHash: string; ipHash: string }) {
  if (!input.guestKeyHash) throw new Error("Turn on cookies to build your Card.");
  const since = new Date(Date.now() - 3600_000);
  if (input.ipHash) {
    const recent = await prisma.marketingCardDraft.count({ where: { ipHash: input.ipHash, createdAt: { gte: since } } });
    if (recent >= MAX_DRAFTS_PER_IP_HOUR) throw new Error("Too many Cards from this connection. Try again in an hour.");
  }
  const settings = await getIntakeSettings();
  return prisma.marketingCardDraft.create({
    data: {
      guestKeyHash: input.guestKeyHash,
      ipHash: input.ipHash,
      displayName: input.displayName.slice(0, 80),
      platform: input.platform,
      handle: input.handle.slice(0, 60),
      avatarUrl: input.avatarUrl.slice(0, 500),
      specialty: input.specialty.slice(0, 60),
      locationCity: input.locationCity.slice(0, 80),
      locationCountry: input.locationCountry.slice(0, 80),
      ...(await attributionFor(input)),
      followers: Math.max(0, Math.round(input.followers ?? 0)),
      socialConnected: input.socialConnected ?? false,
      expiresAt: addDays(new Date(), settings.guestDraftDays),
    },
  });
}

/** Only the browser that made a draft can read it, and only before it expires. */
export async function getGuestDraft(id: string, guestKeyHash: string) {
  if (!id || !guestKeyHash) return null;
  const draft = await prisma.marketingCardDraft.findUnique({ where: { id } });
  if (!draft || draft.guestKeyHash !== guestKeyHash || draft.expiresAt.getTime() <= Date.now()) return null;
  return draft;
}

// ---------------------------------------------------------------------------
// Email codes
// ---------------------------------------------------------------------------

export function appOrigin() {
  const env = (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "").trim().replace(/\/$/, "");
  return env || "http://localhost:3000";
}

function appHosts() {
  try {
    return [new URL(appOrigin()).hostname];
  } catch {
    return ["localhost"];
  }
}

async function shortHost() {
  const { primaryShortHost } = await import("@/lib/short-link");
  return primaryShortHost().catch(() => "inflr.me");
}

export async function cardLinkFor(name: string) {
  return `https://${await shortHost()}/${name}`;
}

export function emailVars(input: Partial<MarketingEmailVars>): MarketingEmailVars {
  const origin = appOrigin();
  return {
    first_name: "",
    card_url: `${origin}/get-your-card`,
    card_link: "",
    finish_url: `${origin}/get-your-card?step=return`,
    end_date: "",
    delete_date: "",
    offer_code: "",
    unsubscribe_url: `${origin}/get-your-card?step=return`,
    support_url: `${origin}/support`,
    ...input,
  };
}

export async function sendMarketingEmail(to: string, key: string, vars: MarketingEmailVars) {
  const rendered = renderMarketingEmail(key, vars, appHosts());
  const { sendMail } = await import("@/lib/mail");
  return sendMail({ to, subject: rendered.subject, text: rendered.text, html: rendered.html });
}

/** Sends a code to save a draft. The same words whatever happens, apart from limits and bad input. */
export async function sendSaveCode(input: { draftId: string; email: string; guestKeyHash: string }) {
  if (!looksLikeEmail(input.email)) return { ok: false as const, message: "Enter a valid email address." };
  const draft = await getGuestDraft(input.draftId, input.guestKeyHash);
  if (!draft) return { ok: false as const, message: "This Card preview has expired. Start again." };
  const issued = await issueChallenge({
    purpose: "card_save",
    subjectId: draft.id,
    email: input.email,
    guestKeyHash: input.guestKeyHash,
  });
  if (!issued) return { ok: false as const, message: "Too many codes asked for. Wait 15 minutes and try again." };
  const sent = await sendMarketingEmail(normalizeEmail(input.email), "code", emailVars({ verification_code: issued.code }));
  if (!sent.ok) return { ok: false as const, message: "We could not send the email right now. Try again shortly." };
  await recordMarketingEvent("card", "code_sent", { dedupeKey: null });
  return { ok: true as const };
}

/** Sends a sign-in code for the return page. It never says whether the email has a temporary account. */
export async function sendReturnCode(input: { email: string; guestKeyHash: string }) {
  if (!looksLikeEmail(input.email)) return { ok: false as const, message: "Enter a valid email address." };
  const email = normalizeEmail(input.email);
  const emailHash = hashEmail(email);
  const account = await prisma.marketingAccount.findUnique({ where: { emailHash }, select: { id: true } });
  if (!account) return { ok: true as const };
  const issued = await issueChallenge({ purpose: "card_return", subjectId: emailHash, email, guestKeyHash: input.guestKeyHash });
  if (!issued) return { ok: false as const, message: "Too many codes asked for. Wait 15 minutes and try again." };
  await sendMarketingEmail(email, "code", emailVars({ verification_code: issued.code }));
  return { ok: true as const };
}

// ---------------------------------------------------------------------------
// Accounts and sessions
// ---------------------------------------------------------------------------

export async function newSession(accountId: string, deleteAfter: Date) {
  const token = randomBytes(32).toString("base64url");
  const cap = addDays(new Date(), MARKETING_SESSION_DAYS);
  const expiresAt = cap.getTime() < deleteAfter.getTime() ? cap : deleteAfter;
  await prisma.marketingSession.create({ data: { accountId, tokenHash: hashSessionToken(token), expiresAt } });
  return { token, expiresAt };
}

export async function mainUserExists(email: string) {
  const user = await prisma.user.findUnique({ where: { email: normalizeEmail(email) }, select: { id: true } });
  return Boolean(user);
}

export type SaveResult =
  | { ok: true; token: string; expiresAt: Date; name: string }
  | { ok: false; message: string; member?: boolean };

/**
 * Redeems the save code and turns the draft into a temporary account with a live Card and short link.
 * An email that already has a temporary account signs in to it; an email that already has a member
 * account gets no temporary account.
 */
export async function saveDraftWithCode(input: { draftId: string; code: string; guestKeyHash: string }): Promise<SaveResult> {
  const draft = await getGuestDraft(input.draftId, input.guestKeyHash);
  if (!draft) return { ok: false, message: "This Card preview has expired. Start again." };
  const redeemed = await redeemChallenge({
    purpose: "card_save",
    subjectId: draft.id,
    code: input.code,
    guestKeyHash: input.guestKeyHash,
  });
  if (!redeemed.ok) return { ok: false, message: redeemed.message };
  const email = normalizeEmail(redeemed.email);
  if (await mainUserExists(email)) {
    return { ok: false, member: true, message: "This email already has an Influrios account. Sign in to it to edit your Card." };
  }
  const emailHash = hashEmail(email);
  const existing = await prisma.marketingAccount.findUnique({ where: { emailHash }, include: { card: true } });
  if (existing?.card) {
    await prisma.marketingCardDraft.update({ where: { id: draft.id }, data: { accountId: existing.id } });
    const session = await newSession(existing.id, existing.deleteAfter);
    return { ok: true, ...session, name: existing.card.name };
  }
  const settings = await getIntakeSettings();
  const clock = accountClockFor(new Date(), settings);
  const name = await allocateCardName(draft.handle);
  const account = await prisma.$transaction(async (tx) => {
    const row =
      existing ??
      (await tx.marketingAccount.create({
        data: {
          kind: "influencer",
          email,
          emailHash,
          displayName: draft.displayName,
          ...clock,
          source: draft.source,
          campaign: draft.campaign,
          medium: draft.medium,
        },
      }));
    const card = await tx.marketingCard.create({
      data: {
        accountId: row.id,
        name,
        displayName: draft.displayName,
        platform: draft.platform,
        handle: draft.handle,
        avatarUrl: draft.avatarUrl,
        specialty: draft.specialty,
        locationCity: draft.locationCity,
        locationCountry: draft.locationCountry,
        followers: draft.followers,
        socialConnected: draft.socialConnected,
      },
    });
    await tx.marketingShortLink.create({ data: { cardId: card.id, slug: name } });
    await tx.marketingCardDraft.update({ where: { id: draft.id }, data: { accountId: row.id } });
    return row;
  });
  await recordMarketingEvent("card", "saved", { dedupeKey: `saved:${account.id}`, source: draft.source, campaign: draft.campaign, medium: draft.medium });
  await sendReminderNow(account.id).catch(() => undefined);
  const session = await newSession(account.id, account.deleteAfter);
  return { ok: true, ...session, name };
}

export async function signInWithReturnCode(input: { email: string; code: string; guestKeyHash: string }): Promise<SaveResult> {
  if (!looksLikeEmail(input.email)) return { ok: false, message: "Enter a valid email address." };
  const emailHash = hashEmail(input.email);
  const redeemed = await redeemChallenge({ purpose: "card_return", subjectId: emailHash, code: input.code, guestKeyHash: input.guestKeyHash });
  if (!redeemed.ok) return { ok: false, message: redeemed.message };
  const account = await prisma.marketingAccount.findUnique({ where: { emailHash }, include: { card: true } });
  if (!account?.card) return { ok: false, message: "We could not find a temporary Card for this email." };
  const session = await newSession(account.id, account.deleteAfter);
  return { ok: true, ...session, name: account.card.name };
}

export async function accountForSessionToken(token: string | undefined | null) {
  if (!token) return null;
  const session = await prisma.marketingSession.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { account: { include: { card: { include: { shortLink: true } } } } },
  });
  if (!session || session.expiresAt.getTime() <= Date.now()) return null;
  await prisma.marketingAccount.update({ where: { id: session.accountId }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  return session.account;
}

export async function endSession(token: string | undefined | null) {
  if (!token) return;
  await prisma.marketingSession.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
}

// ---------------------------------------------------------------------------
// Public Card and short link
// ---------------------------------------------------------------------------

export type PublicCardState =
  | { state: "live" | "unavailable"; card: NonNullable<Awaited<ReturnType<typeof findCard>>> }
  | { state: "moved"; slug: string }
  | { state: "missing" };

async function findCard(name: string) {
  return prisma.marketingCard.findUnique({ where: { name }, include: { account: true } });
}

/** What /card-preview shows for a name. A Card whose owner finished signup forwards to the member Card. */
export async function publicCardState(name: string): Promise<PublicCardState> {
  const clean = name.trim().toLowerCase();
  if (!clean) return { state: "missing" };
  let card = await findCard(clean);
  if (card) {
    await reconcileAccount(card.account.id).catch(() => undefined);
    card = await findCard(clean);
  }
  if (!card) {
    // After the move, the main short link with the same name points at the member Card.
    const direct = await prisma.shortLink.findUnique({ where: { slug: clean }, select: { destination: true, status: true } });
    const alias = direct
      ? null
      : await prisma.shortLinkAlias.findUnique({ where: { slug: clean }, select: { shortLink: { select: { destination: true, status: true } } } });
    const link = direct ?? alias?.shortLink ?? null;
    const slug = link?.status === "active" ? link.destination.match(/^\/c\/([^/?#]+)$/)?.[1] : null;
    return slug ? { state: "moved", slug } : { state: "missing" };
  }
  return { state: card.status === "live" && card.account.stage === "temporary" ? "live" : "unavailable", card };
}

/**
 * Fallback for the INFLR.me resolver, used only when no main link matched. Returns where to send the
 * visitor, or null.
 */
export async function marketingShortLinkTarget(slug: string, origin: string): Promise<string | null> {
  const link = await prisma.marketingShortLink.findUnique({ where: { slug }, select: { id: true } }).catch(() => null);
  if (!link) return null;
  await prisma.marketingShortLink.update({ where: { id: link.id }, data: { visits: { increment: 1 } } }).catch(() => undefined);
  return `${origin.replace(/\/$/, "")}/card-preview?name=${encodeURIComponent(slug)}`;
}

// ---------------------------------------------------------------------------
// Finish signup and the move to a main account
// ---------------------------------------------------------------------------

/** Opens the existing claim flow for this temporary Card. The caller sets the claim cookie and redirects. */
export async function startFinishSignup(accountId: string) {
  const account = await prisma.marketingAccount.findUnique({ where: { id: accountId }, include: { card: true } });
  if (!account?.card) throw new Error("Your temporary Card was not found.");
  const { createDraftFromHandle, getDraft } = await import("@/lib/claim");
  // A second click reopens the same signup draft instead of starting another one.
  const earlier = account.claimDraftId ? await getDraft(account.claimDraftId).catch(() => null) : null;
  if (earlier && earlier.stage !== "published") return { draftId: earlier.id, card: account.card };
  const draft = await createDraftFromHandle(account.card.handle, "MARKETING_CARD", account.card.platform.toLowerCase(), "marketing_card");
  await prisma.marketingAccount.update({
    where: { id: account.id },
    data: { claimDraftId: draft.id, claimSlug: draft.slug, finishStartedAt: new Date() },
  });
  await recordMarketingEvent("card", "finish_started", { dedupeKey: `finish:${account.id}` });
  return { draftId: draft.id, card: account.card };
}

/**
 * Fills in the email the person already verified on a marketing page, so the signup form does not ask
 * for it again. Only an empty email is filled: anything the person typed on the signup page stays.
 */
export async function prefillClaimEmail(draftId: string, email: string) {
  if (!draftId || !looksLikeEmail(email)) return;
  await prisma.onboardingSession.updateMany({ where: { id: draftId, email: null }, data: { email: normalizeEmail(email) } });
}

/** The member Card that now belongs to this person, once it is published. */
async function publishedMemberCreator(account: { email: string; claimSlug: string }) {
  const user = await prisma.user.findUnique({ where: { email: account.email }, select: { id: true } });
  if (!user) return { user: null, creator: null };
  const creator = await prisma.creator.findFirst({
    where: { userId: user.id, card: { published: true } },
    select: { id: true, slug: true, shortLinks: { where: { status: { not: "archived" } }, select: { id: true }, take: 1 } },
  });
  return { user, creator };
}

/**
 * Moves a temporary account to its member account once the member Card is published: the same short
 * link name now points at the member Card, then every marketing row for the account is deleted. Until the
 * member Card is published, the temporary Card stays as it is (reminders already stop once the email
 * belongs to a member).
 */
export async function reconcileAccount(accountId: string): Promise<"none" | "moved"> {
  const account = await prisma.marketingAccount.findUnique({
    where: { id: accountId },
    include: {
      card: { include: { shortLink: true } },
      reviewRequests: { where: { status: { in: [...OPEN_REVIEW_STATUSES] } }, select: { id: true }, take: 1 },
      ideas: { select: { id: true }, take: 1 },
      concepts: { select: { id: true }, take: 1 },
    },
  });
  if (!account) return "none";
  const funnel = completedFunnel(account);
  if (!account.card) {
    // No temporary Card to carry over (ideas, brief or global concept only): the account closes as soon as
    // the email has a member account, whichever signup made it. A business brief still waiting for the
    // team's review stays until the review is closed, so the request is not lost.
    if (!(await mainUserExists(account.email))) return "none";
    if (account.reviewRequests.length) return "none";
    await prisma.$transaction(async (tx) => {
      await purgeAccountLeftovers(tx, account);
      await tx.marketingAccount.delete({ where: { id: account.id } });
    });
    await recordMarketingEvent(funnel, "completed", { dedupeKey: `completed:${account.id}`, source: account.source, campaign: account.campaign, medium: account.medium });
    return "moved";
  }
  const { creator } = await publishedMemberCreator(account);
  if (!creator) return "none";
  const name = account.card?.shortLink?.slug ?? "";
  await prisma.$transaction(async (tx) => {
    if (name) {
      const [clash, aliasClash] = await Promise.all([
        tx.shortLink.findUnique({ where: { slug: name }, select: { id: true } }),
        tx.shortLinkAlias.findUnique({ where: { slug: name }, select: { id: true } }),
      ]);
      if (!clash && !aliasClash) {
        const current = creator.shortLinks[0];
        if (current) {
          // The member Card already has its own link: the old name becomes an alias that redirects to it.
          await tx.shortLinkAlias.create({ data: { shortLinkId: current.id, slug: name, redirect: true } });
        } else {
          await tx.shortLink.create({
            data: {
              creatorId: creator.id,
              slug: name,
              destinationKind: "profile",
              destination: `/c/${creator.slug}`,
              status: "active",
            },
          });
        }
      }
    }
    await purgeAccountLeftovers(tx, account);
    await tx.marketingAccount.delete({ where: { id: account.id } });
  });
  await recordMarketingEvent(funnel, "completed", { dedupeKey: `completed:${account.id}`, source: account.source, campaign: account.campaign, medium: account.medium });
  return "moved";
}

/**
 * Called by the signup flows right after an email is verified or a member Card is published, so the
 * temporary account moves at once instead of at the next hourly sweep. Best effort: the sweep still
 * catches anything this misses.
 */
export async function closeMarketingAccountForEmail(email: string | null | undefined) {
  if (!email || !looksLikeEmail(email)) return "none" as const;
  const account = await prisma.marketingAccount.findUnique({ where: { emailHash: hashEmail(email) }, select: { id: true } });
  if (!account) return "none" as const;
  return reconcileAccount(account.id);
}

/** Review requests the team has not finished: new or in review. */
export const OPEN_REVIEW_STATUSES = ["new", "in_review"] as const;

/** Which funnel an account came from, for the "completed" and "deleted" events. */
export function completedFunnel(account: {
  kind: string;
  card?: unknown;
  ideas?: unknown[];
  concepts?: unknown[];
}): "card" | "influencer" | "business" | "global" {
  if (account.card) return "card";
  if (account.kind === "business") return "business";
  if (account.concepts?.length && !account.ideas?.length) return "global";
  return account.ideas?.length ? "influencer" : "card";
}

type PurgeClient = Pick<typeof prisma, "marketingCardDraft" | "marketingCode">;

/**
 * Rows that point at the account loosely and would otherwise outlive it until their own expiry: Card
 * drafts (their account link is set to null on delete) and email codes for the address.
 */
export async function purgeAccountLeftovers(tx: PurgeClient, account: { id: string; emailHash: string }) {
  await tx.marketingCardDraft.deleteMany({ where: { accountId: account.id } });
  await tx.marketingCode.deleteMany({ where: { emailHash: account.emailHash } });
}

// ---------------------------------------------------------------------------
// Reminders and the sweep
// ---------------------------------------------------------------------------

function day(value: Date) {
  return value.toISOString().slice(0, 10);
}

/** Sends the one reminder due for this account, if any. Idempotent per account and email. */
export async function sendReminderNow(accountId: string, now = new Date()) {
  const account = await prisma.marketingAccount.findUnique({
    where: { id: accountId },
    include: { card: true, emailSends: { orderBy: { createdAt: "desc" } } },
  });
  if (!account?.card) return null;
  // A member with this email gets no temporary account emails.
  if (await mainUserExists(account.email)) return null;
  const sentKeys = new Set(account.emailSends.map((row) => row.emailKey));
  const lastSent = account.emailSends.find((row) => row.status === "sent")?.createdAt ?? null;
  const { send, skip } = dueReminder(account, { sentKeys, lastSentAt: lastSent, now });
  for (const step of skip) {
    await prisma.marketingEmailSend
      .create({ data: { accountId: account.id, emailKey: step.key, status: "skipped", detail: "a later email was due" } })
      .catch(() => undefined);
  }
  if (!send) return null;
  const settings = await getIntakeSettings();
  const preference = await prisma.marketingEmailPreference.findUnique({ where: { emailHash: account.emailHash } });
  if (!reminderAllowed(send, { optedOut: preference?.reminders === false, paused: settings.remindersPaused })) {
    if (settings.remindersPaused) return null;
    await prisma.marketingEmailSend
      .create({ data: { accountId: account.id, emailKey: send.key, status: "skipped", detail: "opted out" } })
      .catch(() => undefined);
    return null;
  }
  // Claim the key first so two sweeps never send the same email twice.
  const claimed = await prisma.marketingEmailSend
    .create({ data: { accountId: account.id, emailKey: send.key, status: "sent" } })
    .catch(() => null);
  if (!claimed) return null;
  const origin = appOrigin();
  const result = await sendMarketingEmail(
    account.email,
    send.key,
    emailVars({
      first_name: account.displayName.split(/\s+/)[0] ?? "",
      card_link: await cardLinkFor(account.card.name),
      card_url: `${origin}/card-preview?name=${account.card.name}`,
      end_date: day(account.endsAt),
      delete_date: day(account.deleteAfter),
      offer_code: send.kind === "nudge" ? settings.reminderOfferCode : "",
      unsubscribe_url: `${origin}/get-your-card?step=unsubscribe&t=${unsubscribeToken(account.emailHash)}`,
    }),
  ).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : "send failed" }));
  if (!result.ok) {
    // Free the key so the next sweep tries again; a later email due by then replaces it.
    await prisma.marketingEmailSend.delete({ where: { id: claimed.id } }).catch(() => undefined);
    await recordMarketingEvent("card", "email_failed", { dedupeKey: null });
    return null;
  }
  return send.key;
}

export type SweepReport = { drafts: number; codes: number; sessions: number; moved: number; disabled: number; deleted: number; emails: number };

/** Hourly sweep: clean up drafts and codes, move finished signups, disable at the end date, delete after recovery, send reminders. */
export async function runMarketingSweep(now = new Date()): Promise<SweepReport> {
  const report: SweepReport = { drafts: 0, codes: 0, sessions: 0, moved: 0, disabled: 0, deleted: 0, emails: 0 };
  report.drafts = (await prisma.marketingCardDraft.deleteMany({ where: { expiresAt: { lte: now } } })).count;
  // Unsaved collaboration results expire like Card drafts; saved ones go with their account.
  report.drafts += (await prisma.marketingInfluencerIntake.deleteMany({ where: { accountId: null, expiresAt: { lte: now } } })).count;
  report.drafts += (await prisma.marketingBusinessDraft.deleteMany({ where: { accountId: null, expiresAt: { lte: now } } })).count;
  report.drafts += (await prisma.marketingGlobalConcept.deleteMany({ where: { accountId: null, expiresAt: { lte: now } } })).count;
  await prisma.marketingSocialAttempt.deleteMany({ where: { createdAt: { lte: new Date(now.getTime() - 3_600_000) } } });
  report.codes = (await prisma.marketingCode.deleteMany({ where: { expiresAt: { lte: addDays(now, -1) } } })).count;
  report.sessions = (await prisma.marketingSession.deleteMany({ where: { expiresAt: { lte: now } } })).count;
  const accounts = await prisma.marketingAccount.findMany({ select: { id: true }, orderBy: { createdAt: "asc" }, take: 2000 });
  for (const { id } of accounts) {
    if ((await reconcileAccount(id).catch(() => "none")) === "moved") {
      report.moved += 1;
      continue;
    }
    const account = await prisma.marketingAccount.findUnique({ where: { id } });
    if (!account) continue;
    const action = accountAction(account, now);
    if (action === "delete") {
      await deleteMarketingAccount(id).catch(() => undefined);
      await recordMarketingEvent("card", "deleted", { dedupeKey: `deleted:${id}` });
      report.deleted += 1;
      continue;
    }
    if (action === "disable") {
      await prisma.$transaction([
        prisma.marketingAccount.update({ where: { id }, data: { stage: "disabled", disabledAt: now } }),
        prisma.marketingCard.updateMany({ where: { accountId: id }, data: { status: "disabled" } }),
      ]);
      await recordMarketingEvent("card", "disabled", { dedupeKey: `disabled:${id}` });
      report.disabled += 1;
    }
    if (await sendReminderNow(id, now).catch(() => null)) report.emails += 1;
  }
  return report;
}

/** Admin: delete a temporary account and every marketing row for it now. */
export async function deleteMarketingAccount(id: string) {
  const account = await prisma.marketingAccount.findUnique({ where: { id }, select: { id: true, emailHash: true } });
  if (!account) return;
  await prisma.$transaction(async (tx) => {
    await purgeAccountLeftovers(tx, account);
    await tx.marketingAccount.delete({ where: { id } });
  });
}

/** Admin: take a temporary Card offline now. The deletion date stays as it was. */
export async function disableMarketingAccount(id: string) {
  await prisma.$transaction([
    prisma.marketingAccount.update({ where: { id }, data: { stage: "disabled", disabledAt: new Date() } }),
    prisma.marketingCard.updateMany({ where: { accountId: id }, data: { status: "disabled" } }),
  ]);
}

export async function setReminderOptOut(emailHash: string, optedOut: boolean) {
  await prisma.marketingEmailPreference.upsert({
    where: { emailHash },
    create: { emailHash, reminders: !optedOut },
    update: { reminders: !optedOut },
  });
}

// ---------------------------------------------------------------------------
// Funnel events
// ---------------------------------------------------------------------------

export async function recordMarketingEvent(
  funnel: "card" | "influencer" | "business" | "global",
  eventType: string,
  input: { dedupeKey?: string | null; source?: string; campaign?: string; medium?: string },
) {
  // Steps that do not carry their own channel (codes sent, for example) count for the browser's first channel.
  if (input.source === undefined && input.campaign === undefined) {
    const touch = await currentTouch();
    if (touch) input = { ...input, ...touch };
  }
  // A step taken after a visit to an admin-made landing page counts for that page too.
  const landingPageId = await currentLandingPageId(funnel);
  await prisma.marketingEvent
    .create({
      data: {
        funnel,
        eventType,
        landingPageId,
        dedupeKey: input.dedupeKey ?? null,
        source: (input.source ?? "").slice(0, 80),
        campaign: (input.campaign ?? "").slice(0, 80),
        medium: (input.medium ?? "").slice(0, 80),
      },
    })
    .catch(() => undefined);
}
