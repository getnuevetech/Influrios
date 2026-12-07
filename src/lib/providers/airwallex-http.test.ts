import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  AIRWALLEX_API_VERSION,
  airwallexRequest,
  airwallexRetryDelay,
  airwallexToken,
  clearAirwallexTokenCache,
  createAirwallexFunding,
  currencyMinorDigits,
  fromAirwallexAmount,
  normalizeAirwallexBaseUrl,
  parseAirwallexWebhook,
  toAirwallexAmount,
} from "./airwallex";
import { airwallexEnvironment, airwallexSettingsFromSources } from "./airwallex-config";

const noSleep = async () => undefined;

describe("Airwallex amounts", () => {
  it("sends major units and reads them back as minor units, by currency", () => {
    assert.equal(currencyMinorDigits("usd"), 2);
    assert.equal(currencyMinorDigits("JPY"), 0);
    assert.equal(currencyMinorDigits("KWD"), 3);
    assert.equal(toAirwallexAmount(25_000, "USD"), 250);
    assert.equal(toAirwallexAmount(12_345, "USD"), 123.45);
    assert.equal(toAirwallexAmount(5_000, "JPY"), 5_000);
    assert.equal(toAirwallexAmount(1_234, "KWD"), 1.234);
    assert.equal(fromAirwallexAmount(123.45, "USD"), 12_345);
    assert.equal(fromAirwallexAmount("250.00", "USD"), 25_000);
    assert.equal(fromAirwallexAmount(5_000, "JPY"), 5_000);
    assert.throws(() => toAirwallexAmount(1.5, "USD"));
  });

  it("creates a $250.00 funding intent as 250, not 25000", async () => {
    let sent: Record<string, unknown> = {};
    const created = await createAirwallexFunding({
      baseUrl: "https://api.sandbox.airwallex.com",
      token: "t",
      request: { fundingId: "f1", amountCents: 25_000, currency: "USD", holdingAccountId: "hold", splits: [{ milestoneId: "m1", amountCents: 20_000, connectedAccountId: "acct" }] },
      fetchImpl: async (_url, init) => {
        sent = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ id: "int_1" }), { status: 201 });
      },
    });
    assert.equal(created.ok, true);
    assert.equal(sent.amount, 250);
    assert.equal((sent.funds_split as { amount: number }[])[0]!.amount, 200);
    assert.equal(sent.request_id, "f1");
    const event = parseAirwallexWebhook(
      JSON.stringify({ id: "evt", name: "payment_intent.succeeded", data: { object: { amount: 250, currency: "USD", metadata: { fundingId: "f1" } } } }),
    );
    assert.equal(event.ok && event.amountCents, 25_000);
  });
});

describe("Airwallex requests", () => {
  it("uses the sandbox host, not the retired demo host", () => {
    assert.equal(normalizeAirwallexBaseUrl("https://api-demo.airwallex.com/"), "https://api.sandbox.airwallex.com");
    assert.equal(normalizeAirwallexBaseUrl("https://api.airwallex.com"), "https://api.airwallex.com");
    assert.equal(airwallexEnvironment("https://api.sandbox.airwallex.com"), "sandbox");
    assert.equal(airwallexEnvironment("https://api.airwallex.com"), "production");
    const fromEnv = airwallexSettingsFromSources({ row: null, env: { AIRWALLEX_CLIENT_ID: "c", AIRWALLEX_API_KEY: "k" } });
    assert.equal(fromEnv?.baseUrl, "https://api.sandbox.airwallex.com");
    const saved = airwallexSettingsFromSources({ row: { enabled: true, clientId: "c", apiKey: "k", baseUrl: "https://api-demo.airwallex.com" } });
    assert.equal(saved?.baseUrl, "https://api.sandbox.airwallex.com");
  });

  it("pins the API version and sends the bearer token", async () => {
    let headers: Record<string, string> = {};
    let url = "";
    await airwallexRequest({
      baseUrl: "https://api-demo.airwallex.com",
      token: "tok",
      path: "/api/v1/balances/current",
      method: "GET",
      fetchImpl: async (input, init) => {
        url = String(input);
        headers = init?.headers as Record<string, string>;
        return new Response("{}", { status: 200 });
      },
    });
    assert.equal(url, "https://api.sandbox.airwallex.com/api/v1/balances/current");
    assert.equal(headers["x-api-version"], AIRWALLEX_API_VERSION);
    assert.equal(headers.authorization, "Bearer tok");
  });

  it("retries 429 and 5xx up to three attempts, honouring Retry-After", async () => {
    const waits: number[] = [];
    let calls = 0;
    const result = await airwallexRequest({
      baseUrl: "https://api.sandbox.airwallex.com",
      token: "t",
      path: "/api/v1/pa/payment_intents/create",
      method: "POST",
      body: { request_id: "same-id" },
      sleep: async (ms) => {
        waits.push(ms);
      },
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return new Response("{}", { status: 429, headers: { "retry-after": "2" } });
        if (calls === 2) return new Response("{}", { status: 503 });
        return new Response(JSON.stringify({ id: "int_ok" }), { status: 200 });
      },
    });
    assert.equal(result.ok && result.payload.id, "int_ok");
    assert.equal(calls, 3);
    assert.equal(waits[0], 2000);
    assert.ok(airwallexRetryDelay(2, null) >= 1000);

    let failing = 0;
    const gaveUp = await airwallexRequest({
      baseUrl: "https://api.sandbox.airwallex.com",
      token: "t",
      path: "/x",
      method: "GET",
      sleep: noSleep,
      fetchImpl: async () => {
        failing += 1;
        return new Response("{}", { status: 429 });
      },
    });
    assert.equal(gaveUp.ok, false);
    assert.equal(failing, 3);

    let rejected = 0;
    const badRequest = await airwallexRequest({
      baseUrl: "https://api.sandbox.airwallex.com",
      token: "t",
      path: "/x",
      method: "POST",
      sleep: noSleep,
      fetchImpl: async () => {
        rejected += 1;
        return new Response(JSON.stringify({ message: "invalid amount" }), { status: 400 });
      },
    });
    assert.equal(badRequest.ok, false);
    assert.equal(rejected, 1, "a 400 is not retried");
  });

  it("logs in once per 25 minutes per key, and again when the key changes", async () => {
    clearAirwallexTokenCache();
    let logins = 0;
    const fetchImpl: typeof fetch = async (_url, init) => {
      logins += 1;
      const key = (init?.headers as Record<string, string>)["x-api-key"];
      return new Response(JSON.stringify({ token: `tok-${key}-${logins}` }), { status: 200 });
    };
    const base = { baseUrl: "https://api.sandbox.airwallex.com", clientId: "c", fetchImpl };
    const first = await airwallexToken({ ...base, apiKey: "k1" });
    const second = await airwallexToken({ ...base, apiKey: "k1" });
    assert.equal(first.ok && second.ok && first.token === second.token, true);
    assert.equal(logins, 1);
    await airwallexToken({ ...base, apiKey: "k2" });
    assert.equal(logins, 2, "a changed key logs in again");
    await airwallexToken({ ...base, apiKey: "k1", now: Date.now() + 26 * 60_000 });
    assert.equal(logins, 3, "an old token is replaced");
    clearAirwallexTokenCache();
  });

  it("refuses the old body-only webhook signature everywhere", () => {
    for (const file of ["src/app/api/marketplace/webhook/route.ts", "src/lib/mentorship.ts", "src/lib/providers/airwallex-runtime.ts", "src/lib/providers/airwallex.ts"]) {
      assert.equal(readFileSync(file, "utf8").includes("verifyAirwallexSignature"), false, file);
    }
  });
});
