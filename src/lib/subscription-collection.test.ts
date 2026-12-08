import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "./db";
import { setPlatformAccountsForTests } from "./platform-accounts";
import { openStripeCheckout, setStripeTransportForTests } from "./stripe-admin";
import { invoiceSplit, splitSubscriptionInvoice, subscriptionTaxDetails } from "./stripe-subscription-money";
import { webhookDisposition } from "./webhook-idempotency";

async function checkoutBody() {
  let sent = new URLSearchParams();
  setStripeTransportForTests(async (_url, init) => {
    sent = new URLSearchParams(String(init?.body ?? ""));
    return new Response(JSON.stringify({ id: "cs_test_sub", url: "https://checkout.stripe.com/c/pay/cs_test_sub", livemode: false }), { status: 200 });
  });
  try {
    const opened = await openStripeCheckout({
      secret: "sk_test_sub",
      mode: "sandbox",
      priceId: "",
      amountCents: 1_900,
      name: "Influencer Plus",
      description: "Monthly plan",
      successUrl: "https://influrios.com/billing/success",
      cancelUrl: "https://influrios.com/pricing",
      metadata: { plan: "PLUS" },
    });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    return sent;
  } finally {
    setStripeTransportForTests(null);
  }
}

const paidInvoice = (over: Record<string, unknown> = {}) => ({
  id: "in_test1",
  number: "INF-0001",
  status: "paid",
  amount_paid: 2_100,
  currency: "usd",
  subscription: "sub_1",
  customer: "cus_1",
  charge: { id: "ch_sub1", transfer: null, destination: null },
  total_tax_amounts: [{ amount: 100, inclusive: false, tax_rate: "txr_us5", taxable_amount: 2_000 }],
  ...over,
});

describe("subscription money follows the Influrios structure", () => {
  it("leaves new plan payments in the platform balance for the per-invoice split", async () => {
    const body = await checkoutBody();
    assert.equal(body.get("mode"), "subscription");
    assert.equal(body.get("subscription_data[transfer_data][destination]"), null);
  });

  it("reads the net and the tax of a paid subscription invoice", () => {
    const split = invoiceSplit(paidInvoice());
    assert.ok(split);
    assert.equal(split.netCents, 2_000);
    assert.equal(split.taxCents, 100);
    assert.equal(split.chargeId, "ch_sub1");
    assert.equal(split.destinationTransferId, "");
    const details = subscriptionTaxDetails(split);
    assert.equal(details.invoiceNumber, "INF-0001");
    assert.equal(details.rateBps, 500);
    assert.equal(details.taxableBaseCents, 2_000);
    assert.deepEqual(details.taxRateIds, ["txr_us5"]);
    assert.equal(invoiceSplit(paidInvoice({ status: "open" })), null);
    assert.equal(invoiceSplit(paidInvoice({ subscription: null })), null);
    assert.equal(invoiceSplit(paidInvoice({ amount_paid: 50 }))?.taxCents, 50, "never more tax than was paid");
  });

  it("applies invoice.paid webhooks", () => {
    assert.equal(webhookDisposition({ duplicate: false, eventType: "invoice.paid" }), "apply");
  });

  it("sends the net to Collection and the tax to Tax once, tied to the charge", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const invoiceId = `in_${stamp}`;
    const previousKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = "sk_test_subsplit";
    const calls: { path: string; body: URLSearchParams }[] = [];
    let invoice: Record<string, unknown> = paidInvoice({ id: invoiceId });
    setStripeTransportForTests(async (url, init) => {
      const href = String(url);
      const body = new URLSearchParams(String(init?.body ?? ""));
      if (href.includes(`/v1/invoices/${invoiceId}`)) return new Response(JSON.stringify(invoice), { status: 200 });
      if (href.endsWith("/v1/transfers") || href.includes("/reversals")) {
        calls.push({ path: new URL(href).pathname, body });
        return new Response(JSON.stringify({ id: `${href.includes("/reversals") ? "trr" : "tr"}_${stamp}_${calls.length}` }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: "unexpected" } }), { status: 404 });
    });
    setPlatformAccountsForTests({ "stripe:SUBSCRIPTION": "acct_collectTest", "stripe:TAX": "acct_taxTest" });
    try {
      const result = await splitSubscriptionInvoice(invoiceId);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.deepEqual(
        calls.map((row) => [row.path, row.body.get("destination"), row.body.get("amount"), row.body.get("source_transaction")]),
        [
          ["/v1/transfers", "acct_collectTest", "2000", "ch_sub1"],
          ["/v1/transfers", "acct_taxTest", "100", "ch_sub1"],
        ],
      );
      const movements = await prisma.moneyMovement.findMany({ where: { subscriptionRef: invoiceId }, orderBy: { amountCents: "desc" } });
      assert.deepEqual(movements.map((row) => [row.kind, row.toRole, row.amountCents, row.status]), [
        ["subscription_transfer", "SUBSCRIPTION", 2_000, "settled"],
        ["tax_transfer", "TAX", 100, "settled"],
      ]);
      const taxDetails = movements[1]!.detailsJson as Record<string, unknown>;
      assert.equal(taxDetails.invoiceNumber, "INF-0001");
      assert.equal(taxDetails.rateBps, 500);

      // A repeat (webhook retry, hourly sweep) moves nothing.
      await splitSubscriptionInvoice(invoiceId);
      assert.equal(calls.length, 2);

      // An older subscription sent the whole invoice to Collection: only the tax is pulled back and sent to Tax.
      const olderId = `in_old${stamp}`;
      invoice = paidInvoice({ id: olderId, charge: { id: "ch_old1", transfer: "tr_dest1", destination: "acct_collectTest" } });
      setStripeTransportForTests(async (url, init) => {
        const href = String(url);
        const body = new URLSearchParams(String(init?.body ?? ""));
        if (href.includes(`/v1/invoices/${olderId}`)) return new Response(JSON.stringify(invoice), { status: 200 });
        calls.push({ path: new URL(href).pathname, body });
        return new Response(JSON.stringify({ id: `${href.includes("/reversals") ? "trr" : "tr"}_${stamp}_${calls.length}` }), { status: 200 });
      });
      const older = await splitSubscriptionInvoice(olderId);
      assert.equal(older.ok, true, JSON.stringify(older));
      assert.deepEqual(
        calls.slice(2).map((row) => [row.path, row.body.get("amount"), row.body.get("destination"), row.body.get("source_transaction")]),
        [
          ["/v1/transfers/tr_dest1/reversals", "100", null, null],
          ["/v1/transfers", "100", "acct_taxTest", null],
        ],
      );
      await prisma.moneyMovement.deleteMany({ where: { subscriptionRef: olderId } });
    } finally {
      setStripeTransportForTests(null);
      if (previousKey === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previousKey;
      await prisma.moneyMovement.deleteMany({ where: { subscriptionRef: invoiceId } }).catch(() => undefined);
      setPlatformAccountsForTests(null);
    }
  });
});
