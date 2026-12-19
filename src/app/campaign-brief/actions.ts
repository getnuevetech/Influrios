"use server";

import { actionLandingPath } from "@/lib/marketing/landing-pages";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { lockoutMessage, recordAuthFailure, recordAuthSuccess } from "@/lib/auth-lockout";
import { clientIpFrom } from "@/lib/client-ip";
import { BRIEF_FIELDS, parseBriefEdits, parseBriefInput } from "@/lib/marketing/brief";
import {
  briefFor,
  createBriefDraft,
  draftForOwner,
  requestIntroductions,
  saveBriefEdits,
  saveBriefWithCode,
  sendBriefReturnCode,
  sendBriefSaveCode,
  signInForBrief,
  startBriefSignup,
} from "@/lib/marketing/brief-store";
import { hashEmail, looksLikeEmail, normalizeEmail } from "@/lib/marketing/codes";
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
import { endSession } from "@/lib/marketing/store";

function back(page: string, params: Record<string, string>, hash = ""): never {
  const query = new URLSearchParams(params).toString();
  redirect(`${page}${query ? `?${query}` : ""}${hash}`);
}

async function assertOpen(page: string) {
  const settings = await getIntakeSettings();
  if (!settings.businessIntakeEnabled) back(page, {});
}

function text(formData: FormData, key: string, max = 80) {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

/** "Build my campaign brief": a private draft brief and its influencer pairings. Nothing else is created. */
export async function actionBuildBrief(formData: FormData) {
  const page = await actionLandingPath("brief");
  await assertOpen(page);
  const parsed = parseBriefInput(Object.fromEntries(["website", "specialty", "country", "city", "goal", "budget", "timing"].map((key) => [key, formData.get(key)])), (await (await import("@/lib/specialty-catalog")).getSpecialtyCatalog()).map((row) => row.slug));
  if (!parsed.ok) back(page, { error: parsed.message });
  let id = "";
  try {
    const row = await createBriefDraft({
      ...parsed.value,
      guestKeyHash: await guestKeyHash(),
      ipHash: await requestIpHash(),
      source: text(formData, "utm_source"),
      campaign: text(formData, "utm_campaign"),
      medium: text(formData, "utm_medium"),
    });
    id = row.id;
  } catch (error) {
    back(page, { error: error instanceof Error ? error.message : "Could not build your brief right now." });
  }
  back(page, { r: id });
}

async function ownDraft(id: string) {
  const account = await currentMarketingAccount();
  return draftForOwner(id, { guestKeyHash: await guestKeyHash(), accountId: account?.id ?? null });
}

/** Saves edits to the brief, for its owner only. */
export async function actionEditBrief(formData: FormData) {
  const page = await actionLandingPath("brief");
  await assertOpen(page);
  const id = text(formData, "r", 40);
  const draft = await ownDraft(id);
  if (!draft) back(page, { error: "This brief has expired. Build it again." });
  const edits = Object.fromEntries(BRIEF_FIELDS.map(([key]) => [key, formData.get(key)]));
  await saveBriefEdits(draft, parseBriefEdits(edits, briefFor(draft)));
  back(page, { r: id, edited: "1" }, "#brief");
}

/** Notes typed before the email is verified wait in a short-lived cookie for "Submit request". */
const NOTES_COOKIE = "mb_brief_notes";

export async function actionSendBriefCode(formData: FormData) {
  const page = await actionLandingPath("brief");
  await assertOpen(page);
  const id = text(formData, "r", 40);
  const notes = text(formData, "notes", 1000);
  const jar = await cookies();
  if (notes) jar.set(NOTES_COOKIE, JSON.stringify({ id, notes }), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 86_400, path: page });
  const sent = await sendBriefSaveCode({ draftId: id, email: text(formData, "email", 254), guestKeyHash: await guestKeyHash() });
  if (!sent.ok) back(page, { r: id, view: "request", error: sent.message }, "#save");
  back(page, { r: id, view: "request", step: "code" }, "#save");
}

export async function actionSaveBrief(formData: FormData) {
  const page = await actionLandingPath("brief");
  await assertOpen(page);
  const id = text(formData, "r", 40);
  const ip = clientIpFrom(await headers());
  const locked = await lockoutMessage("intake-code", ip, id);
  if (locked) back(page, { r: id, view: "request", step: "code", error: locked }, "#save");
  const saved = await saveBriefWithCode({ draftId: id, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!saved.ok) {
    if (!saved.member) await recordAuthFailure("intake-code", ip, id);
    back(page, saved.member ? { r: id, view: "request", member: "1" } : { r: id, view: "request", step: "code", error: saved.message }, "#save");
  }
  await recordAuthSuccess("intake-code", ip, id);
  await setMarketingSession(saved.token, saved.expiresAt);
  back(page, { r: saved.draftId, view: "request", step: "saved" }, "#save");
}

export async function actionRequestIntroductions(formData: FormData) {
  const page = await actionLandingPath("brief");
  await assertOpen(page);
  const id = text(formData, "r", 40);
  const account = await currentMarketingAccount();
  if (!account) back(page, { step: "return" });
  const result = await requestIntroductions(id, account.id, text(formData, "notes", 1000));
  if (!result.ok) back(page, { r: id, view: "request", error: result.message }, "#save");
  (await cookies()).delete({ name: NOTES_COOKIE, path: page });
  back(page, { r: id, view: "request", step: "requested" }, "#save");
}

export async function actionSendBriefReturnCode(formData: FormData) {
  const page = await actionLandingPath("brief");
  await assertOpen(page);
  const email = normalizeEmail(text(formData, "email", 254));
  if (!looksLikeEmail(email)) back(page, { step: "return", error: "Enter a valid email address." });
  const sent = await sendBriefReturnCode({ email, guestKeyHash: await guestKeyHash() });
  if (!sent.ok) back(page, { step: "return", error: sent.message });
  await rememberReturnEmail(email, page);
  back(page, { step: "return-code" });
}

export async function actionBriefReturnSignIn(formData: FormData) {
  const page = await actionLandingPath("brief");
  await assertOpen(page);
  const email = await returnEmail();
  if (!email) back(page, { step: "return", error: "Enter your email again." });
  const ip = clientIpFrom(await headers());
  const subject = hashEmail(email);
  const locked = await lockoutMessage("intake-code", ip, subject);
  if (locked) back(page, { step: "return-code", error: locked });
  const signedIn = await signInForBrief({ email, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!signedIn.ok) {
    await recordAuthFailure("intake-code", ip, subject);
    back(page, { step: "return-code", error: signedIn.message });
  }
  await recordAuthSuccess("intake-code", ip, subject);
  await clearReturnEmail(page);
  await setMarketingSession(signedIn.token, signedIn.expiresAt);
  back(page, { r: signedIn.draftId });
}

/** "Finish signup": the existing business signup. The saved brief stays here until the account ends. */
export async function actionBriefFinishSignup() {
  const page = await actionLandingPath("brief");
  // Visitors from a country Influrios is not in yet join the waitlist instead of signing up.
  await (await import("@/lib/visitor-country")).redirectIfSignupClosed(page);
  const account = await currentMarketingAccount();
  if (!account) back(page, { step: "return" });
  await startBriefSignup(account.id);
  const query = new URLSearchParams({ role: "business", source: "marketing_business" });
  if (account.source) query.set("utm_source", account.source);
  if (account.campaign) query.set("utm_campaign", account.campaign);
  redirect(`/signup?${query.toString()}`);
}

export async function actionBriefSignOut() {
  const page = await actionLandingPath("brief");
  await endSession(await marketingSessionToken());
  await clearMarketingSession();
  back(page, {});
}
