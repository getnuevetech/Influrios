import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/db";
import { passwordError } from "@/lib/account-policy";
import { cookieIsSecure } from "@/lib/admin-auth";
import { requirePurposeKey } from "@/lib/app-secret";
import { getSiteConfig } from "@/lib/site-config";
import {
  VERIFY_CODE_MAX_ATTEMPTS,
  VERIFY_CODE_TTL_MS,
  hashVerifyCode,
  newVerifyCode,
  normalizeEnteredCode,
  storedCodeState,
  verifyCodeMatches,
} from "@/lib/verify-codes";

const COOKIE = "influrios_account";
const SESSION_DAYS = 14;

export type AccountSession = {
  id: string;
  email: string;
  name: string | null;
  emailVerifiedAt: Date | null;
  role: string;
  hasPassword: boolean;
};

/** Post-login / post-verify home by role. Creators land on the dashboard, not edit profile. */
export function homePathForRole(role: string | null | undefined): string {
  if (role === "AGENCY") return "/agency";
  if (role === "BUSINESS") return "/business/home";
  return "/creator";
}

function secret() {
  return requirePurposeKey("account-session");
}

function sign(payload: string) {
  return createHmac("sha256", secret()).update(payload).digest("hex");
}

export function hashAccountPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyAccountPassword(password: string, stored: string) {
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const next = scryptSync(password, salt, 64);
  const current = Buffer.from(hash, "hex");
  if (current.length !== next.length) return false;
  return timingSafeEqual(current, next);
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function normalizeVerificationCode(code: string) {
  return normalizeEnteredCode(code);
}

/** Same words whether the email has no account, is already verified, or the code is wrong: nothing leaks. */
export const VERIFY_CODE_INVALID = "That verification code is not valid. Check the latest email, or resend a new code.";

async function activeEmailChallenge(userId: string) {
  return prisma.emailChallenge.findFirst({
    where: { userId, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Stores a code only after SMTP accepts the verification job. Only its HMAC is stored; the page never reads
 * it. Returns true when a usable code is in the inbox (a new one, or the unused one sent earlier).
 */
async function issueEmailChallenge(userId: string, opts?: { force?: boolean }): Promise<boolean> {
  const { mailReady } = await import("@/lib/mail");
  if (!(await mailReady())) return false;
  if (!opts?.force) {
    const existing = await activeEmailChallenge(userId);
    if (existing && existing.attempts < VERIFY_CODE_MAX_ATTEMPTS) return true;
  }
  const code = newVerifyCode();
  await prisma.emailChallenge.deleteMany({ where: { userId, usedAt: null } });
  const challenge = await prisma.emailChallenge.create({
    data: {
      userId,
      codeHash: hashVerifyCode("account-verify", userId, code),
      expiresAt: new Date(Date.now() + VERIFY_CODE_TTL_MS),
    },
  });
  try {
    const { enqueueVerificationEmail } = await import("@/lib/jobs");
    const queued = await enqueueVerificationEmail(userId, code);
    if (!queued.queued) {
      await prisma.emailChallenge.delete({ where: { id: challenge.id } });
      return false;
    }
  } catch (error) {
    await prisma.emailChallenge.delete({ where: { id: challenge.id } }).catch(() => undefined);
    console.error("verification mail skipped", error);
    return false;
  }
  return true;
}

/**
 * Force a new code and email. Used by the verify-page resend control. An unknown or already verified email
 * gets the same answer as a real one, so the control cannot be used to find out who has an account.
 */
export async function resendAccountVerification(email: string) {
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user || user.emailVerifiedAt) return { sent: true as const };
  const sent = await issueEmailChallenge(user.id, { force: true });
  if (!sent) throw new Error("Could not send a verification code. Try again in a few minutes.");
  return { sent: true as const };
}

/** Thrown by registerAccount when the email already has a verified account; the owner is emailed instead. */
export const ACCOUNT_EXISTS_NOTIFIED = "account_exists_notified";

export async function registerAccount(input: {
  email: string;
  name: string;
  password: string;
  source: string;
  ip?: string | null;
  role?: "CREATOR" | "BUSINESS";
}) {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!email.includes("@") || !name) throw new Error("Name and a valid email are required.");

  const policy = await getSiteConfig();
  const problem = passwordError(input.password, policy.passwordMinLength);
  if (problem) throw new Error(problem);

  const passwordHash = hashAccountPassword(input.password);
  const role = input.role ?? "CREATOR";
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing?.emailVerifiedAt) {
    // A verified account is never changed by a sign-up form, with or without a password (claim and
    // growth-page members have none yet). The owner gets a link to set or reset the password instead,
    // and the visitor sees the same "check your email" screen as a new sign-up.
    await requestPasswordReset(email).catch(() => null);
    const error = new Error("Check your email to continue.") as Error & { code?: string };
    error.code = ACCOUNT_EXISTS_NOTIFIED;
    throw error;
  }

  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: {
          name,
          passwordHash,
          emailVerifiedAt: null,
          ...(existing.role === "ADMIN" ? {} : { role }),
        },
      })
    : await prisma.user.create({
        data: { email, name, passwordHash, role, planTier: "STARTER" },
      });

  await prisma.consentRecord.create({
    data: { userId: user.id, version: policy.consentVersion, source: input.source },
  });
  const { recordLegalEvent } = await import("@/lib/legal");
  await recordLegalEvent({
    trigger: "registration",
    context: "registration",
    userId: user.id,
    userRole: user.role,
    ip: input.ip,
  });
  await issueEmailChallenge(user.id);
  return user;
}

/** The signed-in account is the one that owns this email. A link cannot select a different account. */
export function accountEmailMatches(accountEmail: string, submittedEmail: string) {
  const submitted = submittedEmail.trim().toLowerCase();
  return Boolean(submitted) && accountEmail.trim().toLowerCase() === submitted;
}

export async function loginAccount(email: string, password: string) {
  const submitted = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: submitted } });
  if (!user?.passwordHash || !verifyAccountPassword(password, user.passwordHash) || !accountEmailMatches(user.email, submitted)) {
    throw new Error("Email or password is incorrect.");
  }
  if (user.suspendedAt) throw new Error("This account is suspended. Contact Influrios support.");
  if (!user.emailVerifiedAt) {
    // Reuse an unused challenge so the code already in the inbox still works.
    await issueEmailChallenge(user.id);
    const error = new Error("Verify your email before logging in. Use the latest code we emailed you.");
    (error as Error & { code?: string }).code = "unverified";
    throw error;
  }
  await setAccountSession(user.id, { newSignIn: true });
  await attachOnboarding(user.id);
  return user;
}

export async function verifyAccountEmail(email: string, code: string) {
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user) throw new Error(VERIFY_CODE_INVALID);
  const challenge = await activeEmailChallenge(user.id);
  const state = storedCodeState({ stored: challenge?.codeHash, expiresAt: challenge?.expiresAt, attempts: challenge?.attempts });
  if (!challenge || state === "missing" || state === "expired") {
    throw new Error("That code has expired or was replaced. Use Resend code for a new one.");
  }
  if (state === "attempts") throw new Error("Too many wrong codes. Use Resend code for a new one.");
  if (!verifyCodeMatches(challenge.codeHash, { purpose: "account-verify", subjectId: user.id, code })) {
    const attempts = challenge.attempts + 1;
    await prisma.emailChallenge.update({
      where: { id: challenge.id },
      // The last allowed wrong entry ends the code.
      data: { attempts, ...(attempts >= VERIFY_CODE_MAX_ATTEMPTS ? { usedAt: new Date() } : {}) },
    });
    throw new Error(
      attempts >= VERIFY_CODE_MAX_ATTEMPTS ? "Too many wrong codes. Use Resend code for a new one." : VERIFY_CODE_INVALID,
    );
  }
  // Redeem once: a second tab or double submit with the same code finds it already used.
  const redeemed = await prisma.emailChallenge.updateMany({ where: { id: challenge.id, usedAt: null }, data: { usedAt: new Date() } });
  if (redeemed.count !== 1) throw new Error(VERIFY_CODE_INVALID);
  const firstVerification = !user.emailVerifiedAt;
  const verified = await prisma.user.update({
    where: { id: user.id },
    data: { emailVerifiedAt: new Date() },
  });
  await setAccountSession(verified.id, { newSignIn: true });
  await attachOnboarding(verified.id);
  if (firstVerification) {
    const { sendWelcome } = await import("@/lib/email-live");
    await sendWelcome({ email: verified.email, name: verified.name ?? "", role: verified.role }).catch(() => undefined);
  }
  return verified;
}

/**
 * Email a reset/setup link. Works for claim users with no password yet so they can set one.
 * Returns sent:false when mail is unavailable or the address is unknown.
 */
export async function requestPasswordReset(email: string) {
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user) return { sent: false };
  const { mailReady } = await import("@/lib/mail");
  if (!(await mailReady())) return { sent: false };
  const token = randomBytes(24).toString("base64url");
  const row = await prisma.passwordReset.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 1000 * 60 * 30),
    },
  });
  try {
    const { enqueuePasswordResetEmail } = await import("@/lib/jobs");
    const queued = await enqueuePasswordResetEmail(user.email, token);
    if (!queued.queued) {
      await prisma.passwordReset.delete({ where: { id: row.id } });
      return { sent: false };
    }
  } catch (error) {
    await prisma.passwordReset.delete({ where: { id: row.id } }).catch(() => undefined);
    console.error("password reset mail skipped", error);
    return { sent: false };
  }
  return { sent: true };
}

/**
 * Set or replace the member password while already signed in (claim users after email verify). Every other
 * session and every open reset link stops working; this browser gets a fresh session. The member is emailed.
 */
export async function setAccountPassword(userId: string, password: string) {
  const policy = await getSiteConfig();
  const problem = passwordError(password, policy.passwordMinLength);
  if (problem) throw new Error(problem);
  const user = await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: hashAccountPassword(password), sessionVersion: { increment: 1 } },
  });
  await closeOpenResets(userId);
  await setAccountSession(userId);
  await notifyPasswordChanged(user.email);
}

/** Ends every signed-in session for this account, this browser included. */
export async function signOutEverywhere(userId: string) {
  await prisma.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
  await clearAccountSession();
}

async function closeOpenResets(userId: string) {
  await prisma.passwordReset.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
}

async function notifyPasswordChanged(email: string) {
  try {
    const { sendPasswordChanged } = await import("@/lib/email-live");
    await sendPasswordChanged({ email });
  } catch (error) {
    console.error("password change email skipped", error);
  }
}

/**
 * After claim email verification: create/link the member User, mark email verified permanently,
 * and open the account session so nav no longer bounces to login. An account that already has a
 * password is opened only by that password: a 6-digit claim code links the Card to it but does not
 * sign the visitor in (signedIn false), unless they are already signed in to that account.
 */
export async function ensureAccountFromClaimDraft(input: {
  draftId: string;
  email: string;
  name?: string | null;
  verifiedAt?: string | null;
}) {
  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) throw new Error("A valid email is required.");
  const verifiedAt = input.verifiedAt ? new Date(input.verifiedAt) : new Date();
  const existing = await prisma.user.findUnique({ where: { email } });
  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: {
          name: input.name?.trim() || existing.name,
          emailVerifiedAt: existing.emailVerifiedAt ?? verifiedAt,
        },
      })
    : await prisma.user.create({
        data: {
          email,
          name: input.name?.trim() || null,
          role: "CREATOR",
          planTier: "STARTER",
          emailVerifiedAt: verifiedAt,
        },
      });
  await prisma.onboardingSession.update({
    where: { id: input.draftId },
    data: { userId: user.id },
  });
  const current = existing?.passwordHash ? await getAccountSession().catch(() => null) : null;
  const signedIn = !existing?.passwordHash || current?.id === existing.id;
  if (signedIn) {
    await setAccountSession(user.id, { newSignIn: true });
    await attachOnboarding(user.id);
  }
  return Object.assign(user, { signedIn });
}

export async function passwordResetUsable(token: string) {
  const value = token.trim();
  if (!value) return false;
  const row = await prisma.passwordReset.findUnique({ where: { tokenHash: hashToken(value) } });
  return Boolean(row && !row.usedAt && row.expiresAt >= new Date());
}

export async function resetPassword(token: string, password: string) {
  const policy = await getSiteConfig();
  const problem = passwordError(password, policy.passwordMinLength);
  if (problem) throw new Error(problem);
  const row = await prisma.passwordReset.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row || row.usedAt || row.expiresAt < new Date()) throw new Error("This reset link has expired.");
  // Redeem once, then close every other open link for this account.
  const redeemed = await prisma.passwordReset.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (redeemed.count !== 1) throw new Error("This reset link has expired.");
  const user = await prisma.user.update({
    where: { id: row.userId },
    data: { passwordHash: hashAccountPassword(password), emailVerifiedAt: new Date(), sessionVersion: { increment: 1 } },
  });
  await closeOpenResets(row.userId);
  await setAccountSession(row.userId);
  await attachOnboarding(row.userId);
  await notifyPasswordChanged(user.email);
}

async function attachOnboarding(userId: string) {
  try {
    const { attachClaimToUser } = await import("@/lib/claim");
    await attachClaimToUser(userId);
  } catch (error) {
    console.error("onboarding attach skipped", error);
  }
}

/** v is the account's sessionVersion when the session opened; a later bump ends it. */
export function accountSessionToken(userId: string, exp = Date.now() + SESSION_DAYS * 86400000, version = 0): string {
  const body = Buffer.from(JSON.stringify({ userId, v: version, exp }), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

/** A session is live while its version matches the account's. Sessions from before versions count as 0. */
export function sessionVersionMatches(tokenVersion: unknown, accountVersion: number) {
  const version = typeof tokenVersion === "number" && Number.isInteger(tokenVersion) ? tokenVersion : 0;
  return version === accountVersion;
}

/**
 * Start a session on this device. A new sign-in (newSignIn) ends every other session of the account when
 * Admin users > Sign-in security allows one device at a time (src/lib/session-policy.ts).
 */
export async function setAccountSession(userId: string, options?: { newSignIn?: boolean }) {
  const { oneDeviceAtATime } = await import("@/lib/session-policy");
  const current =
    options?.newSignIn && (await oneDeviceAtATime())
      ? await prisma.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } }, select: { sessionVersion: true } })
      : await prisma.user.findUnique({ where: { id: userId }, select: { sessionVersion: true } });
  const token = accountSessionToken(userId, undefined, current?.sessionVersion ?? 0);
  const jar = await cookies();
  const headerStore = await headers();
  jar.set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieIsSecure(headerStore.get("x-forwarded-proto")),
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function clearAccountSession() {
  const jar = await cookies();
  jar.set(COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
}

export async function getAccountSession(): Promise<AccountSession | null> {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  const expected = sign(body);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      userId: string;
      v?: number;
      exp: number;
    };
    if (parsed.exp < Date.now()) return null;
    const user = await prisma.user.findUnique({ where: { id: parsed.userId } });
    if (!user?.emailVerifiedAt || user.suspendedAt) return null;
    if (!sessionVersionMatches(parsed.v, user.sessionVersion)) return null;
    let role = user.role;
    if (role === "BUSINESS" || role === "AGENCY") {
      const { repairMistakenBusinessRole } = await import("@/lib/account-audience");
      const repaired = await repairMistakenBusinessRole(user.id).catch(() => null);
      if (repaired) role = repaired;
    }
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerifiedAt: user.emailVerifiedAt,
      role,
      hasPassword: Boolean(user.passwordHash),
    };
  } catch {
    return null;
  }
}
