import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { displayCheckoutStatus, type CheckoutSessionRecord } from "./billing";
import { buildContractLedgerRow } from "./contract-ledger";
import { summarizeLedger, summarizeLedgerReport } from "./ledger";
import { routeMissing } from "./route-readiness";

describe("payout release reasons (M1)", () => {
  it("records a reason on every skipped payout instead of skipping silently", () => {
    const src = readFileSync("src/lib/jobs.ts", "utf8");
    assert.match(src, /Automatic provider send is off/);
    assert.match(src, /Waiting for release approval/);
    assert.match(src, /A send for this payout is already recorded/);
    assert.equal(/if \(!onlyMilestoneId && !providerOn\) continue;/.test(src), false);
    assert.match(readFileSync("src/app/admin/marketplace/page.tsx", "utf8"), /STUCK_MS/);
  });
});

describe("ledger fees (M2)", () => {
  it("counts Stripe fee settlements in the totals and the monthly report", () => {
    const totals = summarizeLedger([
      {
        currency: "USD",
        grossCents: 10_000,
        feeType: "platform_service",
        entries: [
          { kind: "hold", amountCents: 10_000 },
          { kind: "fee_settled", amountCents: 750 },
        ],
      },
    ]);
    assert.equal(totals[0]?.feeCents, 750);
    const report = summarizeLedgerReport([
      { currency: "USD", kind: "fee_settled", amountCents: 750, createdAt: new Date("2026-11-25T00:00:00Z") },
    ]);
    assert.equal(report[0]?.feeCents, 750);
  });
});

describe("contract ledger references (CL2)", () => {
  it("gives each movement its own reference", () => {
    const at = new Date("2026-11-25T00:00:00Z");
    const row = buildContractLedgerRow({
      id: "f1",
      position: 3,
      title: "Two milestones",
      businessName: "Biz",
      influencerName: "Inf",
      currency: "USD",
      createdAt: at,
      grossCents: 1_000,
      feeCents: 0,
      feeSnapshotJson: {},
      awaitingPayoutCents: 0,
      entries: [
        { id: "h", kind: "hold", amountCents: 1_000, party: "", milestoneId: null, createdAt: at },
        { id: "r1", kind: "release", amountCents: 500, party: "Influencer", milestoneId: "m1", createdAt: at },
        { id: "r2", kind: "release", amountCents: 500, party: "Influencer", milestoneId: "m2", createdAt: at },
      ],
    });
    const refs = row.movements.map((m) => m.reference);
    assert.equal(new Set(refs).size, refs.length);
  });
});

describe("country route readiness (PS1)", () => {
  const ctx = { enabledGateways: new Set(["stripe"]), readyHolding: new Set(["stripe"]) };
  it("is ready only when collection, holding and payout are all set up", () => {
    assert.deepEqual(
      routeMissing({ countryCode: "US", blockedReason: null, collectionProvider: "stripe", holdingProvider: "stripe", payoutGatewayActive: true }, ctx),
      [],
    );
    const ng = routeMissing(
      { countryCode: "NG", blockedReason: null, collectionProvider: "airwallex", holdingProvider: "primary", payoutGatewayActive: true },
      ctx,
    );
    // The collecting gateway holds the deal, so the old "primary" holding slot is not checked for it.
    assert.equal(ng.length, 1);
    assert.match(ng[0]!, /airwallex/);
    const other = routeMissing(
      { countryCode: "ZZ", blockedReason: null, collectionProvider: "flutterwave", holdingProvider: "primary", payoutGatewayActive: true },
      ctx,
    );
    assert.ok(other.some((gap) => /primary/.test(gap)));
    assert.deepEqual(
      routeMissing({ countryCode: "X", blockedReason: "suspended", collectionProvider: null, holdingProvider: null, payoutGatewayActive: false }, ctx),
      [],
    );
  });
});

describe("billing list (BI1)", () => {
  it("shows a day-old open checkout as expired in the admin list", () => {
    const base = { id: "c1", sku: "creator-plus", mode: "stripe", status: "open", billingInterval: "month" } as unknown as CheckoutSessionRecord;
    const now = Date.parse("2026-12-02T12:00:00Z");
    assert.equal(displayCheckoutStatus({ ...base, createdAt: "2026-11-08T12:00:00Z" }, now).status, "canceled");
    assert.equal(displayCheckoutStatus({ ...base, createdAt: "2026-12-02T08:00:00Z" }, now).status, "open");
  });
});
