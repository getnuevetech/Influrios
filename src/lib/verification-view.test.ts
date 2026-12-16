import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { payoutAccountStatus, verificationRows, type InfluencerPayoutFacts } from "./verification-view";

const airwallex = (over: Partial<InfluencerPayoutFacts> = {}): InfluencerPayoutFacts => ({
  gateway: "airwallex",
  gatewayName: "Airwallex",
  setupHref: "/creator/earnings/airwallex",
  bankInsideAccount: false,
  account: null,
  profileBankStatus: "UNVERIFIED",
  returned: false,
  ...over,
});

const find = (rows: ReturnType<typeof verificationRows>, key: string) => rows.find((row) => row.key === key)!;

describe("verification page rows", () => {
  it("reads each influencer check from where it is done, never from a stored 'in review'", () => {
    const rows = verificationRows({ business: false, emailVerified: true, identity: "verified", businessVerification: "not_started", payout: airwallex() });
    assert.deepEqual(rows.map((row) => row.key), ["email", "individual_identity", "tax_information", "connect", "bank"]);
    assert.equal(find(rows, "email").action, null);
    assert.equal(find(rows, "tax_information").status, "not_needed");
    assert.equal(find(rows, "tax_information").action, null);
    assert.deepEqual(find(rows, "connect").action, { href: "/creator/earnings/airwallex", label: "Set up payout account" });
    assert.equal(find(rows, "bank").status, "not_started");
    assert.equal(find(rows, "bank").action, null);
    assert.match(find(rows, "bank").note, /once your payout account is open/);
    for (const row of rows) assert.doesNotMatch(`${row.description} ${row.note}`, /does not move money/);
  });

  it("follows the gateway account: open account lets the bank be added; a saved beneficiary is verified", () => {
    const open = verificationRows({ business: false, emailVerified: true, identity: "verified", businessVerification: "not_started", payout: airwallex({ account: { status: "UNVERIFIED", beneficiaryId: "", nameCheck: "unchecked" } }) });
    assert.equal(find(open, "connect").status, "in_progress");
    assert.equal(find(open, "connect").action?.label, "Resume payout setup");
    assert.equal(find(open, "bank").action?.label, "Add bank account");
    const saved = verificationRows({ business: false, emailVerified: true, identity: "verified", businessVerification: "not_started", payout: airwallex({ account: { status: "VERIFIED", beneficiaryId: "ben_1", nameCheck: "match" } }) });
    assert.equal(find(saved, "connect").status, "verified");
    assert.equal(find(saved, "bank").status, "verified");
    const mismatch = verificationRows({ business: false, emailVerified: true, identity: "verified", businessVerification: "not_started", payout: airwallex({ account: { status: "VERIFIED", beneficiaryId: "ben_1", nameCheck: "mismatch" } }) });
    assert.equal(find(mismatch, "bank").status, "action_required");
  });

  it("maps gateway statuses and sends Stripe countries to the earnings payout panel", () => {
    assert.equal(payoutAccountStatus("PENDING"), "in_review");
    assert.equal(payoutAccountStatus("RESTRICTED"), "action_required");
    assert.equal(payoutAccountStatus(""), "not_started");
    const rows = verificationRows({ business: false, emailVerified: false, identity: "in_review", businessVerification: "not_started", payout: { ...airwallex(), gateway: "stripe", gatewayName: "Stripe", setupHref: "/creator/earnings#payouts", bankInsideAccount: true, account: { status: "VERIFIED", beneficiaryId: "", nameCheck: "unchecked" } } });
    assert.equal(find(rows, "email").action?.href, "/account/verify");
    assert.equal(find(rows, "individual_identity").action, null);
    assert.equal(find(rows, "bank").status, "verified");
  });

  it("shows business checks from business verification and no payout rows", () => {
    const rows = verificationRows({ business: true, emailVerified: true, identity: "in_review", businessVerification: "in_review", payout: null });
    assert.deepEqual(rows.map((row) => row.key), ["email", "individual_identity", "entity", "authority", "tax_information"]);
    assert.equal(find(rows, "entity").action, null);
  });
});
