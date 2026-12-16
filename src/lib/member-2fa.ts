/**
 * Two-step verification for members (security review M8).
 *
 * Every sensitive action in a creator, business or agency account needs an authenticator app (TOTP) and a
 * fresh code: money and funding, payouts and bank details, plan billing, contract signing, identity and
 * business verification, and personal or contact details. A correct code opens a short "confirmed" window
 * (STEP_UP_MINUTES), held in a signed cookie tied to the account and its session version, so several steps
 * in a row need one code. Members without an authenticator are sent to set one up first.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { matchTotp, newTotpSecret, otpauthUrl } from "@/lib/admin-mfa";
import { cookieIsSecure } from "@/lib/admin-auth";
import { requirePurposeKey } from "@/lib/app-secret";
import { prisma } from "@/lib/db";

export const STEP_UP_COOKIE = "influrios_step_up";
export const STEP_UP_MINUTES = 10;
export const TWO_FACTOR_PATH = "/account/two-factor";
export const CONFIRM_PATH = "/account/confirm";
export const MEMBER_2FA_KEY = "member.2fa";

/**
 * Whether sensitive member actions ask for a code. An admin switch (Admin users > Sign-in security) so it can
 * stay off during development and be turned on before launch without a code change. Not chosen yet means Off.
 */
export type MemberTwoFactorMode = "off" | "required";
export const MEMBER_2FA_MODE_LABEL: Record<MemberTwoFactorMode, string> = {
  off: "Off (no code asked)",
  required: "Required for every sensitive action",
};

export function readMemberTwoFactorMode(value: unknown): MemberTwoFactorMode {
  const mode = value && typeof value === "object" ? (value as { mode?: unknown }).mode : null;
  return mode === "required" ? "required" : "off";
}

export async function getMemberTwoFactorMode(): Promise<MemberTwoFactorMode> {
  const row = await prisma.platformSetting.findUnique({ where: { key: MEMBER_2FA_KEY } }).catch(() => null);
  return readMemberTwoFactorMode(row?.value);
}

export async function saveMemberTwoFactorMode(mode: MemberTwoFactorMode) {
  const value = { mode };
  await prisma.platformSetting.upsert({ where: { key: MEMBER_2FA_KEY }, create: { key: MEMBER_2FA_KEY, value }, update: { value } });
}

type StepUpClaims = { u: string; v: number; exp: number };

function sign(body: string, key = requirePurposeKey("member-step-up")) {
  return createHmac("sha256", key).update(body).digest("base64url");
}

export function stepUpToken(claims: StepUpClaims, key?: string) {
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${sign(body, key)}`;
}

/** True when the token confirms this account at this session version and has not expired. */
export function stepUpTokenValid(
  token: string | null | undefined,
  account: { id: string; sessionVersion: number },
  now = Date.now(),
  key?: string,
) {
  if (!token) return false;
  const [body, sig] = token.split(".");
  if (!body || !sig) return false;
  const expected = Buffer.from(sign(body, key));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<StepUpClaims>;
    return claims.u === account.id && claims.v === account.sessionVersion && typeof claims.exp === "number" && claims.exp > now;
  } catch {
    return false;
  }
}

/** Only same-site paths are followed after a confirmation. */
export function safeReturnPath(raw: string | null | undefined, fallback = "/account?tab=security") {
  const value = String(raw ?? "").trim();
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (value.startsWith(CONFIRM_PATH) || value.startsWith(TWO_FACTOR_PATH)) return fallback;
  return value.slice(0, 500);
}

/** The page the visitor submitted from, when it is on this site; else the fallback. */
async function returnPathFromReferer(fallback: string) {
  const referer = (await headers()).get("referer");
  if (!referer) return fallback;
  try {
    const url = new URL(referer);
    return safeReturnPath(`${url.pathname}${url.search}`, fallback);
  } catch {
    return fallback;
  }
}

async function secretsLib() {
  return import("@/lib/provider-secrets");
}

export async function memberTwoFactorStatus(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { totpSecret: true, totpEnabledAt: true } });
  return { enabled: Boolean(user?.totpSecret), enabledAt: user?.totpEnabledAt ?? null };
}

/** Start (or continue) setup: the secret to show as a QR code. */
export async function beginMemberEnrollment(userId: string) {
  const { decryptSecret, encryptSecret } = await secretsLib();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, totpPendingSecret: true, totpSecret: true } });
  if (!user || user.totpSecret) return null;
  let secret = user.totpPendingSecret ? decryptSecret(user.totpPendingSecret) : null;
  if (!secret) {
    secret = newTotpSecret();
    await prisma.user.update({ where: { id: userId }, data: { totpPendingSecret: encryptSecret(secret) } });
  }
  return { secret, url: otpauthUrl(secret, user.email) };
}

/** The first correct code turns the authenticator on. */
export async function confirmMemberEnrollment(userId: string, code: string) {
  const { decryptSecret } = await secretsLib();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { totpPendingSecret: true } });
  const secret = user?.totpPendingSecret ? decryptSecret(user.totpPendingSecret) : null;
  if (!secret) return { ok: false as const, error: "Setup expired. Start again." };
  const step = matchTotp(secret, code, null);
  if (step == null) return { ok: false as const, error: "That code did not match. Check the app and try the newest code." };
  await prisma.user.update({
    where: { id: userId },
    data: { totpSecret: user!.totpPendingSecret, totpPendingSecret: null, totpEnabledAt: new Date(), totpLastStep: step },
  });
  return { ok: true as const };
}

/** Checks a code from the member's authenticator. A code is accepted once. */
export async function verifyMemberCode(userId: string, code: string) {
  const { decryptSecret } = await secretsLib();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { totpSecret: true, totpLastStep: true } });
  const secret = user?.totpSecret ? decryptSecret(user.totpSecret) : null;
  if (!secret) return { ok: false as const, error: "Set up an authenticator app first." };
  const step = matchTotp(secret, code, user!.totpLastStep ?? null);
  if (step == null) return { ok: false as const, error: "That code did not match. Use the newest code from your authenticator app." };
  // Accept each time step once, even when two requests race.
  const saved = await prisma.user.updateMany({
    where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
    data: { totpLastStep: step },
  });
  if (saved.count !== 1) return { ok: false as const, error: "That code was already used. Wait for the next one." };
  return { ok: true as const };
}

/** Removes the member's authenticator (support reset after identity checks, done by an admin). */
export async function resetMemberAuthenticator(userId: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null, sessionVersion: { increment: 1 } },
  });
}

/** Opens the confirmed window for this browser after a correct code. */
export async function openStepUpWindow(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { sessionVersion: true } });
  const jar = await cookies();
  const proto = (await headers()).get("x-forwarded-proto");
  jar.set(STEP_UP_COOKIE, stepUpToken({ u: userId, v: user?.sessionVersion ?? 0, exp: Date.now() + STEP_UP_MINUTES * 60_000 }), {
    httpOnly: true,
    sameSite: "strict",
    secure: cookieIsSecure(proto),
    path: "/",
    maxAge: STEP_UP_MINUTES * 60,
  });
}

export async function hasFreshStepUp(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { sessionVersion: true, totpSecret: true } });
  if (!user?.totpSecret) return false;
  const token = (await cookies()).get(STEP_UP_COOKIE)?.value;
  return stepUpTokenValid(token, { id: userId, sessionVersion: user.sessionVersion });
}

/**
 * Gate for a sensitive action or page. Signed out: login. No authenticator: set one up. No fresh code: enter
 * one. Returns only when this browser confirmed a code in the last STEP_UP_MINUTES. Call it before any try
 * block that would catch the redirect. `returnTo` is where the member comes back to afterwards (the page they
 * submitted from by default).
 */
export async function requireSensitiveStepUp(input?: { returnTo?: string; fallback?: string }) {
  const { getAccountSession } = await import("@/lib/accounts");
  const session = await getAccountSession();
  const back = input?.returnTo ? safeReturnPath(input.returnTo) : await returnPathFromReferer(input?.fallback ?? "/account?tab=security");
  if (!session) redirect(`/login?next=${encodeURIComponent(back)}`);
  if ((await getMemberTwoFactorMode()) === "off") return session;
  const status = await memberTwoFactorStatus(session.id);
  if (!status.enabled) redirect(`${TWO_FACTOR_PATH}?required=1&next=${encodeURIComponent(back)}`);
  if (!(await hasFreshStepUp(session.id))) redirect(`${CONFIRM_PATH}?next=${encodeURIComponent(back)}`);
  return session;
}
