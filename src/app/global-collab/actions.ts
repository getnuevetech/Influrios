"use server";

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

const PAGE = "/global-collab";

function back(params: Record<string, string>, hash = ""): never {
  const query = new URLSearchParams(params).toString();
  redirect(`${PAGE}${query ? `?${query}` : ""}${hash}`);
}

async function assertOpen() {
  const settings = await getIntakeSettings();
  if (!settings.globalIntakeEnabled) back({});
}

function text(formData: FormData, key: string, max = 80) {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

/** "Explore global collaborations": builds the concept and shows it. Nothing else is created. */
export async function actionExploreGlobal(formData: FormData) {
  await assertOpen();
  const parsed = parseConceptInput({
    homeCountry: formData.get("homeCountry"),
    target1: formData.get("target1"),
    target2: formData.get("target2"),
    specialty: formData.get("specialty"),
    language: formData.get("language"),
    format: formData.get("format"),
  });
  if (!parsed.ok) back({ error: parsed.message });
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
    back({ error: error instanceof Error ? error.message : "Could not build a concept right now." });
  }
  back({ r: id });
}

export async function actionSendConceptCode(formData: FormData) {
  await assertOpen();
  const id = text(formData, "r", 40);
  const sent = await sendConceptSaveCode({
    conceptId: id,
    email: text(formData, "email", 254),
    platform: text(formData, "platform", 20),
    handle: text(formData, "handle", 60),
    guestKeyHash: await guestKeyHash(),
  });
  if (!sent.ok) back({ r: id, error: sent.message }, "#save");
  back({ r: id, step: "code" }, "#save");
}

export async function actionSaveConcept(formData: FormData) {
  await assertOpen();
  const id = text(formData, "r", 40);
  const ip = clientIpFrom(await headers());
  const locked = await lockoutMessage("intake-code", ip, id);
  if (locked) back({ r: id, step: "code", error: locked }, "#save");
  const saved = await saveConceptWithCode({ conceptId: id, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!saved.ok) {
    if (!saved.member) await recordAuthFailure("intake-code", ip, id);
    back(saved.member ? { r: id, member: "1" } : { r: id, step: "code", error: saved.message }, "#save");
  }
  await recordAuthSuccess("intake-code", ip, id);
  await setMarketingSession(saved.token, saved.expiresAt);
  back({ r: saved.conceptId, step: "saved" }, "#save");
}

/** Return visit: the answer is the same whether or not the email has a saved concept. */
export async function actionSendConceptReturnCode(formData: FormData) {
  await assertOpen();
  const email = normalizeEmail(text(formData, "email", 254));
  if (!looksLikeEmail(email)) back({ step: "return", error: "Enter a valid email address." });
  const sent = await sendConceptReturnCode({ email, guestKeyHash: await guestKeyHash() });
  if (!sent.ok) back({ step: "return", error: sent.message });
  await rememberReturnEmail(email, PAGE);
  back({ step: "return-code" });
}

export async function actionConceptReturnSignIn(formData: FormData) {
  await assertOpen();
  const email = await returnEmail();
  if (!email) back({ step: "return", error: "Enter your email again." });
  const ip = clientIpFrom(await headers());
  const subject = hashEmail(email);
  const locked = await lockoutMessage("intake-code", ip, subject);
  if (locked) back({ step: "return-code", error: locked });
  const signedIn = await signInForConcept({ email, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!signedIn.ok) {
    await recordAuthFailure("intake-code", ip, subject);
    back({ step: "return-code", error: signedIn.message });
  }
  await recordAuthSuccess("intake-code", ip, subject);
  await clearReturnEmail(PAGE);
  await setMarketingSession(signedIn.token, signedIn.expiresAt);
  back({ r: signedIn.conceptId });
}

/** "Finish signup": the existing influencer signup, prefilled from the saved handle, specialty and country. */
export async function actionConceptFinishSignup(formData: FormData) {
  const id = text(formData, "r", 40);
  const account = await currentMarketingAccount();
  if (!account) back({ step: "return" });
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
    back({ r: id, error: error instanceof Error ? error.message : "Could not open signup." }, "#save");
  }
  redirect(`/claim/preview/${draftId}`);
}

export async function actionConceptSignOut() {
  await endSession(await marketingSessionToken());
  await clearMarketingSession();
  back({});
}
