/**
 * Email verification codes for sign-up and Card claims.
 *
 * Only an HMAC of a code is stored ("h1:<hex>"), tied to its purpose and subject, so a database read never
 * shows a working code. A code expires after VERIFY_CODE_TTL_MS and stops working after
 * VERIFY_CODE_MAX_ATTEMPTS wrong entries. The growth pages use the same rules (src/lib/marketing/codes.ts).
 */
import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { requireAuthSecret } from "@/lib/app-secret";

export const VERIFY_CODE_TTL_MS = 30 * 60_000;
export const VERIFY_CODE_MAX_ATTEMPTS = 5;

export type VerifyCodePurpose = "account-verify" | "claim-verify";

const PREFIX = "h1:";

export function newVerifyCode() {
  return String(randomInt(100000, 1000000));
}

export function normalizeEnteredCode(code: string) {
  return code.trim().replace(/\s+/g, "");
}

export function hashVerifyCode(purpose: VerifyCodePurpose, subjectId: string, code: string, secret?: string) {
  const key = secret ?? requireAuthSecret("account");
  const mac = createHmac("sha256", key).update(`${purpose}:${subjectId}:${normalizeEnteredCode(code)}`).digest("hex");
  return `${PREFIX}${mac}`;
}

/** True when the entered code is the stored one. A stored value from before hashing is a plain 6-digit code. */
export function verifyCodeMatches(
  stored: string | null | undefined,
  input: { purpose: VerifyCodePurpose; subjectId: string; code: string },
  secret?: string,
) {
  const entered = normalizeEnteredCode(input.code);
  if (!stored || !/^\d{6}$/.test(entered)) return false;
  const expected = Buffer.from(stored);
  const actual = Buffer.from(stored.startsWith(PREFIX) ? hashVerifyCode(input.purpose, input.subjectId, entered, secret) : entered);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export type StoredCodeState = "ok" | "missing" | "expired" | "attempts";

/** Whether a stored code may still be tried. A code with no expiry (stored before expiry existed) counts as expired. */
export function storedCodeState(input: {
  stored: string | null | undefined;
  expiresAt: Date | string | null | undefined;
  attempts: number | null | undefined;
  now?: Date;
}): StoredCodeState {
  if (!input.stored) return "missing";
  const expires = input.expiresAt ? new Date(input.expiresAt) : null;
  const now = input.now ?? new Date();
  if (!expires || Number.isNaN(expires.getTime()) || expires.getTime() <= now.getTime()) return "expired";
  if ((input.attempts ?? 0) >= VERIFY_CODE_MAX_ATTEMPTS) return "attempts";
  return "ok";
}
