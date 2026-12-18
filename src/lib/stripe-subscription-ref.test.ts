import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { checkoutSubscriptionId, confirmStripeCheckout, readCheckoutSubscriptionId, setStripeTransportForTests } from "./stripe-admin";

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("stripe subscription reference", () => {
  it("reads the sub_ id from a checkout session, plain or expanded", () => {
    assert.equal(checkoutSubscriptionId({ subscription: "sub_123" }), "sub_123");
    assert.equal(checkoutSubscriptionId({ subscription: { id: "sub_456" } }), "sub_456");
    assert.equal(checkoutSubscriptionId({ subscription: null }), "");
    assert.equal(checkoutSubscriptionId({ subscription: "cs_test_1" }), "");
  });

  it("confirming a checkout returns the subscription id it started", async () => {
    setStripeTransportForTests(async () =>
      jsonResponse(200, {
        id: "cs_test_abc",
        status: "complete",
        payment_status: "paid",
        livemode: false,
        subscription: "sub_789",
        metadata: { localSessionId: "local_1" },
      }),
    );
    try {
      const confirmed = await confirmStripeCheckout({ secret: "sk_test_x", mode: "sandbox", checkoutSessionId: "cs_test_abc", localId: "local_1" });
      assert.equal(confirmed.ok, true);
      assert.equal(confirmed.ok && confirmed.subscriptionId, "sub_789");
      assert.equal(await readCheckoutSubscriptionId("sk_test_x", "cs_test_abc"), "sub_789");
      assert.equal(await readCheckoutSubscriptionId("sk_test_x", "sub_789"), "");
    } finally {
      setStripeTransportForTests(null);
    }
  });

  it("the return page saves the subscription id and plan changes repair old checkout ids", () => {
    const billing = readFileSync("src/lib/billing.ts", "utf8");
    assert.match(billing, /externalId: confirmed\.subscriptionId \|\| session\.stripeSessionId/);
    assert.match(billing, /export async function repairStripeSubscriptionRef/);
    const actions = readFileSync("src/app/billing/actions.ts", "utf8");
    assert.equal((actions.match(/stripeRefRepaired\(prisma\.subscriptionState\.findFirst/g) ?? []).length, 4);
  });
});
