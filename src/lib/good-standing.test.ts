import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { goodStanding } from "./good-standing";

const kora = (nameCheck: string) => ({ gateway: "kora", externalAccountId: "kora_c1", status: "PENDING", beneficiaryId: "bank|NG|058|0123456789", nameCheck });

describe("good standing", () => {
  it("needs both an ID pass and a bank pass", () => {
    assert.deepEqual(goodStanding({ identityVerified: true, accounts: [kora("match")] }).reasons, []);
    assert.equal(goodStanding({ identityVerified: false, accounts: [kora("match")] }).idPass, false);
    assert.equal(goodStanding({ identityVerified: true, accounts: [kora("unchecked")] }).bankPass, false);
    assert.equal(goodStanding({ identityVerified: true, accounts: [kora("mismatch")] }).bankPass, false);
  });

  it("accepts a gateway that cannot report the name (confirmed with two-step verification)", () => {
    assert.equal(goodStanding({ identityVerified: true, accounts: [kora("cannot_verify")] }).bankPass, true);
  });

  it("lets admin clear or block the bank check", () => {
    assert.equal(goodStanding({ identityVerified: true, accounts: [kora("unchecked")], nameOverride: "clear" }).bankPass, true);
    assert.equal(goodStanding({ identityVerified: true, accounts: [kora("match")], nameOverride: "block" }).bankPass, false);
  });

  it("counts a verified Stripe account as both passes", () => {
    const stripe = { gateway: "stripe", externalAccountId: "acct_123", status: "VERIFIED", beneficiaryId: null, nameCheck: "unchecked" };
    assert.deepEqual(goodStanding({ identityVerified: false, accounts: [stripe] }), { idPass: true, bankPass: true, reasons: [] });
  });
});
