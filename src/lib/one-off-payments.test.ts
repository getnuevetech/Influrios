import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { moveOneOffFee, oneOffRef } from "./one-off-payments";
import { setPlatformAccountsForTests } from "./platform-accounts";

describe("one-off fees", () => {
  it("leaves the fee in the main account when Operations is not set", async () => {
    setPlatformAccountsForTests({});
    try {
      const result = await moveOneOffFee({ gateway: "stripe", kind: "mentorship", id: "req_1", amountCents: 4900, currency: "USD" });
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.error, /Operations account is not set/);
    } finally {
      setPlatformAccountsForTests(null);
    }
  });

  it("moves nothing for a free payment", async () => {
    const result = await moveOneOffFee({ gateway: "stripe", kind: "campaign_credit", id: "c1", amountCents: 0, currency: "USD" });
    assert.equal(result.ok, false);
  });

  it("keys each fee by its kind and id", () => {
    assert.equal(oneOffRef("mentorship", "abc"), "mentorship:abc");
  });

  it("opens one-off checkouts through the gateway resolver", () => {
    const providers = readFileSync("src/lib/providers.ts", "utf8");
    const mentorship = readFileSync("src/lib/mentorship.ts", "utf8");
    const pages = readFileSync("src/lib/campaign-pages/purchase.ts", "utf8");
    for (const source of [providers, mentorship, pages]) assert.match(source, /resolveGatewayFor\(\{[^}]*flow: "ONE_OFF"/);
    assert.match(mentorship, /moveOneOffFee\(/);
    assert.match(pages, /moveOneOffFee\(/);
  });
});
