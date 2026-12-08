import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "./db";
import { setStripeTransportForTests } from "./stripe-admin";
import { reverseDealTaxOnStripe } from "./stripe-release";

describe("Stripe refunds take their tax share back from the Tax account", () => {
  it("reverses the refunded share from the deal's tax transfers, once per refund, never more than moved", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const previous = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = "sk_test_refundtax";
    const stamp = Date.now().toString(36);
    const funding = await prisma.collaborationFunding.create({
      data: {
        jurisdictionCode: "US",
        businessName: "Refund Tax Co",
        creatorSlug: `refundtax-${stamp}`,
        title: "Refund tax",
        grossCents: 10_000,
        feeCents: 1_000,
        feeSnapshotJson: {},
        serviceLevel: "contracted",
        providerCode: "stripe",
        status: "held",
      },
    });
    // Business tax 600 and influencer tax 200 already moved to Tax.
    for (const [party, amount, ref] of [["business", 600, `tr_biz${stamp}`], ["influencer", 200, `tr_inf${stamp}`]] as const) {
      await prisma.moneyMovement.create({
        data: { gateway: "stripe", kind: "tax_transfer", fromRole: "COLLABORATION", toRole: "TAX", toAccountId: "acct_tax", fundingId: funding.id, amountCents: amount, currency: "USD", idempotencyKey: `stripe:test:${party}:${stamp}`, status: "settled", externalRef: ref, detailsJson: { taxType: "sales_tax", jurisdiction: "US" } },
      });
    }
    const calls: { path: string; amount: string }[] = [];
    setStripeTransportForTests((async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      const match = href.match(/\/v1\/transfers\/(tr_[A-Za-z0-9]+)\/reversals/);
      if (match && init?.method === "POST") {
        const amount = new URLSearchParams(String(init.body)).get("amount") ?? "";
        calls.push({ path: match[1]!, amount });
        return new Response(JSON.stringify({ id: `trr_${calls.length}${stamp}`, object: "transfer_reversal" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: "unexpected" } }), { status: 404 });
    }) as typeof fetch);
    try {
      // Refund 70% of the payment: 560 of the 800 tax comes back; the business transfer first.
      const first = await reverseDealTaxOnStripe({ fundingId: funding.id, refundCents: 7_000, refundRef: `re_one${stamp}` });
      assert.deepEqual(first, { ok: true, reversedCents: 560 });
      assert.deepEqual(calls, [{ path: `tr_biz${stamp}`, amount: "560" }]);
      // The same refund again sends nothing new.
      const again = await reverseDealTaxOnStripe({ fundingId: funding.id, refundCents: 7_000, refundRef: `re_one${stamp}` });
      assert.equal(again.ok, true);
      assert.equal(calls.length, 1);
      // A second refund of 50% would be 400, but only 240 is left: 40 from the business transfer, 200 from the influencer one.
      const second = await reverseDealTaxOnStripe({ fundingId: funding.id, refundCents: 5_000, refundRef: `re_two${stamp}` });
      assert.deepEqual(second, { ok: true, reversedCents: 240 });
      assert.deepEqual(calls.slice(1), [
        { path: `tr_biz${stamp}`, amount: "40" },
        { path: `tr_inf${stamp}`, amount: "200" },
      ]);
      const reversals = await prisma.moneyMovement.findMany({ where: { fundingId: funding.id, kind: "tax_reversal" } });
      assert.equal(reversals.reduce((sum, row) => sum + row.amountCents, 0), 800);
      assert.ok(reversals.every((row) => row.fromRole === "TAX" && row.status !== "failed"));
    } finally {
      setStripeTransportForTests(null);
      if (previous === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previous;
      await prisma.ledgerEntry.deleteMany({ where: { fundingId: funding.id } }).catch(() => undefined);
      await prisma.moneyMovement.deleteMany({ where: { fundingId: funding.id } }).catch(() => undefined);
      await prisma.auditLog.deleteMany({ where: { objectId: funding.id } }).catch(() => undefined);
      await prisma.collaborationFunding.delete({ where: { id: funding.id } }).catch(() => undefined);
    }
  });

  it("does nothing for a deal that is not on Stripe", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const funding = await prisma.collaborationFunding.create({
      data: { jurisdictionCode: "NG", businessName: "Awx Co", creatorSlug: `awx-${Date.now().toString(36)}`, title: "Awx", grossCents: 10_000, feeCents: 0, feeSnapshotJson: {}, serviceLevel: "contracted", providerCode: "airwallex", status: "held" },
    });
    try {
      assert.deepEqual(await reverseDealTaxOnStripe({ fundingId: funding.id, refundCents: 5_000, refundRef: "re_x" }), { ok: true, reversedCents: 0 });
    } finally {
      await prisma.collaborationFunding.delete({ where: { id: funding.id } }).catch(() => undefined);
    }
  });
});
