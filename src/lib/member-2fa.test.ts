import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readMemberTwoFactorMode, safeReturnPath, stepUpToken, stepUpTokenValid } from "./member-2fa";

const KEY = "step-up-test-key";
const read = (path: string) => readFileSync(path, "utf8");

/** Each sensitive action must call the two-step gate before doing anything else. */
const GATED: Record<string, string[]> = {
  "src/app/payments/actions.ts": ["actionOpenFundingCheckout", "actionStartFundingDeposit", "actionChangeFundingMethod", "actionApproveMilestone", "actionCancelPrefund", "actionAcceptSettlement"],
  "src/app/payments/standard-actions.ts": ["actionApproveAndRelease"],
  "src/app/collaboration/contract/actions.ts": ["actionFundSignedContract"],
  "src/app/collaboration/peer/actions.ts": ["actionSignAndPay"],
  "src/app/collaboration/contracts/[id]/actions.ts": ["actionSignNativeContract"],
  "src/app/billing/actions.ts": ["actionChangeSubscriptionPrice", "actionScheduleIntervalChange", "actionOpenPortal", "actionOpenConnectedAccount", "actionOpenConnect"],
  "src/app/account/billing-actions.ts": ["actionSetAutoRenew"],
  "src/app/creator/earnings/airwallex/actions.ts": ["actionAcceptAirwallexTerms", "actionContinueAirwallexIdentity", "actionSaveAirwallexBank"],
  "src/app/dashboard/kyc/actions.ts": ["actionSubmitDocumentKyc"],
  "src/app/business/verification/actions.ts": ["actionSubmitBusinessVerification"],
  "src/app/business/profile/actions.ts": ["actionSaveBusinessProfile"],
  "src/components/campaign-pages/actions.ts": ["actionBuyCampaignPage"],
  "src/app/creator/featured-actions.ts": ["actionBuyFeatured"],
  "src/app/account/actions.ts": ["actionReplacePassword", "actionSavePersonalDetails", "actionSaveCountry", "actionSaveCommPreference"],
};

describe("member two-step verification (security review M8)", () => {
  it("a confirmation is tied to the account, its session version and a short expiry", () => {
    const now = 1_000_000;
    const token = stepUpToken({ u: "user_1", v: 2, exp: now + 60_000 }, KEY);
    assert.equal(stepUpTokenValid(token, { id: "user_1", sessionVersion: 2 }, now, KEY), true);
    assert.equal(stepUpTokenValid(token, { id: "user_2", sessionVersion: 2 }, now, KEY), false, "another account");
    assert.equal(stepUpTokenValid(token, { id: "user_1", sessionVersion: 3 }, now, KEY), false, "signed out everywhere since");
    assert.equal(stepUpTokenValid(token, { id: "user_1", sessionVersion: 2 }, now + 61_000, KEY), false, "expired");
    assert.equal(stepUpTokenValid(token, { id: "user_1", sessionVersion: 2 }, now, "other-key"), false, "forged");
    const [body] = token.split(".");
    assert.equal(stepUpTokenValid(`${body}.x`, { id: "user_1", sessionVersion: 2 }, now, KEY), false);
  });

  it("returns only to pages on this site", () => {
    assert.equal(safeReturnPath("/payments/abc?x=1"), "/payments/abc?x=1");
    assert.equal(safeReturnPath("https://evil.example/"), "/account?tab=security");
    assert.equal(safeReturnPath("//evil.example"), "/account?tab=security");
    assert.equal(safeReturnPath("/account/confirm?next=/x"), "/account?tab=security");
  });

  it("every sensitive action asks for a fresh code first", () => {
    for (const [path, names] of Object.entries(GATED)) {
      const source = read(path);
      for (const name of names) {
        const start = source.indexOf(`export async function ${name}(`);
        assert.ok(start >= 0, `${path} ${name}`);
        const bodyStart = source.indexOf("{\n", start) + 2;
        const firstLine = source.slice(bodyStart, source.indexOf("\n", bodyStart));
        assert.match(firstLine, /await requireSensitiveStepUp\(/, `${path} ${name}`);
      }
    }
    assert.match(read("src/app/billing/actions.ts"), /if \(signedIn\) await requireSensitiveStepUp\(\{ returnTo \}\)/);
  });

  it("bank, identity and verification pages open only after a code", () => {
    for (const page of ["src/app/dashboard/kyc/page.tsx", "src/app/creator/earnings/airwallex/page.tsx", "src/app/business/verification/page.tsx"]) {
      assert.match(read(page), /await requireSensitiveStepUp\(\{ returnTo:/, page);
    }
  });

  it("codes are rate limited and a lost phone is reset only by an admin", () => {
    const actions = read("src/app/account/two-factor-actions.ts");
    assert.match(actions, /lockoutMessage\("member-2fa"/);
    assert.match(actions, /recordAuthFailure\("member-2fa"/);
    assert.equal(actions.includes("resetMemberAuthenticator"), false);
    assert.match(read("src/app/admin/accounts/actions.ts"), /export async function actionResetMemberTwoFactor[\s\S]{0,120}requireAdminSession\("accounts\.edit"\)/);
  });
});

describe("member two-step verification switch", () => {
  it("is off until an admin turns it on", () => {
    assert.equal(readMemberTwoFactorMode(null), "off");
    assert.equal(readMemberTwoFactorMode({ mode: "off" }), "off");
    assert.equal(readMemberTwoFactorMode({ mode: "bogus" }), "off");
    assert.equal(readMemberTwoFactorMode({ mode: "required" }), "required");
  });
  it("the gate checks the switch after sign-in and before asking for a code", () => {
    const src = read("src/lib/member-2fa.ts");
    const gate = src.slice(src.indexOf("export async function requireSensitiveStepUp"));
    assert.ok(gate.indexOf("getMemberTwoFactorMode()") > gate.indexOf("/login?next="));
    assert.ok(gate.indexOf("getMemberTwoFactorMode()") < gate.indexOf("memberTwoFactorStatus("));
  });
  it("only access.security admins can change it, and it is audited", () => {
    assert.match(read("src/app/admin/mfa-actions.ts"), /actionSaveMemberTwoFactorMode[\s\S]{0,120}requireAdminAction\("access\.security"\)[\s\S]{0,300}member\.2fa_mode/);
  });
});
