import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { GatewayFacts } from "./payment-flows";
import { readFileSync } from "node:fs";
import { dealPayoutRoute, isBlockedGroupName, pickGateway } from "./payment-gateway-resolver";
import { useReadyStripeDefault } from "./test-support/deal-gateway";

function facts(code: string, accounts: GatewayFacts["accounts"], extra: Partial<GatewayFacts> = {}): GatewayFacts {
  return { code, name: code === "stripe" ? "Stripe" : "Airwallex", enabled: true, hasSecret: true, hasWebhook: true, accounts, takesSubscriptions: true, ...extra };
}

const full = { SUBSCRIPTION: "acct_sub", OPERATIONS: "acct_ops", TAX: "acct_tax" };

describe("gateway for a new payment", () => {
  it("uses the country's gateway when it holds the whole chain", () => {
    const map = new Map([
      ["stripe", facts("stripe", full)],
      ["airwallex", facts("airwallex", { COLLABORATION: "aw_main", OPERATIONS: "aw_ops", TAX: "aw_tax" })],
    ]);
    const choice = pickGateway({
      candidates: [
        { code: "airwallex", source: "group" },
        { code: "stripe", source: "default" },
      ],
      facts: map,
      flow: "DEAL",
      countryName: "Ghana",
    });
    assert.equal(choice.ok, true);
    if (choice.ok) {
      assert.equal(choice.code, "airwallex");
      assert.equal(choice.source, "group");
    }
  });

  it("falls over to the default when the country's gateway lacks an account", () => {
    const map = new Map([
      ["stripe", facts("stripe", full)],
      ["airwallex", facts("airwallex", { COLLABORATION: "aw_main", OPERATIONS: "aw_ops" })],
    ]);
    const choice = pickGateway({
      candidates: [
        { code: "airwallex", source: "country" },
        { code: "stripe", source: "default" },
      ],
      facts: map,
      flow: "DEAL",
      countryName: "Ghana",
    });
    assert.equal(choice.ok, true);
    if (choice.ok) {
      assert.equal(choice.code, "stripe");
      assert.equal(choice.source, "default");
      assert.equal(choice.skipped[0]?.code, "airwallex");
    }
  });

  it("refuses with each gap when nothing qualifies, and skips excluded gateways", () => {
    const map = new Map([["stripe", facts("stripe", { OPERATIONS: "acct_ops" })]]);
    const choice = pickGateway({
      candidates: [{ code: "stripe", source: "default" }],
      facts: map,
      flow: "SUBSCRIPTION",
      countryName: "Kenya",
    });
    assert.equal(choice.ok, false);
    if (!choice.ok) {
      assert.match(choice.error, /No payment gateway can take subscriptions in Kenya yet/);
      assert.match(choice.error, /Nothing was charged/);
    }
    const excluded = pickGateway({
      candidates: [{ code: "stripe", source: "default" }],
      facts: new Map([["stripe", facts("stripe", full)]]),
      flow: "DEAL",
      countryName: "Kenya",
      exclude: ["stripe"],
    });
    assert.equal(excluded.ok, false);
  });

  it("refuses when there are no candidates", () => {
    const choice = pickGateway({ candidates: [], facts: new Map(), flow: "ONE_OFF", countryName: "Chad" });
    assert.equal(choice.ok, false);
  });

  it("knows the Blocked group by name", () => {
    assert.equal(isBlockedGroupName(" blocked "), true);
    assert.equal(isBlockedGroupName("West Africa"), false);
  });
});

describe("influencers follow the deal's gateway", () => {
  it("pays every influencer from the gateway the deal's country is funded on", async () => {
    const restore = useReadyStripeDefault();
    try {
      const route = await dealPayoutRoute("zw");
      assert.equal(route.ready, true);
      assert.equal(route.providerCode, "stripe");
      const none = await dealPayoutRoute("");
      assert.equal(none.ready, false);
    } finally {
      restore();
    }
  });

  it("checks the deal gateway, not the influencer's country, before a contract is sent", () => {
    for (const file of ["src/app/collaboration/contract/actions.ts", "src/app/collaboration/contract/page.tsx", "src/lib/team-proposal.ts"]) {
      const source = readFileSync(file, "utf8");
      assert.match(source, /dealPayoutRoute\(/, file);
      assert.equal(/routes\.find\(\(row\) => row\.countryCode === (creatorCountry|country)\)/.test(source), false, file);
    }
  });
});
