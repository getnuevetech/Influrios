"use server";

import { actionLandingPath } from "@/lib/marketing/landing-pages";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { lockoutMessage, recordAuthFailure, recordAuthSuccess } from "@/lib/auth-lockout";
import { clientIpFrom } from "@/lib/client-ip";
import { hashEmail, looksLikeEmail, normalizeEmail } from "@/lib/marketing/codes";
import { parseConceptInput } from "@/lib/marketing/concept";
import { createGlobalConcept, saveConceptWithCode, sendConceptReturnCode, sendConceptSaveCode, signInForConcept, startConceptSignup } from "@/lib/marketing/concept-store";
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
import { getIntakeSettings } from "@/lib/marketing/settings";
import { endSession, prefillClaimEmail } from "@/lib/marketing/store";

function back(page: string, params: Record<string, string>, hash = ""): never {
  const query = new URLSearchParams(params).toString();
  redirect(`${page}${query ? `?${query}` : ""}${hash}`);
}

async function assertOpen(page: string) {
  const settings = await getIntakeSettings();
  if (!settings.globalIntakeEnabled) back(page, {});
}

function text(formData: FormData, key: string, max = 80) {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

/** "Explore global collaborations": builds the concept and shows it. Nothing else is created. */
export async function actionExploreGlobal(formData: FormData) {
  const page = await actionLandingPath("global");
  await assertOpen(page);
  const parsed = parseConceptInput({
    homeCountry: formData.get("homeCountry"),
    target1: formData.get("target1"),
    target2: formData.get("target2"),
    specialty: formData.get("specialty"),
    language: formData.get("language"),
    format: formData.get("format"),
  }, (await (await import("@/lib/specialty-catalog")).getSpecialtyCatalog()).map((row) => row.slug));
  if (!parsed.ok) back(page, { error: parsed.message });
  let id = "";
  try {
    const row = await createGlobalConcept({
      ...parsed.value,
      guestKeyHash: await guestKeyHash(),
      ipHash: await requestIpHash(),
      source: text(formData, "utm_source"),
      campaign: text(formData, "utm_campaign"),
      medium: text(formData, "utm_medium"),
    });
    id = row.id;
  } catch (error) {
    back(page, { error: error instanceof Error ? error.message : "Could not build a concept right now." });
  }
  back(page, { r: id });
}

export async function actionSendConceptCode(formData: FormData) {
  const page = await actionLandingPath("global");
  await assertOpen(page);
  const id = text(formData, "r", 40);
  const sent = await sendConceptSaveCode({
    conceptId: id,
    email: text(formData, "email", 254),
    platform: text(formData, "platform", 20),
    handle: text(formData, "handle", 60),
    guestKeyHash: await guestKeyHash(),
  });
  if (!sent.ok) back(page, { r: id, error: sent.message }, "#save");
  back(page, { r: id, step: "code" }, "#save");
}

export async function actionSaveConcept(formData: FormData) {
  const page = await actionLandingPath("global");
  await assertOpen(page);
  const id = text(formData, "r", 40);
  const ip = clientIpFrom(await headers());
  const locked = await lockoutMessage("intake-code", ip, id);
  if (locked) back(page, { r: id, step: "code", error: locked }, "#save");
  const saved = await saveConceptWithCode({ conceptId: id, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!saved.ok) {
    if (!saved.member) await recordAuthFailure("intake-code", ip, id);
    back(page, saved.member ? { r: id, member: "1" } : { r: id, step: "code", error: saved.message }, "#save");
  }
  await recordAuthSuccess("intake-code", ip, id);
  await setMarketingSession(saved.token, saved.expiresAt);
  back(page, { r: saved.conceptId, step: "saved" }, "#save");
}

/** Return visit: the answer is the same whether or not the email has a saved concept. */
export async function actionSendConceptReturnCode(formData: FormData) {
  const page = await actionLandingPath("global");
  await assertOpen(page);
  const email = normalizeEmail(text(formData, "email", 254));
  if (!looksLikeEmail(email)) back(page, { step: "return", error: "Enter a valid email address." });
  const sent = await sendConceptReturnCode({ email, guestKeyHash: await guestKeyHash() });
  if (!sent.ok) back(page, { step: "return", error: sent.message });
  await rememberReturnEmail(email, page);
  back(page, { step: "return-code" });
}

export async function actionConceptReturnSignIn(formData: FormData) {
  const page = await actionLandingPath("global");
  await assertOpen(page);
  const email = await returnEmail();
  if (!email) back(page, { step: "return", error: "Enter your email again." });
  const ip = clientIpFrom(await headers());
  const subject = hashEmail(email);
  const locked = await lockoutMessage("intake-code", ip, subject);
  if (locked) back(page, { step: "return-code", error: locked });
  const signedIn = await signInForConcept({ email, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!signedIn.ok) {
    await recordAuthFailure("intake-code", ip, subject);
    back(page, { step: "return-code", error: signedIn.message });
  }
  await recordAuthSuccess("intake-code", ip, subject);
  await clearReturnEmail(page);
  await setMarketingSession(signedIn.token, signedIn.expiresAt);
  back(page, { r: signedIn.conceptId });
}

/** "Finish signup": the existing influencer signup, prefilled from the saved handle, specialty and country. */
export async function actionConceptFinishSignup(formData: FormData) {
  const page = await actionLandingPath("global");
  const id = text(formData, "r", 40);
  // Visitors from a country Influrios is not in yet join the waitlist instead of signing up.
  await (await import("@/lib/visitor-country")).redirectIfSignupClosed(page);
  const account = await currentMarketingAccount();
  if (!account) back(page, { step: "return" });
  let draftId = "";
  try {
    const started = await startConceptSignup(account.id, id);
    draftId = started.draftId;
    const { setCreatorSession, updateDraftProfile } = await import("@/lib/claim");
    await setCreatorSession(draftId);
    await prefillClaimEmail(draftId, account.email).catch(() => undefined);
    const patch: { displayName?: string; specialties?: string[]; locationCity?: string; locationCountry?: string; image?: string } = {};
    if (started.profile.displayName) patch.displayName = started.profile.displayName;
    if (started.profile.specialty) patch.specialties = [started.profile.specialty];
    if (started.profile.city) patch.locationCity = started.profile.city;
    if (started.profile.country) patch.locationCountry = started.profile.country;
    if (started.profile.image) patch.image = started.profile.image;
    // Best effort: the signup page lets the person fill in anything this could not copy.
    if (Object.keys(patch).length) await updateDraftProfile(draftId, patch).catch(() => undefined);
  } catch (error) {
    back(page, { r: id, error: error instanceof Error ? error.message : "Could not open signup." }, "#save");
  }
  redirect(`/claim/preview/${draftId}`);
}

export async function actionConceptSignOut() {
  const page = await actionLandingPath("global");
  await endSession(await marketingSessionToken());
  await clearMarketingSession();
  back(page, {});
}
