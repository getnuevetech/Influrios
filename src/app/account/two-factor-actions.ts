"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";
import { AUTH_LOCKOUT_GENERIC_MESSAGE, lockoutMessage, recordAuthFailure, recordAuthSuccess } from "@/lib/auth-lockout";
import { clientIpFrom } from "@/lib/client-ip";
import {
  CONFIRM_PATH,
  TWO_FACTOR_PATH,
  confirmMemberEnrollment,
  openStepUpWindow,
  safeReturnPath,
  verifyMemberCode,
} from "@/lib/member-2fa";

function withParams(path: string, params: Record<string, string>) {
  const url = new URL(path, "http://influrios.local");
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return `${url.pathname}?${url.searchParams.toString()}`;
}

async function signedIn(next: string) {
  const session = await getAccountSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(next)}`);
  return session;
}

/** Codes are limited per account and visitor like a sign-in. */
async function checkCode(userId: string, code: string) {
  const ip = clientIpFrom(await headers());
  if (await lockoutMessage("member-2fa", ip, userId)) return { ok: false as const, error: AUTH_LOCKOUT_GENERIC_MESSAGE };
  const result = await verifyMemberCode(userId, code);
  if (result.ok) await recordAuthSuccess("member-2fa", ip, userId);
  else await recordAuthFailure("member-2fa", ip, userId);
  return result;
}

export async function actionConfirmMemberAuthenticator(formData: FormData) {
  const next = safeReturnPath(String(formData.get("next") ?? ""));
  const session = await signedIn(TWO_FACTOR_PATH);
  const ip = clientIpFrom(await headers());
  if (await lockoutMessage("member-2fa", ip, session.id)) {
    redirect(withParams(TWO_FACTOR_PATH, { setup: "1", next, error: AUTH_LOCKOUT_GENERIC_MESSAGE }));
  }
  const result = await confirmMemberEnrollment(session.id, String(formData.get("code") ?? ""));
  if (!result.ok) {
    await recordAuthFailure("member-2fa", ip, session.id);
    redirect(withParams(TWO_FACTOR_PATH, { setup: "1", next, error: result.error }));
  }
  // Setting it up with a correct code also confirms this browser for the next few minutes.
  await openStepUpWindow(session.id);
  redirect(withParams(TWO_FACTOR_PATH, { enabled: "1", next }));
}

export async function actionConfirmSensitiveStep(formData: FormData) {
  const next = safeReturnPath(String(formData.get("next") ?? ""));
  const session = await signedIn(withParams(CONFIRM_PATH, { next }));
  const result = await checkCode(session.id, String(formData.get("code") ?? ""));
  if (!result.ok) redirect(withParams(CONFIRM_PATH, { next, error: result.error }));
  await openStepUpWindow(session.id);
  redirect(withParams(next, { confirmed: "1" }));
}

/** Move to a new phone: the current code proves the old one, then setup starts again with a new key. */
export async function actionReplaceMemberAuthenticator(formData: FormData) {
  const session = await signedIn(TWO_FACTOR_PATH);
  const result = await checkCode(session.id, String(formData.get("code") ?? ""));
  if (!result.ok) redirect(withParams(TWO_FACTOR_PATH, { error: result.error }));
  const { prisma } = await import("@/lib/db");
  await prisma.user.update({ where: { id: session.id }, data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null } });
  redirect(withParams(TWO_FACTOR_PATH, { setup: "1" }));
}
