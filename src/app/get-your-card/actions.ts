"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { clientIpFrom } from "@/lib/client-ip";
import { lockoutMessage, recordAuthFailure, recordAuthSuccess } from "@/lib/auth-lockout";
import { hashEmail, looksLikeEmail, normalizeEmail } from "@/lib/marketing/codes";
import {
  CARD_PLATFORMS,
  createCardDraft,
  endSession,
  prefillClaimEmail,
  recordMarketingEvent,
  saveDraftWithCode,
  sendReturnCode,
  sendSaveCode,
  setReminderOptOut,
  signInWithReturnCode,
  startFinishSignup,
} from "@/lib/marketing/store";
import {
  clearMarketingSession,
  clearReturnEmail,
  currentMarketingAccount,
  guestKeyHash,
  marketingSessionToken,
  rememberReturnEmail,
  requestIpHash,
  returnEmail,
  setMarketingSession,
} from "@/lib/marketing/request";
import { readUnsubscribeToken } from "@/lib/marketing/unsubscribe";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";
import { resolveCountry } from "@/lib/countries";

const PAGE = "/get-your-card";

function back(params: Record<string, string>): never {
  const query = new URLSearchParams(params).toString();
  redirect(query ? `${PAGE}?${query}` : PAGE);
}

async function assertOpen() {
  const settings = await getIntakeSettings();
  if (!settings.cardIntakeEnabled) back({});
}

function text(formData: FormData, key: string, max = 80) {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

/** Step 1: build a Card preview from a handle. Nothing is stored beyond the guest draft. */
export async function actionBuildCard(formData: FormData) {
  await assertOpen();
  const { claimDraftProfile, resolveSocialAvatar } = await import("@/lib/claim");
  const platformHint = text(formData, "platform", 20).toUpperCase();
  const platform = (CARD_PLATFORMS as readonly string[]).includes(platformHint) ? platformHint : "INSTAGRAM";
  const parsed = claimDraftProfile(text(formData, "handle", 200), platform.toLowerCase());
  if (!parsed.ok) back({ error: parsed.error });
  const specialtyRaw = text(formData, "specialty", 60);
  const specialty = SPECIALTY_TAXONOMY.some((row) => row.slug === specialtyRaw) ? specialtyRaw : "";
  if (!specialty) back({ error: "Choose your area of specialty.", handle: text(formData, "handle", 200), platform: platformHint });
  const countryRaw = text(formData, "country", 80);
  const country = countryRaw ? resolveCountry(countryRaw)?.name ?? "" : "";
  const displayName = text(formData, "displayName", 80) || parsed.displayName;
  const avatar = await resolveSocialAvatar(parsed.platform, parsed.handle).catch(() => null);
  let draftId = "";
  try {
    const draft = await createCardDraft({
      guestKeyHash: await guestKeyHash(),
      ipHash: await requestIpHash(),
      displayName,
      platform: parsed.platform,
      handle: parsed.handle,
      specialty,
      locationCity: text(formData, "city", 80),
      locationCountry: country,
      avatarUrl: avatar ?? "",
      source: text(formData, "utm_source", 80),
      campaign: text(formData, "utm_campaign", 80),
      medium: text(formData, "utm_medium", 80),
    });
    draftId = draft.id;
    await recordMarketingEvent("card", "preview", { source: draft.source, campaign: draft.campaign, medium: draft.medium });
  } catch (error) {
    back({ error: error instanceof Error ? error.message : "Could not build your Card." });
  }
  back({ d: draftId });
}

/** Step 2: email a code to save the Card. */
export async function actionSendSaveCode(formData: FormData) {
  await assertOpen();
  const draftId = text(formData, "draftId", 40);
  const sent = await sendSaveCode({ draftId, email: text(formData, "email", 254), guestKeyHash: await guestKeyHash() });
  if (!sent.ok) back({ d: draftId, error: sent.message });
  back({ d: draftId, step: "code" });
}

/** Step 3: the code saves the Card into a temporary account and signs in on the marketing pages. */
export async function actionSaveCard(formData: FormData) {
  await assertOpen();
  const draftId = text(formData, "draftId", 40);
  const ip = clientIpFrom(await headers());
  const locked = await lockoutMessage("intake-code", ip, draftId);
  if (locked) back({ d: draftId, step: "code", error: locked });
  const saved = await saveDraftWithCode({ draftId, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!saved.ok) {
    if (!saved.member) await recordAuthFailure("intake-code", ip, draftId);
    back(saved.member ? { d: draftId, member: "1" } : { d: draftId, step: "code", error: saved.message });
  }
  await recordAuthSuccess("intake-code", ip, draftId);
  await setMarketingSession(saved.token, saved.expiresAt);
  back({ step: "saved" });
}

/** Return: email a sign-in code. The answer is the same whether or not the email has a temporary Card. */
export async function actionSendReturnCode(formData: FormData) {
  await assertOpen();
  const email = normalizeEmail(text(formData, "email", 254));
  if (!looksLikeEmail(email)) back({ step: "return", error: "Enter a valid email address." });
  const sent = await sendReturnCode({ email, guestKeyHash: await guestKeyHash() });
  if (!sent.ok) back({ step: "return", error: sent.message });
  await rememberReturnEmail(email);
  back({ step: "return-code" });
}

export async function actionReturnSignIn(formData: FormData) {
  await assertOpen();
  const email = await returnEmail();
  if (!email) back({ step: "return", error: "Enter your email again." });
  const ip = clientIpFrom(await headers());
  const subject = hashEmail(email);
  const locked = await lockoutMessage("intake-code", ip, subject);
  if (locked) back({ step: "return-code", error: locked });
  const signedIn = await signInWithReturnCode({ email, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!signedIn.ok) {
    await recordAuthFailure("intake-code", ip, subject);
    back({ step: "return-code", error: signedIn.message });
  }
  await recordAuthSuccess("intake-code", ip, subject);
  await clearReturnEmail();
  await setMarketingSession(signedIn.token, signedIn.expiresAt);
  back({});
}

/** "Finish signup": opens the existing signup flow, prefilled from the temporary Card. */
export async function actionFinishSignup() {
  const account = await currentMarketingAccount();
  if (!account) back({ step: "return" });
  let draftId = "";
  try {
    const started = await startFinishSignup(account.id);
    draftId = started.draftId;
    const { setCreatorSession, updateDraftProfile } = await import("@/lib/claim");
    await setCreatorSession(draftId);
    await prefillClaimEmail(draftId, account.email).catch(() => undefined);
    const patch: { displayName?: string; specialties?: string[]; locationCity?: string; locationCountry?: string; image?: string } = {
      displayName: started.card.displayName,
    };
    if (started.card.specialty) patch.specialties = [started.card.specialty];
    if (started.card.locationCity) patch.locationCity = started.card.locationCity;
    if (started.card.locationCountry) patch.locationCountry = started.card.locationCountry;
    if (started.card.avatarUrl) patch.image = started.card.avatarUrl;
    // Best effort: the signup page lets the person fill in anything this could not copy.
    await updateDraftProfile(draftId, patch).catch(() => undefined);
  } catch (error) {
    back({ error: error instanceof Error ? error.message : "Could not open signup." });
  }
  redirect(`/claim/preview/${draftId}`);
}

export async function actionSignOut() {
  await endSession(await marketingSessionToken());
  await clearMarketingSession();
  back({});
}

export async function actionUnsubscribe(formData: FormData) {
  const emailHash = readUnsubscribeToken(text(formData, "t", 200));
  if (!emailHash) back({ step: "unsubscribe", error: "This unsubscribe link is not valid." });
  await setReminderOptOut(emailHash, true);
  back({ step: "unsubscribed" });
}

/**
 * Optional "Connect Instagram, TikTok or YouTube": sends the visitor to the network's own sign-in. The
 * callback (/api/marketing-social/callback) reads only the public handle and follower count, then
 * builds the same Card preview as typing the handle. No access token is kept.
 *
 * The network is bound into the action (formAction={actionConnectSocial.bind(null, code)}): React gives a
 * button with a server formAction its own name, so a name="network" value on the button never arrives.
 */
export async function actionConnectSocial(network: string, formData: FormData) {
  await assertOpen();
  const settings = await getIntakeSettings();
  if (!settings.socialConnectEnabled) back({});
  const { randomBytes } = await import("crypto");
  const { oauthAppOrigin } = await import("@/lib/billing");
  const { marketingSocialAuthorize } = await import("@/lib/social-connect");
  const { prisma } = await import("@/lib/db");
  const headerStore = await headers();
  const origin = oauthAppOrigin({
    proto: headerStore.get("x-forwarded-proto") ?? "https",
    host: headerStore.get("x-forwarded-host") ?? headerStore.get("host"),
  });
  const specialtyRaw = text(formData, "specialty", 60);
  const specialty = SPECIALTY_TAXONOMY.some((row) => row.slug === specialtyRaw) ? specialtyRaw : "";
  if (!specialty) back({ error: "Choose your area of specialty, then connect your account." });
  const guest = await guestKeyHash();
  if (!guest) back({ error: "Turn on cookies to connect your account." });
  const state = randomBytes(24).toString("base64url");
  const started = await marketingSocialAuthorize({ code: String(network ?? "").trim().toLowerCase().slice(0, 20), state, origin });
  if (!started.ok) back({ error: started.error });
  await prisma.marketingSocialAttempt.create({
    data: {
      state,
      guestKeyHash: guest,
      ipHash: await requestIpHash(),
      platform: started.platform,
      redirectUri: started.redirectUri,
      specialty,
      locationCity: text(formData, "city", 80),
      locationCountry: resolveCountry(text(formData, "country", 80))?.name ?? "",
      displayName: text(formData, "displayName", 80),
      source: text(formData, "utm_source", 80),
      campaign: text(formData, "utm_campaign", 80),
      medium: text(formData, "utm_medium", 80),
    },
  });
  await recordMarketingEvent("card", "social_connect_started", { dedupeKey: null });
  redirect(started.authorizeUrl);
}
