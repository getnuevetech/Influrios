/**
 * Auth attempt lockout (Phase N / W1).
 * Durable in Postgres so multi-instance / restart cannot reset the window.
 * Unit tests force the in-memory store via resetAuthLockoutsForTests().
 */
import { prisma } from "@/lib/db";

export type AuthLockScope =
  | "admin-login"
  | "account-login"
  | "register"
  | "account-verify"
  | "claim-verify"
  | "password-reset"
  | "intake-code"
  | "intelligence-export"
  /** Code emails sent: each send counts, so an email or a visitor gets at most a few codes per window. */
  | "verify-send"
  | "claim-send"
  /** Codes from a member authenticator app, per account. */
  | "member-2fa";

type Bucket = {
  fails: number;
  windowStarted: number;
  lockedUntil: number;
};

const buckets = new Map<string, Bucket>();

export const AUTH_LOCK_MAX_FAILS = 5;
export const AUTH_LOCK_WINDOW_MS = 15 * 60_000;
export const AUTH_LOCK_MS = 15 * 60_000;
/** Intelligence export: 20 downloads / 15 minutes per account. */
export const EXPORT_LOCK_MAX_FAILS = 20;
/**
 * Failures per email / draft across every IP address. Stops guessing from many addresses
 * (or a forged X-Forwarded-For) once the per-IP buckets stop being enough.
 */
export const AUTH_SUBJECT_MAX_FAILS = 20;
/** Code emails per email address, from every visitor together, in one window. */
export const CODE_SEND_MAX_PER_EMAIL = 5;
/** Bucket "IP" that counts a subject's failures from all addresses. */
const ANY_IP = "*any*";

const GENERIC_FAIL = "Too many attempts. Try again later.";

let forceMemory = false;

function bucketKey(scope: AuthLockScope, ip: string, id: string) {
  return `${scope}:${ip || "unknown"}:${(id || "").trim().toLowerCase().slice(0, 200)}`;
}

function subjectOf(id: string) {
  return (id || "").trim().toLowerCase().slice(0, 200) || "unknown";
}

function ipOf(ip: string) {
  return (ip || "unknown").trim().slice(0, 120) || "unknown";
}

function pruneMemory(now: number) {
  if (buckets.size < 500) return;
  for (const [k, bucket] of buckets) {
    if (bucket.lockedUntil < now && now - bucket.windowStarted > AUTH_LOCK_WINDOW_MS) {
      buckets.delete(k);
    }
  }
}

function maxFailsFor(scope: AuthLockScope, ip = "") {
  if (scope === "intelligence-export") return EXPORT_LOCK_MAX_FAILS;
  if (scope === "verify-send" || scope === "claim-send") return ip === ANY_IP ? CODE_SEND_MAX_PER_EMAIL : AUTH_LOCK_MAX_FAILS;
  return ip === ANY_IP ? AUTH_SUBJECT_MAX_FAILS : AUTH_LOCK_MAX_FAILS;
}

/** The per-IP bucket, plus a per-subject bucket for sign-in style scopes. */
function ipsFor(scope: AuthLockScope, ip: string) {
  return scope === "intelligence-export" ? [ip] : [ip, ANY_IP];
}

function memoryMessage(scope: AuthLockScope, ip: string, id: string, now: number): string | null {
  pruneMemory(now);
  const bucket = buckets.get(bucketKey(scope, ip, id));
  if (!bucket) return null;
  if (bucket.lockedUntil > now) return GENERIC_FAIL;
  return null;
}

function memoryFailure(scope: AuthLockScope, ip: string, id: string, now: number) {
  pruneMemory(now);
  const k = bucketKey(scope, ip, id);
  const current = buckets.get(k);
  const max = maxFailsFor(scope, ip);
  if (!current || now - current.windowStarted > AUTH_LOCK_WINDOW_MS) {
    buckets.set(k, { fails: 1, windowStarted: now, lockedUntil: 0 });
    return;
  }
  current.fails += 1;
  if (current.fails >= max) {
    current.lockedUntil = now + AUTH_LOCK_MS;
  }
}

function memorySuccess(scope: AuthLockScope, ip: string, id: string) {
  buckets.delete(bucketKey(scope, ip, id));
}

async function dbMessage(scope: AuthLockScope, ip: string, id: string, now: number): Promise<string | null> {
  const row = await prisma.authLockout.findUnique({
    where: { scope_ip_subject: { scope, ip: ipOf(ip), subject: subjectOf(id) } },
  });
  if (!row) return null;
  if (row.lockedUntil && row.lockedUntil.getTime() > now) return GENERIC_FAIL;
  return null;
}

async function dbFailure(scope: AuthLockScope, ip: string, id: string, now: number) {
  const key = { scope, ip: ipOf(ip), subject: subjectOf(id) };
  const max = maxFailsFor(scope, ip);
  const existing = await prisma.authLockout.findUnique({ where: { scope_ip_subject: key } });
  if (!existing || now - existing.windowStarted.getTime() > AUTH_LOCK_WINDOW_MS) {
    await prisma.authLockout.upsert({
      where: { scope_ip_subject: key },
      create: {
        scope: key.scope,
        ip: key.ip,
        subject: key.subject,
        fails: 1,
        windowStarted: new Date(now),
        lockedUntil: null,
      },
      update: {
        fails: 1,
        windowStarted: new Date(now),
        lockedUntil: null,
      },
    });
    return;
  }
  const fails = existing.fails + 1;
  const lockedUntil = fails >= max ? new Date(now + AUTH_LOCK_MS) : existing.lockedUntil;
  await prisma.authLockout.update({
    where: { scope_ip_subject: key },
    data: { fails, lockedUntil },
  });
}

async function dbSuccess(scope: AuthLockScope, ip: string, id: string) {
  await prisma.authLockout
    .delete({
      where: { scope_ip_subject: { scope, ip: ipOf(ip), subject: subjectOf(id) } },
    })
    .catch(() => undefined);
}

/** Returns a generic error message when locked; null when allowed. */
export async function lockoutMessage(
  scope: AuthLockScope,
  ip: string,
  id: string,
  now = Date.now(),
): Promise<string | null> {
  for (const bucketIp of ipsFor(scope, ip)) {
    const message = await lockoutMessageFor(scope, bucketIp, id, now);
    if (message) return message;
  }
  return null;
}

async function lockoutMessageFor(scope: AuthLockScope, ip: string, id: string, now: number): Promise<string | null> {
  if (forceMemory) return memoryMessage(scope, ip, id, now);
  try {
    return await dbMessage(scope, ip, id, now);
  } catch {
    return memoryMessage(scope, ip, id, now);
  }
}

export async function recordAuthFailure(scope: AuthLockScope, ip: string, id: string, now = Date.now()) {
  for (const bucketIp of ipsFor(scope, ip)) await recordAuthFailureFor(scope, bucketIp, id, now);
}

async function recordAuthFailureFor(scope: AuthLockScope, ip: string, id: string, now: number) {
  if (forceMemory) {
    memoryFailure(scope, ip, id, now);
    return;
  }
  try {
    await dbFailure(scope, ip, id, now);
  } catch {
    memoryFailure(scope, ip, id, now);
  }
}

export async function recordAuthSuccess(scope: AuthLockScope, ip: string, id: string) {
  for (const bucketIp of ipsFor(scope, ip)) await recordAuthSuccessFor(scope, bucketIp, id);
}

async function recordAuthSuccessFor(scope: AuthLockScope, ip: string, id: string) {
  if (forceMemory) {
    memorySuccess(scope, ip, id);
    return;
  }
  try {
    await dbSuccess(scope, ip, id);
  } catch {
    memorySuccess(scope, ip, id);
  }
}

/** Test helper — clears buckets and forces the in-memory store. */
export function resetAuthLockoutsForTests() {
  forceMemory = true;
  buckets.clear();
}

export const AUTH_LOCKOUT_GENERIC_MESSAGE = GENERIC_FAIL;
