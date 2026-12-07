import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "./db";
import { createStripePlatformRoleAccount, setStripeTransportForTests, stripeRoleAccountState } from "./stripe-admin";
import { dealTaxOwing } from "./tax-transfers";

describe("Stripe Tax account from admin", () => {
  it("creates an Influrios-owned company account that can receive transfers once Stripe has the details", async () => {
    const previous = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = "sk_test_taxaccount";
    let sent: URLSearchParams | null = null;
    let state = "inactive";
    setStripeTransportForTests((async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/v1/accounts") && init?.method === "POST") {
        sent = new URLSearchParams(String(init.body));
        return new Response(JSON.stringify({ id: "acct_taxNew1", object: "account" }), { status: 200 });
      }
      if (href.includes("/v1/accounts/acct_taxNew1")) return new Response(JSON.stringify({ id: "acct_taxNew1", capabilities: { transfers: state } }), { status: 200 });
      return new Response(JSON.stringify({ error: { message: "unexpected" } }), { status: 404 });
    }) as typeof fetch);
    try {
      const created = await createStripePlatformRoleAccount({ role: "TAX", email: "finance@example.com" });
      assert.equal(created.ok && created.accountId, "acct_taxNew1", JSON.stringify(created));
      const body = sent as unknown as URLSearchParams;
      assert.equal(body.get("business_type"), "company");
      assert.equal(body.get("capabilities[transfers][requested]"), "true");
      assert.equal(body.get("metadata[influrios_role]"), "TAX");
      assert.equal(body.get("business_profile[name]"), "Influrios Tax");
      assert.equal(await stripeRoleAccountState("acct_taxNew1"), "setup_needed");
      state = "active";
      assert.equal(await stripeRoleAccountState("acct_taxNew1"), "active");
    } finally {
      setStripeTransportForTests(null);
      if (previous === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previous;
    }
  });

  it("counts a funded deal's tax as waiting until its transfer is posted", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const signedQuote = { agreementVersion: 1, currency: "USD", businessPaysCents: 100_500, influencerReceivesCents: 80_000, businessPlatformFeeCents: 10_000, influencerPlatformFeeCents: 10_000, businessTaxCents: 500, influencerTaxCents: 0 };
    const funding = await prisma.collaborationFunding.create({
      data: {
        jurisdictionCode: "US",
        businessName: "Tax Wait Co",
        creatorSlug: `taxwait-${stamp}`,
        title: "Tax waiting",
        grossCents: 100_500,
        feeCents: 20_000,
        feeSnapshotJson: { financialPlan: { signedQuote } },
        serviceLevel: "contracted",
        providerCode: "stripe",
        status: "held",
      },
    });
    try {
      const waiting = (await dealTaxOwing()).find((row) => row.fundingId === funding.id);
      assert.equal(waiting?.gateway, "stripe");
      assert.equal(waiting?.owedCents, 500);
      assert.deepEqual(waiting?.parties, ["business"]);
      await prisma.ledgerEntry.create({ data: { fundingId: funding.id, kind: "tax_transferred", party: "business", accountPurpose: "TAX", amountCents: 500, provider: "stripe", eventId: `tr_${stamp}` } });
      assert.equal((await dealTaxOwing()).some((row) => row.fundingId === funding.id), false);
    } finally {
      await prisma.collaborationFunding.delete({ where: { id: funding.id } }).catch(() => undefined);
    }
  });
});
