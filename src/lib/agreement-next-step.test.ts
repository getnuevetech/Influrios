import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { businessDecisionCount } from "@/lib/collaboration-hub";
import { agreementNextStep } from "@/lib/contract-catalog";

const parties = [
  { name: "Acme Studio", role: "business", status: "pending", userId: "b1", email: "b@acme.test" },
  { name: "Ada Lee", role: "influencer", status: "pending", userId: "i1", email: "ada@test.test" },
];

describe("agreement next step (P1-AUD-11)", () => {
  it("gives each pending signer their own task", () => {
    assert.equal(agreementNextStep({ bucket: "yours", parties, accountId: "i1", email: "ada@test.test", viewerIsBusiness: false }), "Review and sign agreement");
    assert.equal(agreementNextStep({ bucket: "yours", parties, accountId: "b1", email: "b@acme.test", viewerIsBusiness: true }), "Sign agreement");
  });

  it("a signed party waits for the named other party", () => {
    const signedBiz = parties.map((p) => (p.role === "business" ? { ...p, status: "signed" } : p));
    assert.equal(agreementNextStep({ bucket: "others", parties: signedBiz, accountId: "b1", email: "b@acme.test", viewerIsBusiness: true }), "Waiting for Ada Lee to sign");
    const signedInf = parties.map((p) => (p.role === "influencer" ? { ...p, status: "signed" } : p));
    assert.equal(agreementNextStep({ bucket: "others", parties: signedInf, accountId: "i1", email: "ada@test.test", viewerIsBusiness: false }), "Waiting for Acme Studio to sign");
  });

  it("after full signature: influencer told the business acts; business sees funding only when available", () => {
    const all = parties.map((p) => ({ ...p, status: "signed" }));
    assert.equal(agreementNextStep({ bucket: "signed", parties: all, accountId: "i1", email: "ada@test.test", viewerIsBusiness: false }), "Agreement signed. Acme Studio handles the next step.");
    assert.equal(agreementNextStep({ bucket: "signed", parties: all, accountId: "b1", email: "b@acme.test", viewerIsBusiness: true, fundingAvailable: true }), "Agreement signed · fund the collaboration");
    assert.match(String(agreementNextStep({ bucket: "signed", parties: all, accountId: "b1", email: "b@acme.test", viewerIsBusiness: true, fundingAvailable: false })), /funding isn't available/);
    assert.equal(agreementNextStep({ bucket: "signed", parties: all, accountId: "b1", email: "b@acme.test", viewerIsBusiness: true, funded: true }), null);
  });
});

describe("business Collaborations badge (P1-AUD-09)", () => {
  it("counts decisions and agreements to prepare, not every collaboration", () => {
    const rows = [
      { id: "a1", status: "SUBMITTED", fromSlug: "ada", toSlug: null },
      { id: "a2", status: "DECLINED", fromSlug: "bo", toSlug: null },
      { id: "a3", status: "ACCEPTED", fromSlug: "cy", toSlug: null },
      { id: "a4", status: "ACCEPTED", fromSlug: "di", toSlug: null },
      { id: "i1", status: "SENT", fromSlug: null, toSlug: "eve" },
    ];
    assert.equal(businessDecisionCount(rows, new Set(["a4"])), 2);
  });
});
