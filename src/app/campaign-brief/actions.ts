"use server";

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

const PAGE = "/campaign-brief";

function back(params: Record<string, string>, hash = ""): never {
  const query = new URLSearchParams(params).toString();
  redirect(`${PAGE}${query ? `?${query}` : ""}${hash}`);
}

async function assertOpen() {
  const settings = await getIntakeSettings();
  if (!settings.businessIntakeEnabled) back({});
}

function text(formData: FormData, key: string, max = 80) {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

/** "Build my campaign brief": a private draft brief and its influencer pairings. Nothing else is created. */
export async function actionBuildBrief(formData: FormData) {
  await assertOpen();
  const parsed = parseBriefInput(Object.fromEntries(["website", "specialty", "country", "city", "goal", "budget", "timing"].map((key) => [key, formData.get(key)])));
  if (!parsed.ok) back({ error: parsed.message });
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
    back({ error: error instanceof Error ? error.message : "Could not build your brief right now." });
  }
  back({ r: id });
}

async function ownDraft(id: string) {
  const account = await currentMarketingAccount();
  return draftForOwner(id, { guestKeyHash: await guestKeyHash(), accountId: account?.id ?? null });
}

/** Saves edits to the brief, for its owner only. */
export async function actionEditBrief(formData: FormData) {
  await assertOpen();
  const id = text(formData, "r", 40);
  const draft = await ownDraft(id);
  if (!draft) back({ error: "This brief has expired. Build it again." });
  const edits = Object.fromEntries(BRIEF_FIELDS.map(([key]) => [key, formData.get(key)]));
  await saveBriefEdits(draft, parseBriefEdits(edits, briefFor(draft)));
  back({ r: id, edited: "1" }, "#brief");
}

/** Notes typed before the email is verified wait in a short-lived cookie for "Submit request". */
const NOTES_COOKIE = "mb_brief_notes";

export async function actionSendBriefCode(formData: FormData) {
  await assertOpen();
  const id = text(formData, "r", 40);
  const notes = text(formData, "notes", 1000);
  const jar = await cookies();
  if (notes) jar.set(NOTES_COOKIE, JSON.stringify({ id, notes }), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 86_400, path: PAGE });
  const sent = await sendBriefSaveCode({ draftId: id, email: text(formData, "email", 254), guestKeyHash: await guestKeyHash() });
  if (!sent.ok) back({ r: id, view: "request", error: sent.message }, "#save");
  back({ r: id, view: "request", step: "code" }, "#save");
}

export async function actionSaveBrief(formData: FormData) {
  await assertOpen();
  const id = text(formData, "r", 40);
  const ip = clientIpFrom(await headers());
  const locked = await lockoutMessage("intake-code", ip, id);
  if (locked) back({ r: id, view: "request", step: "code", error: locked }, "#save");
  const saved = await saveBriefWithCode({ draftId: id, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!saved.ok) {
    if (!saved.member) await recordAuthFailure("intake-code", ip, id);
    back(saved.member ? { r: id, view: "request", member: "1" } : { r: id, view: "request", step: "code", error: saved.message }, "#save");
  }
  await recordAuthSuccess("intake-code", ip, id);
  await setMarketingSession(saved.token, saved.expiresAt);
  back({ r: saved.draftId, view: "request", step: "saved" }, "#save");
}

export async function actionRequestIntroductions(formData: FormData) {
  await assertOpen();
  const id = text(formData, "r", 40);
  const account = await currentMarketingAccount();
  if (!account) back({ step: "return" });
  const result = await requestIntroductions(id, account.id, text(formData, "notes", 1000));
  if (!result.ok) back({ r: id, view: "request", error: result.message }, "#save");
  (await cookies()).delete({ name: NOTES_COOKIE, path: PAGE });
  back({ r: id, view: "request", step: "requested" }, "#save");
}

export async function actionSendBriefReturnCode(formData: FormData) {
  await assertOpen();
  const email = normalizeEmail(text(formData, "email", 254));
  if (!looksLikeEmail(email)) back({ step: "return", error: "Enter a valid email address." });
  const sent = await sendBriefReturnCode({ email, guestKeyHash: await guestKeyHash() });
  if (!sent.ok) back({ step: "return", error: sent.message });
  await rememberReturnEmail(email, PAGE);
  back({ step: "return-code" });
}

export async function actionBriefReturnSignIn(formData: FormData) {
  await assertOpen();
  const email = await returnEmail();
  if (!email) back({ step: "return", error: "Enter your email again." });
  const ip = clientIpFrom(await headers());
  const subject = hashEmail(email);
  const locked = await lockoutMessage("intake-code", ip, subject);
  if (locked) back({ step: "return-code", error: locked });
  const signedIn = await signInForBrief({ email, code: text(formData, "code", 12), guestKeyHash: await guestKeyHash() });
  if (!signedIn.ok) {
    await recordAuthFailure("intake-code", ip, subject);
    back({ step: "return-code", error: signedIn.message });
  }
  await recordAuthSuccess("intake-code", ip, subject);
  await clearReturnEmail(PAGE);
  await setMarketingSession(signedIn.token, signedIn.expiresAt);
  back({ r: signedIn.draftId });
}

/** "Finish signup": the existing business signup. The saved brief stays here until the account ends. */
export async function actionBriefFinishSignup() {
  const account = await currentMarketingAccount();
  if (!account) back({ step: "return" });
  await startBriefSignup(account.id);
  const query = new URLSearchParams({ role: "business", source: "marketing_business" });
  if (account.source) query.set("utm_source", account.source);
  if (account.campaign) query.set("utm_campaign", account.campaign);
  redirect(`/signup?${query.toString()}`);
}

export async function actionBriefSignOut() {
  await endSession(await marketingSessionToken());
  await clearMarketingSession();
  back({});
}
