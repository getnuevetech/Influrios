/**
 * Purpose-scoped email codes for the marketing pages.
 *
 * A code is tied to one purpose (save a Card, return to a temporary account), one subject (the draft or
 * the email hash) and, for a guest, the browser that asked for it. Only an HMAC of the code is stored. A code
 * works once, expires after CODE_TTL_MINUTES and stops working after MAX_ATTEMPTS wrong entries.
 */
import { createHash, createHmac, randomInt, timingSafeEqual } from "crypto";
import { requireAuthSecret } from "@/lib/app-secret";
import { prisma } from "@/lib/db";

export const CHALLENGE_PURPOSES = ["card_save", "card_return", "ideas_save", "ideas_return", "brief_save", "brief_return", "concept_save", "concept_return"] as const;
export type ChallengePurpose = (typeof CHALLENGE_PURPOSES)[number];

export const CODE_TTL_MINUTES = 15;
export const MAX_ATTEMPTS = 5;
/** Sends allowed per subject, and per email address, in SEND_WINDOW_MINUTES. */
export const MAX_SENDS_PER_SUBJECT = 3;
export const MAX_SENDS_PER_EMAIL = 5;
export const SEND_WINDOW_MINUTES = 15;

export function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

export function looksLikeEmail(value: string) {
  const email = normalizeEmail(value);
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
}

export function hashEmail(email: string) {
  return createHash("sha256").update(`marketing-email:${normalizeEmail(email)}`).digest("hex");
}

export function hashCode(input: { purpose: ChallengePurpose; subjectId: string; code: string }, secret?: string) {
  const key = secret ?? requireAuthSecret("account");
  return createHmac("sha256", key).update(`${input.purpose}:${input.subjectId}:${input.code}`).digest("hex");
}

export function normalizeCode(value: string) {
  return value.replace(/\s+/g, "").trim();
}

export function newCode() {
  return String(randomInt(100000, 1000000));
}

export type ChallengeRow = {
  purpose: string;
  subjectId: string;
  codeHash: string;
  attempts: number;
  guestKeyHash: string;
  expiresAt: Date;
  usedAt: Date | null;
};

export type ChallengeCheck =
  | { ok: true }
  | { ok: false; reason: "missing" | "used" | "expired" | "attempts" | "browser" | "wrong" | "format" };

/** Decides whether an entered code redeems this challenge. Pure, so every refusal is unit tested. */
export function checkChallenge(
  row: ChallengeRow | null,
  input: { purpose: ChallengePurpose; subjectId: string; code: string; guestKeyHash: string; now: Date },
  secret?: string,
): ChallengeCheck {
  const code = normalizeCode(input.code);
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: "format" };
  if (!row || row.purpose !== input.purpose || row.subjectId !== input.subjectId) return { ok: false, reason: "missing" };
  if (row.usedAt) return { ok: false, reason: "used" };
  if (row.expiresAt.getTime() <= input.now.getTime()) return { ok: false, reason: "expired" };
  if (row.attempts >= MAX_ATTEMPTS) return { ok: false, reason: "attempts" };
  if (row.guestKeyHash && row.guestKeyHash !== input.guestKeyHash) return { ok: false, reason: "browser" };
  const expected = Buffer.from(row.codeHash, "hex");
  const actual = Buffer.from(hashCode({ purpose: input.purpose, subjectId: input.subjectId, code }, secret), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return { ok: false, reason: "wrong" };
  return { ok: true };
}

/** What the person reads. The same words for a wrong, used or unknown code, so nothing leaks. */
export function challengeMessage(reason: Exclude<ChallengeCheck, { ok: true }>["reason"]) {
  if (reason === "format") return "Enter the 6-digit code from the email.";
  if (reason === "expired") return "That code has expired. Ask for a new code.";
  if (reason === "attempts") return "Too many wrong codes. Ask for a new code.";
  if (reason === "browser") return "Open the code in the browser where you asked for it.";
  return "That code did not work. Check the email or ask for a new code.";
}

export function sendAllowed(input: { subjectSends: number; emailSends: number }) {
  return input.subjectSends < MAX_SENDS_PER_SUBJECT && input.emailSends < MAX_SENDS_PER_EMAIL;
}

/**
 * Stores a new code and returns it for mailing. Earlier unused codes for the same purpose and subject stop
 * working. Returns null when the send limit is reached.
 */
export async function issueChallenge(input: {
  purpose: ChallengePurpose;
  subjectId: string;
  email: string;
  guestKeyHash?: string;
  now?: Date;
}): Promise<{ code: string; expiresAt: Date } | null> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  const emailHash = hashEmail(email);
  const since = new Date(now.getTime() - SEND_WINDOW_MINUTES * 60_000);
  const [subjectSends, emailSends] = await Promise.all([
    prisma.marketingCode.count({
      where: { purpose: input.purpose, subjectId: input.subjectId, createdAt: { gte: since } },
    }),
    prisma.marketingCode.count({ where: { emailHash, createdAt: { gte: since } } }),
  ]);
  if (!sendAllowed({ subjectSends, emailSends })) return null;
  await prisma.marketingCode.updateMany({
    where: { purpose: input.purpose, subjectId: input.subjectId, usedAt: null },
    data: { usedAt: now },
  });
  const code = newCode();
  const expiresAt = new Date(now.getTime() + CODE_TTL_MINUTES * 60_000);
  await prisma.marketingCode.create({
    data: {
      purpose: input.purpose,
      subjectId: input.subjectId,
      email,
      emailHash,
      codeHash: hashCode({ purpose: input.purpose, subjectId: input.subjectId, code }),
      guestKeyHash: input.guestKeyHash ?? "",
      expiresAt,
    },
  });
  return { code, expiresAt };
}

/**
 * Redeems the latest code for this purpose and subject. A right code is marked used in the same update
 * that checks it is still unused, so a double submit or a second tab redeems it only once.
 */
export async function redeemChallenge(input: {
  purpose: ChallengePurpose;
  subjectId: string;
  code: string;
  guestKeyHash?: string;
  now?: Date;
}): Promise<{ ok: true; email: string } | { ok: false; message: string }> {
  const now = input.now ?? new Date();
  const row = await prisma.marketingCode.findFirst({
    where: { purpose: input.purpose, subjectId: input.subjectId },
    orderBy: { createdAt: "desc" },
  });
  const check = checkChallenge(row, {
    purpose: input.purpose,
    subjectId: input.subjectId,
    code: input.code,
    guestKeyHash: input.guestKeyHash ?? "",
    now,
  });
  if (!check.ok) {
    if (row && check.reason === "wrong") {
      await prisma.marketingCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    }
    return { ok: false, message: challengeMessage(check.reason) };
  }
  const claimed = await prisma.marketingCode.updateMany({
    where: { id: row!.id, usedAt: null },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return { ok: false, message: challengeMessage("used") };
  return { ok: true, email: row!.email };
}
