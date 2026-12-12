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
