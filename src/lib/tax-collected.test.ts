import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupTaxCollected, taxCollectedCsv, type TaxMovementRow } from "./tax-collected";

const row = (patch: Partial<TaxMovementRow>): TaxMovementRow => ({
  id: "m",
  gateway: "airwallex",
  kind: "tax_transfer",
  status: "settled",
  amountCents: 0,
  currency: "USD",
  fundingId: "",
  subscriptionRef: "",
  failureReason: "",
  createdAt: new Date("2026-12-03T10:00:00Z"),
  detailsJson: {},
  ...patch,
});

describe("tax collected for filing", () => {
  it("adds up tax moved by month, gateway, type and jurisdiction, less refund returns; ignores failed transfers", () => {
    const lines = groupTaxCollected([
      row({ fundingId: "f1", amountCents: 500, detailsJson: { taxType: "business_fee_tax", jurisdiction: "US-CA", liableParty: "business" } }),
      row({ fundingId: "f2", amountCents: 300, detailsJson: { taxType: "business_fee_tax", jurisdiction: "US-CA" } }),
      row({ fundingId: "f1", kind: "tax_reversal", amountCents: 250 }),
      row({ subscriptionRef: "charge_1", amountCents: 133, detailsJson: { taxType: "subscription_tax" } }),
      row({ fundingId: "f3", amountCents: 999, status: "failed", detailsJson: { taxType: "business_fee_tax", jurisdiction: "US-CA" } }),
      row({ gateway: "stripe", fundingId: "f4", amountCents: 70, createdAt: new Date("2026-11-30T23:00:00Z"), detailsJson: { taxType: "withholding", jurisdiction: "US" } }),
    ]);
    assert.deepEqual(
      lines.map((line) => [line.month, line.gateway, line.taxType, line.jurisdiction, line.collectedCents, line.reversedCents, line.netCents]),
      [
        ["2026-12", "airwallex", "business_fee_tax", "US-CA", 800, 250, 550],
        ["2026-12", "airwallex", "subscription_tax", "", 133, 0, 133],
        ["2026-11", "stripe", "withholding", "US", 70, 0, 70],
      ],
    );
  });

  it("exports each transfer with its tax details, refund returns as negative amounts", () => {
    const csv = taxCollectedCsv([
      row({ fundingId: "f1", amountCents: 500, detailsJson: { taxType: "business_fee_tax", jurisdiction: "US-CA", liableParty: "business", rateBps: 500, taxableBaseCents: 10_000 } }),
      row({ fundingId: "f1", kind: "tax_reversal", amountCents: 250 }),
    ]).split("\n");
    assert.equal(csv[0], "Date,Gateway,Kind,Status,Amount,Currency,Tax type,Liable party,Jurisdiction,Rate (bps),Taxable base,Deal,Subscription payment,Failure");
    assert.match(csv[1]!, /Collected,settled,5\.00,USD,business_fee_tax,business,US-CA,500,100\.00,f1/);
    assert.match(csv[2]!, /Returned for refund,settled,-2\.50,USD/);
  });
});
