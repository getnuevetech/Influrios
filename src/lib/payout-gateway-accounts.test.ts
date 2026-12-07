import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  anyGatewayAccountReady,
  gatewayAccount,
  gatewayAccountId,
  gatewayAccountReady,
  gatewayNeedsInfluencerAccount,
  hasAnyGatewayAccount,
  validGatewayAccountId,
} from "./payout-gateway-accounts";

const rows = [
  { gateway: "stripe", externalAccountId: "acct_123abc", status: "VERIFIED" },
  { gateway: "airwallex", externalAccountId: "awx_acct_9", status: "PENDING" },
];

describe("payout gateway accounts", () => {
  it("finds the account for the gateway asked, ignoring case and spaces", () => {
    assert.equal(gatewayAccountId(rows, "stripe"), "acct_123abc");
    assert.equal(gatewayAccountId(rows, " AirWallex "), "awx_acct_9");
    assert.equal(gatewayAccountId(rows, "flutterwave"), "");
    assert.equal(gatewayAccountId(rows, ""), "");
    assert.equal(gatewayAccount(null, "stripe"), null);
  });

  it("rejects a Stripe id that is not an acct_ reference", () => {
    assert.equal(validGatewayAccountId("stripe", "cus_123"), "");
    assert.equal(validGatewayAccountId("stripe", " acct_9 "), "acct_9");
    assert.equal(validGatewayAccountId("airwallex", "anything-nonblank"), "anything-nonblank");
    assert.equal(gatewayAccountId([{ gateway: "stripe", externalAccountId: "bad", status: "VERIFIED" }], "stripe"), "");
  });

  it("is ready per gateway rules", () => {
    assert.equal(gatewayAccountReady(rows, "stripe"), true);
    assert.equal(gatewayAccountReady(rows, "airwallex"), true);
    assert.equal(gatewayAccountReady([{ gateway: "stripe", externalAccountId: "acct_1", status: "PENDING" }], "stripe"), false);
    assert.equal(gatewayAccountReady([{ gateway: "airwallex", externalAccountId: "a1", status: "UNVERIFIED" }], "airwallex"), false);
    assert.equal(anyGatewayAccountReady([{ gateway: "stripe", externalAccountId: "acct_1", status: "RESTRICTED" }]), false);
    assert.equal(hasAnyGatewayAccount([{ gateway: "stripe", externalAccountId: "acct_1", status: "RESTRICTED" }]), true);
  });

  it("knows which gateways pay into an influencer account", () => {
    assert.equal(gatewayNeedsInfluencerAccount("stripe"), true);
    assert.equal(gatewayNeedsInfluencerAccount("Airwallex"), true);
    assert.equal(gatewayNeedsInfluencerAccount("flutterwave"), false);
    assert.equal(gatewayNeedsInfluencerAccount(null), false);
  });

  it("keeps no gateway-named fields on the payout profile", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const profile = schema.slice(schema.indexOf("model InfluencerPayoutProfile {"), schema.indexOf("model PayoutGatewayAccount {"));
    assert.equal(/stripe|airwallex|ConnectAccount|ConnectedAccount/i.test(profile), false);
    const migration = readFileSync("prisma/migrations/20261207010000_payout_gateway_accounts/migration.sql", "utf8");
    // Existing accounts are copied before the old columns are dropped.
    assert.ok(migration.indexOf("INSERT INTO \"PayoutGatewayAccount\"") < migration.indexOf("DROP COLUMN"));
  });
});
