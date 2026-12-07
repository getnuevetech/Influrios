import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "./db";
import { setStripeTransportForTests } from "./stripe-admin";
import { dealTaxKey, dealTaxTransfers, moveDealTaxToTaxAccount } from "./tax-transfers";

const taxedQuote = {
  agreementVersion: 2,
  currency: "USD",
  businessPaysCents: 105_000,
  influencerReceivesCents: 79_000,
  businessPlatformFeeCents: 10_000,
  influencerPlatformFeeCents: 10_000,
  businessTaxCents: 500,
  influencerTaxCents: 1_000,
  taxLines: [
    { type: "business_fee_tax", ruleVersion: "us-5", basisCents: 10_000, amountCents: 500, currency: "USD", liableParty: "business", disposition: "collect" },
    { type: "influencer_fee_tax", ruleVersion: "us-5", basisCents: 10_000, amountCents: 500, currency: "USD", liableParty: "influencer", disposition: "collect" },
    { type: "withholding", ruleVersion: "w-1", basisCents: 50_000, amountCents: 500, currency: "USD", liableParty: "influencer", disposition: "withhold" },
    { type: "business_fee_tax", ruleVersion: "us-5", basisCents: 0, amountCents: 0, currency: "USD", liableParty: "business", disposition: "collect" },
  ],
};

describe("deal tax transfers", () => {
  it("makes one transfer per liable party with the signed tax details", () => {
    const transfers = dealTaxTransfers({ financialPlan: { signedQuote: taxedQuote }, currency: "USD", jurisdictionCode: "US-CA" });
    assert.deepEqual(
      transfers.map((row) => [row.party, row.amountCents]),
      [
        ["business", 500],
        ["influencer", 1_000],
      ],
    );
    const business = transfers[0]!;
    assert.equal(business.details.jurisdiction, "US-CA");
    assert.equal(business.details.rateBps, 500);
    assert.equal(business.details.taxableBaseCents, 10_000);
    assert.equal(business.details.agreementVersion, 2);
    const influencer = transfers[1]!;
    assert.equal(influencer.details.taxType, "influencer_fee_tax,withholding");
    assert.equal(influencer.details.lines.length, 2);
    assert.equal(influencer.details.taxableBaseCents, 60_000);
  });

  it("falls back to signed totals and owes nothing without tax", () => {
    const totals = dealTaxTransfers({
      financialPlan: { signedQuote: { businessTaxCents: 700, influencerTaxCents: 0, withholdingCents: 300 } },
      currency: "eur",
      jurisdictionCode: "DE",
    });
    assert.deepEqual(
      totals.map((row) => [row.party, row.amountCents, row.currency]),
      [
        ["business", 700, "EUR"],
        ["influencer", 300, "EUR"],
      ],
    );
    assert.deepEqual(dealTaxTransfers({ financialPlan: { signedQuote: { businessTaxCents: 0, influencerTaxCents: 0 } }, currency: "USD", jurisdictionCode: "US" }), []);
    assert.deepEqual(dealTaxTransfers({ financialPlan: null, currency: "USD", jurisdictionCode: "US" }), []);
  });

  it("keys each party's transfer by deal and agreement version", () => {
    assert.equal(dealTaxKey("f1", "business", 2), "tax:f1:business:v2");
    assert.notEqual(dealTaxKey("f1", "business", 2), dealTaxKey("f1", "influencer", 2));
  });
});

describe("tax to the Tax account on Stripe", () => {
  it("moves each party's tax once, tied to the charge, with movement and ledger details", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const previousKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = "sk_test_taxflow";
    const transfers: { destination: string; amount: number; source: string; party: string; key: string }[] = [];
    setStripeTransportForTests(async (url, init) => {
      const href = String(url);
      if (href.includes("/v1/checkout/sessions/")) {
        return new Response(JSON.stringify({ id: "cs_test_tax", payment_intent: { id: "pi_t", latest_charge: "ch_tax1" } }), { status: 200 });
      }
      if (href.endsWith("/v1/transfers")) {
        const body = new URLSearchParams(String(init?.body ?? ""));
        transfers.push({
          destination: body.get("destination") ?? "",
          amount: Number(body.get("amount")),
          source: body.get("source_transaction") ?? "",
          party: body.get("metadata[taxParty]") ?? "",
          key: String((init?.headers as Record<string, string>)?.["Idempotency-Key"] ?? ""),
        });
        return new Response(JSON.stringify({ id: `tr_tax_${stamp}_${transfers.length}`, object: "transfer" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: "unexpected" } }), { status: 404 });
    });
    const funding = await prisma.collaborationFunding.create({
      data: {
        jurisdictionCode: "US",
        businessName: "Tax Test Co",
        creatorSlug: `tax-${stamp}`,
        title: "Tax flow",
        grossCents: 105_000,
        feeCents: 20_000,
        feeSnapshotJson: { financialPlan: { signedQuote: taxedQuote } },
        serviceLevel: "contracted",
        providerCode: "stripe",
        status: "held",
        deposits: { create: { method: "card", status: "confirmed", amountCents: 105_000, currency: "USD", reference: "cs_test_tax", confirmedAt: new Date() } },
      },
    });
    try {
      // No Tax account yet: nothing moves and the reason says why.
      await prisma.platformGatewayAccount.deleteMany({ where: { gateway: "stripe", role: "TAX" } });
      const blocked = await moveDealTaxToTaxAccount(funding.id);
      assert.equal(blocked.ok, false);
      assert.match(String(!blocked.ok && blocked.reason), /Tax Stripe account is not set/);
      assert.equal(transfers.length, 0);

      await prisma.platformGatewayAccount.create({ data: { gateway: "stripe", role: "TAX", externalAccountId: "acct_taxTest" } });
      const moved = await moveDealTaxToTaxAccount(funding.id);
      assert.equal(moved.ok, true, JSON.stringify(moved));
      assert.deepEqual(
        transfers.map((row) => [row.destination, row.amount, row.source, row.party]),
        [
          ["acct_taxTest", 500, "ch_tax1", "business"],
          ["acct_taxTest", 1_000, "ch_tax1", "influencer"],
        ],
      );

      const entries = await prisma.ledgerEntry.findMany({ where: { fundingId: funding.id, kind: "tax_transferred" }, orderBy: { party: "asc" } });
      assert.deepEqual(entries.map((row) => [row.party, row.amountCents, row.accountPurpose]), [
        ["business", 500, "TAX"],
        ["influencer", 1_000, "TAX"],
      ]);
      const details = entries[0]!.detailsJson as Record<string, unknown>;
      assert.equal(details.jurisdiction, "US");
      assert.equal(details.rateBps, 500);
      assert.equal(details.chargeId, "ch_tax1");
      assert.equal(details.toAccount, "acct_taxTest");
      assert.match(String(details.transferId), /^tr_tax_/);

      const movements = await prisma.moneyMovement.findMany({ where: { fundingId: funding.id }, orderBy: { amountCents: "asc" } });
      assert.deepEqual(movements.map((row) => [row.kind, row.fromRole, row.toRole, row.status, row.amountCents]), [
        ["tax_transfer", "HOLDING", "TAX", "settled", 500],
        ["tax_transfer", "HOLDING", "TAX", "settled", 1_000],
      ]);

      // A repeat sends nothing and posts nothing twice.
      const again = await moveDealTaxToTaxAccount(funding.id);
      assert.equal(again.ok, true);
      assert.equal(transfers.length, 2);
      assert.equal(await prisma.ledgerEntry.count({ where: { fundingId: funding.id, kind: "tax_transferred" } }), 2);

      // The contract ledger shows both transfers into the Tax account.
      const { buildContractLedgerRow } = await import("./contract-ledger");
      const row = buildContractLedgerRow({
        id: funding.id,
        position: 1,
        title: funding.title,
        businessName: funding.businessName,
        influencerName: "Tax Test",
        currency: "USD",
        createdAt: funding.createdAt,
        grossCents: funding.grossCents,
        feeCents: funding.feeCents,
        feeSnapshotJson: funding.feeSnapshotJson,
        awaitingPayoutCents: 0,
        entries: await prisma.ledgerEntry.findMany({ where: { fundingId: funding.id } }),
      });
      const taxRows = row.movements.filter((item) => item.to === "Tax account");
      assert.deepEqual(taxRows.map((item) => [item.movement, item.amountCents]), [
        ["Business tax transfer", 500],
        ["Influencer tax transfer", 1_000],
      ]);
    } finally {
      setStripeTransportForTests(null);
      if (previousKey === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previousKey;
      await prisma.platformGatewayAccount.deleteMany({ where: { gateway: "stripe", role: "TAX" } }).catch(() => undefined);
      await prisma.moneyMovement.deleteMany({ where: { fundingId: funding.id } }).catch(() => undefined);
      await prisma.collaborationFunding.delete({ where: { id: funding.id } }).catch(() => undefined);
    }
  });
});
