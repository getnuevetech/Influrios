import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { completedFunnel, OPEN_REVIEW_STATUSES } from "./marketing/store";

describe("Marketing accounts after signup", () => {
  it("names the funnel each account came from", () => {
    assert.equal(completedFunnel({ kind: "influencer", card: { id: "c" }, ideas: [{}] }), "card");
    assert.equal(completedFunnel({ kind: "business", card: null }), "business");
    assert.equal(completedFunnel({ kind: "influencer", card: null, ideas: [{}] }), "influencer");
    assert.equal(completedFunnel({ kind: "influencer", card: null, ideas: [], concepts: [{}] }), "global");
  });
  it("keeps a business brief only while its review is open", () => {
    assert.deepEqual([...OPEN_REVIEW_STATUSES], ["new", "in_review"]);
  });
  it("closes a Card-less account once the email has a member account", () => {
    const store = readFileSync("src/lib/marketing/store.ts", "utf8");
    const reconcile = store.slice(store.indexOf("export async function reconcileAccount"), store.indexOf("export const OPEN_REVIEW_STATUSES"));
    assert.match(reconcile, /if \(!account\.card\) \{[\s\S]*mainUserExists\(account\.email\)[\s\S]*reviewRequests\.length[\s\S]*marketingAccount\.delete/);
  });
  it("deletes leftover drafts and codes with the account, on every path", () => {
    const store = readFileSync("src/lib/marketing/store.ts", "utf8");
    assert.equal((store.match(/await purgeAccountLeftovers\(tx, account\)/g) ?? []).length, 3);
    assert.match(store, /marketingCardDraft\.deleteMany\(\{ where: \{ accountId: account\.id \} \}\)/);
    assert.match(store, /marketingCode\.deleteMany\(\{ where: \{ emailHash: account\.emailHash \} \}\)/);
    assert.match(store, /if \(action === "delete"\) \{\n\s+await deleteMarketingAccount\(id\)/);
  });
});

describe("Signup after a marketing page", () => {
  it("fills in the email already verified on the marketing page", () => {
    for (const page of ["get-your-card", "collab-ideas", "global-collab"]) {
      const actions = readFileSync(`src/app/${page}/actions.ts`, "utf8");
      assert.match(actions, /await prefillClaimEmail\(draftId, account\.email\)/, page);
    }
    const store = readFileSync("src/lib/marketing/store.ts", "utf8");
    assert.match(store, /onboardingSession\.updateMany\(\{ where: \{ id: draftId, email: null \}/);
    const signup = readFileSync("src/app/signup/page.tsx", "utf8");
    assert.match(signup, /params\.source === "marketing_business"/);
    assert.match(signup, /defaultValue=\{marketingAccount\?\.email \?\? undefined\}/);
  });
  it("moves the temporary account right after email verification and Card publish", () => {
    const claim = readFileSync("src/app/claim/actions.ts", "utf8");
    assert.equal((claim.match(/closeMarketingAccountForEmail\(/g) ?? []).length, 2);
    const account = readFileSync("src/app/account/actions.ts", "utf8");
    assert.match(account, /closeMarketingAccountForEmail\(user\?\.email\)/);
    // Registering alone (email not verified yet) must not close anyone's temporary account.
    const register = account.slice(account.indexOf("export async function actionRegister"), account.indexOf("export async function actionLogin"));
    assert.doesNotMatch(register, /closeMarketingAccountForEmail/);
  });
});
