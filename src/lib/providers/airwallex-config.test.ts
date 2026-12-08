import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setPlatformAccountsForTests } from "../platform-accounts";
import { airwallexEnvironment, airwallexSettingsFromSources, loadAirwallexConfig } from "./airwallex-config";

describe("Airwallex settings", () => {
  it("reads the enabled admin row, including holding and operations accounts", () => {
    assert.equal(airwallexEnvironment("https://api-demo.airwallex.com"), "sandbox");
    assert.equal(airwallexEnvironment("https://api.sandbox.airwallex.com"), "sandbox");
    assert.equal(airwallexEnvironment("https://api.airwallex.com"), "production");
    const settings = airwallexSettingsFromSources({
      env: {},
      row: {
        enabled: true,
        clientId: "client",
        apiKey: "key",
        webhookSecret: "whsec",
        baseUrl: "https://api-demo.airwallex.com/",
        holdingAccountId: "hold",
        operationsAccountId: "ops",
      },
    });
    assert.equal(settings?.clientId, "client");
    assert.equal(settings?.holdingAccountId, "hold");
    assert.equal(settings?.operationsAccountId, "ops");
    assert.equal(settings?.baseUrl, "https://api.sandbox.airwallex.com", "the retired demo host is saved as the sandbox host");
  });

  it("falls back to the environment when the admin row is disabled", () => {
    const settings = airwallexSettingsFromSources({
      env: {
        AIRWALLEX_CLIENT_ID: "env-client",
        AIRWALLEX_API_KEY: "env-key",
        AIRWALLEX_WEBHOOK_SECRET: "env-wh",
        AIRWALLEX_HOLDING_ACCOUNT_ID: "env-hold",
        AIRWALLEX_OPERATIONS_ACCOUNT_ID: "env-ops",
      },
      row: { enabled: false, clientId: "client", apiKey: "key", baseUrl: "https://api-demo.airwallex.com" },
    });
    assert.equal(settings?.clientId, "env-client");
    assert.equal(settings?.holdingAccountId, "env-hold");
  });

  it("returns nothing when neither source has a client id and API key", () => {
    assert.equal(airwallexSettingsFromSources({ env: {}, row: null }), null);
  });

  it("takes the Collaboration account saved on Account roles over older settings", async () => {
    const saved = { id: process.env.AIRWALLEX_CLIENT_ID, key: process.env.AIRWALLEX_API_KEY, hold: process.env.AIRWALLEX_HOLDING_ACCOUNT_ID };
    process.env.AIRWALLEX_CLIENT_ID = process.env.AIRWALLEX_CLIENT_ID || "env-client";
    process.env.AIRWALLEX_API_KEY = process.env.AIRWALLEX_API_KEY || "env-key";
    process.env.AIRWALLEX_HOLDING_ACCOUNT_ID = "acct_olderHolding1";
    setPlatformAccountsForTests({ "airwallex:COLLABORATION": "acct_collabMain1" });
    try {
      const settings = await loadAirwallexConfig();
      assert.equal(settings?.holdingAccountId, "acct_collabMain1");
    } finally {
      setPlatformAccountsForTests(null);
      for (const [name, value] of [["AIRWALLEX_CLIENT_ID", saved.id], ["AIRWALLEX_API_KEY", saved.key], ["AIRWALLEX_HOLDING_ACCOUNT_ID", saved.hold]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
