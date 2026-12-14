import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chainMissing, chainReady, gatewayFamily, hasAccountChain, type GatewayFacts } from "@/lib/payment-flows";
import { routeMissing } from "@/lib/route-readiness";
import { slotsDiffer } from "@/lib/route-audit";

function facts(patch: Partial<GatewayFacts> = {}): GatewayFacts {
  return {
    code: "stripe",
    name: "Stripe",
    enabled: true,
    hasSecret: true,
    hasWebhook: true,
    accounts: { SUBSCRIPTION: "acct_sub", OPERATIONS: "acct_ops", TAX: "acct_tax" },
    takesSubscriptions: true,
    ...patch,
  };
}

describe("account chains", () => {
  it("Stripe with all three sub-accounts takes every flow; the platform balance is its main account", () => {
    for (const flow of ["DEAL", "SUBSCRIPTION", "ONE_OFF"] as const) assert.equal(chainReady(facts(), flow), true);
  });

  it("names the missing sub-account for the flow that needs it", () => {
    const noTax = facts({ accounts: { SUBSCRIPTION: "acct_sub", OPERATIONS: "acct_ops" } });
    assert.deepEqual(chainMissing(noTax, "DEAL"), ["Tax account not set"]);
    const noOps = facts({ accounts: { SUBSCRIPTION: "acct_sub", TAX: "acct_tax" } });
    assert.deepEqual(chainMissing(noOps, "SUBSCRIPTION"), []);
    assert.deepEqual(chainMissing(noOps, "DEAL"), ["Operations account not set"]);
  });

  it("Airwallex needs its main account saved", () => {
    const air = facts({ code: "airwallex", name: "Airwallex", accounts: { SUBSCRIPTION: "s", OPERATIONS: "o", TAX: "t" } });
    assert.deepEqual(chainMissing(air, "DEAL"), ["Collaboration account not set"]);
    assert.equal(chainReady({ ...air, accounts: { ...air.accounts, COLLABORATION: "main" } }, "DEAL"), true);
  });

  it("refuses one account holding two roles", () => {
    const shared = facts({ accounts: { SUBSCRIPTION: "acct_same", OPERATIONS: "acct_ops", TAX: "acct_same" } });
    assert.deepEqual(chainMissing(shared, "SUBSCRIPTION"), ["Subscription and Tax share one account"]);
  });

  it("gateways without the account structure never qualify", () => {
    assert.equal(hasAccountChain("flutterwave"), false);
    assert.equal(hasAccountChain("stripe_collab"), true);
    assert.equal(gatewayFamily("Stripe_Collab"), "stripe");
    assert.deepEqual(chainMissing(facts({ code: "mpesa", name: "M-Pesa" }), "DEAL"), ["M-Pesa has no Influrios account structure"]);
  });

  it("takes money only through the gateway saved under its own code", () => {
    const renamed = facts({ code: "stripe_collab", accounts: { SUBSCRIPTION: "acct_sub", OPERATIONS: "acct_ops", TAX: "acct_tax" } });
    assert.deepEqual(chainMissing(renamed, "DEAL"), ['payments run only through the gateway with code "stripe"']);
  });

  it("reports switches, keys, webhook and subscriptions", () => {
    const off = facts({ enabled: false, hasSecret: false, hasWebhook: false, takesSubscriptions: false });
    assert.deepEqual(chainMissing(off, "SUBSCRIPTION"), ["gateway is off", "API key not saved", "webhook secret not saved", "does not take subscriptions"]);
    assert.deepEqual(chainMissing(null, "DEAL"), ["gateway not added"]);
  });
});

describe("country readiness uses the deal chain", () => {
  it("a country on a gateway without a Tax account cannot complete a deal", () => {
    const ctx = { enabledGateways: new Set(["stripe"]), readyHolding: new Set(["stripe"]), dealChain: new Map([["stripe", ["Tax account not set"]]]) };
    assert.deepEqual(
      routeMissing({ countryCode: "US", blockedReason: null, collectionProvider: "stripe", holdingProvider: "stripe", payoutGatewayActive: true }, ctx),
      ["stripe: Tax account not set"],
    );
  });
});

describe("route audit", () => {
  it("flags slots that name different gateways, ignoring the old placeholder", () => {
    assert.equal(slotsDiffer(["stripe", "primary", "stripe_collab"]), false);
    assert.equal(slotsDiffer(["airwallex", "stripe", null]), true);
    assert.equal(slotsDiffer([null, null, null]), false);
  });
});
