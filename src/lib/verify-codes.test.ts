import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  VERIFY_CODE_MAX_ATTEMPTS,
  hashVerifyCode,
  newVerifyCode,
  storedCodeState,
  verifyCodeMatches,
} from "./verify-codes";

const SECRET = "test-secret";
const read = (path: string) => readFileSync(path, "utf8");

describe("verification codes (security review H1-H3)", () => {
  it("stores only a hash tied to purpose and subject", () => {
    const code = newVerifyCode();
    assert.match(code, /^\d{6}$/);
    const stored = hashVerifyCode("claim-verify", "draft_1", code, SECRET);
    assert.ok(stored.startsWith("h1:"));
    assert.equal(stored.includes(code), false);
    assert.equal(verifyCodeMatches(stored, { purpose: "claim-verify", subjectId: "draft_1", code: ` ${code.slice(0, 3)} ${code.slice(3)} ` }, SECRET), true);
    assert.equal(verifyCodeMatches(stored, { purpose: "claim-verify", subjectId: "draft_2", code }, SECRET), false);
    assert.equal(verifyCodeMatches(stored, { purpose: "account-verify", subjectId: "draft_1", code }, SECRET), false);
    assert.equal(verifyCodeMatches(stored, { purpose: "claim-verify", subjectId: "draft_1", code: "abc" }, SECRET), false);
  });

  it("still accepts a plain code stored before hashing, within its expiry", () => {
    assert.equal(verifyCodeMatches("123456", { purpose: "account-verify", subjectId: "u1", code: "123456" }, SECRET), true);
    assert.equal(verifyCodeMatches("123456", { purpose: "account-verify", subjectId: "u1", code: "123457" }, SECRET), false);
  });

  it("expires codes, treats a code without expiry as expired, and stops after the wrong-entry limit", () => {
    const now = new Date("2026-12-16T06:00:00Z");
    const later = new Date("2026-12-16T06:20:00Z");
    assert.equal(storedCodeState({ stored: "h1:x", expiresAt: later, attempts: 0, now }), "ok");
    assert.equal(storedCodeState({ stored: "h1:x", expiresAt: now, attempts: 0, now }), "expired");
    assert.equal(storedCodeState({ stored: "h1:x", expiresAt: undefined, attempts: 0, now }), "expired");
    assert.equal(storedCodeState({ stored: undefined, expiresAt: later, attempts: 0, now }), "missing");
    assert.equal(storedCodeState({ stored: "h1:x", expiresAt: later, attempts: VERIFY_CODE_MAX_ATTEMPTS, now }), "attempts");
  });

  it("resend never clears the wrong-code count and is send-limited", () => {
    const actions = read("src/app/account/actions.ts");
    const resend = actions.slice(actions.indexOf("export async function actionResendVerification"), actions.indexOf("export async function actionRequestReset"));
    assert.equal(resend.includes("recordAuthSuccess"), false);
    assert.match(resend, /lockoutMessage\("verify-send"/);
    assert.match(resend, /recordAuthFailure\("verify-send"/);
  });

  it("claim codes are limited per email across claims, and sends are limited", () => {
    const actions = read("src/app/claim/actions.ts");
    assert.match(actions, /lockoutMessage\("claim-verify", ip, emailKey\)/);
    assert.match(actions, /recordAuthFailure\("claim-verify", ip, emailKey\)/);
    assert.match(actions, /lockoutMessage\("claim-send"/);
    const claim = read("src/lib/claim.ts");
    assert.match(claim, /hashVerifyCode\("claim-verify", draft\.id, code\)/);
    assert.equal(claim.includes("randomInt(100000, 1000000)"), false);
  });

  it("a claim code never signs in to an account that has a password", () => {
    const accounts = read("src/lib/accounts.ts");
    const ensure = accounts.slice(accounts.indexOf("export async function ensureAccountFromClaimDraft"), accounts.indexOf("export async function passwordResetUsable"));
    assert.match(ensure, /const signedIn = !existing\?\.passwordHash \|\| current\?\.id === existing\.id;/);
    assert.match(ensure, /if \(signedIn\) \{\n\s+await setAccountSession/);
  });

  it("sign-up never changes a verified account and answers the same either way", () => {
    const accounts = read("src/lib/accounts.ts");
    const register = accounts.slice(accounts.indexOf("export async function registerAccount"), accounts.indexOf("export function accountEmailMatches"));
    assert.match(register, /if \(existing\?\.emailVerifiedAt\) \{/);
    assert.match(register, /requestPasswordReset\(email\)/);
    assert.equal(register.includes("already exists"), false);
    const business = read("src/app/business/signup-actions.ts");
    assert.match(business, /ACCOUNT_EXISTS_NOTIFIED\) redirect\(verifyPath\)/);
    assert.match(business, /lockoutMessage\("register"/);
    assert.equal(accounts.includes("Account not found"), false);
  });
});
