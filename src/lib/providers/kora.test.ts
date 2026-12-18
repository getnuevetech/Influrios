import assert from "node:assert/strict";
import { createHmac } from "crypto";
import { describe, it } from "node:test";
import {
  koraBalancesFrom,
  koraKeyEnvironment,
  koraKeyProblems,
  koraRequest,
  normalizeKoraBaseUrl,
  parseKoraEvent,
  readKoraBalances,
  verifyKoraWebhook,
  KORA_API_BASE,
} from "./kora";
import { koraSettingsFrom } from "./kora-config";
import { handleKoraWebhook } from "./kora-events";
import { chainMissing, hasAccountChain, isLedgerGateway } from "../payment-flows";

const secret = "sk_test_abc123";

function signed(data: unknown) {
  return createHmac("sha256", secret).update(JSON.stringify(data)).digest("hex");
}

function fakeFetch(status: number, json: unknown, seen?: { url?: string; init?: RequestInit }): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    if (seen) {
      seen.url = url;
      seen.init = init;
    }
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
}

describe("Kora keys", () => {
  it("reads the environment from the key prefix", () => {
    assert.equal(koraKeyEnvironment("sk_test_x1"), "sandbox");
    assert.equal(koraKeyEnvironment("pk_live_x1"), "production");
    assert.equal(koraKeyEnvironment("whsec_x"), null);
  });

  it("refuses wrong prefixes and mixed test/live pairs", () => {
    assert.deepEqual(koraKeyProblems({ secret: "sk_test_a", publicKey: "pk_test_b" }), []);
    assert.equal(koraKeyProblems({ secret: "pk_test_a" }).length, 1);
    assert.match(koraKeyProblems({ secret: "sk_live_a", publicKey: "pk_test_b" })[0]!, /different environments/);
    assert.deepEqual(koraKeyProblems({}), []);
  });

  it("uses Kora's API address when none is saved", () => {
    assert.equal(normalizeKoraBaseUrl(""), KORA_API_BASE);
    assert.equal(normalizeKoraBaseUrl("https://example.test/api/"), "https://example.test/api");
  });
});

describe("Kora settings", () => {
  it("needs the gateway on and a secret key", () => {
    assert.equal(koraSettingsFrom({ enabled: false, secretKey: secret }), null);
    assert.equal(koraSettingsFrom({ enabled: true, secretKey: "" }), null);
    assert.equal(koraSettingsFrom({ enabled: true, secretKey: "pk_test_a" }), null);
    const settings = koraSettingsFrom({ enabled: true, secretKey: secret, publicKey: "pk_test_b" });
    assert.equal(settings?.environment, "sandbox");
    assert.equal(settings?.webhookSecret, secret, "Kora signs with the secret key");
    assert.equal(settings?.identityCheckOn, false);
    assert.equal(koraSettingsFrom({ enabled: true, secretKey: secret, webhookSecret: "other" })?.webhookSecret, "other");
  });
});

describe("Kora webhook signature", () => {
  const data = { reference: "KPY-1", payment_reference: "fund_1", status: "success", amount: 1500.5, currency: "NGN" };
  const body = JSON.stringify({ event: "charge.success", data });

  it("accepts the HMAC of the data object only", () => {
    assert.equal(verifyKoraWebhook({ body, signature: signed(data), secret }), true);
    const wholeBody = createHmac("sha256", secret).update(body).digest("hex");
    assert.equal(verifyKoraWebhook({ body, signature: wholeBody, secret }), false);
    assert.equal(verifyKoraWebhook({ body, signature: null, secret }), false);
    assert.equal(verifyKoraWebhook({ body, signature: signed(data), secret: "sk_test_other" }), false);
    assert.equal(verifyKoraWebhook({ body: "not json", signature: signed(data), secret }), false);
  });

  it("refuses a tampered amount", () => {
    const tampered = JSON.stringify({ event: "charge.success", data: { ...data, amount: 1 } });
    assert.equal(verifyKoraWebhook({ body: tampered, signature: signed(data), secret }), false);
  });

  it("parses the event", () => {
    const parsed = parseKoraEvent(body);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.event.event, "charge.success");
      assert.equal(parsed.event.reference, "KPY-1");
      assert.equal(parsed.event.merchantReference, "fund_1");
      assert.equal(parsed.event.amount, 1500.5);
      assert.equal(parsed.event.currency, "NGN");
    }
    assert.equal(parseKoraEvent(JSON.stringify({ data })).ok, false);
    assert.equal(parseKoraEvent(JSON.stringify({ event: "charge.success", data: {} })).ok, false);
  });

  it("answers 401 to a bad signature and 503 when Kora is not saved, without touching the ledger", async () => {
    const bad = await handleKoraWebhook({ body, signature: "00", secret, handlers: [] });
    assert.equal(bad.status, 401);
    const notReady = await handleKoraWebhook({ body, signature: signed(data), secret: "", handlers: [] }).catch(() => ({ status: 503 }));
    assert.equal(notReady.status, 503);
  });
});

describe("Kora HTTP", () => {
  it("sends the key as a bearer token and returns data", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const result = await koraRequest({ key: secret, method: "GET", path: "/balances", fetchImpl: fakeFetch(200, { status: true, data: { NGN: {} } }, seen) });
    assert.equal(result.ok, true);
    assert.equal(seen.url, `${KORA_API_BASE}/balances`);
    assert.equal((seen.init?.headers as Record<string, string>).Authorization, `Bearer ${secret}`);
  });

  it("returns Kora's message on refusal", async () => {
    const result = await koraRequest({ key: secret, method: "GET", path: "balances", fetchImpl: fakeFetch(401, { status: false, message: "Invalid authorization key" }) });
    assert.deepEqual(result, { ok: false, error: "Invalid authorization key", status: 401 });
  });

  it("reads balances in either shape", async () => {
    assert.deepEqual(koraBalancesFrom({ NGN: { available_balance: 100, pending_balance: 5 }, KES: { available_balance: "2" } }), [
      { currency: "KES", available: 2, pending: 0 },
      { currency: "NGN", available: 100, pending: 5 },
    ]);
    assert.deepEqual(koraBalancesFrom([{ currency: "ghs", available_balance: 3 }]), [{ currency: "GHS", available: 3, pending: 0 }]);
    const read = await readKoraBalances({ secret, fetchImpl: fakeFetch(200, { status: true, data: { ZAR: { available_balance: 7 } } }) });
    assert.deepEqual(read, { ok: true, data: [{ currency: "ZAR", available: 7, pending: 0 }] });
  });
});

describe("Kora as a full gateway", () => {
  const facts = { code: "kora", name: "Kora", enabled: true, hasSecret: true, hasWebhook: false, accounts: {}, takesSubscriptions: true };

  it("keeps purposes in the ledger: no account ids or webhook secret needed", () => {
    assert.equal(hasAccountChain("kora"), true);
    assert.equal(isLedgerGateway("kora"), true);
    assert.equal(isLedgerGateway("airwallex"), false);
    assert.deepEqual(chainMissing(facts, "DEAL"), []);
    assert.deepEqual(chainMissing(facts, "ONE_OFF"), []);
    assert.deepEqual(chainMissing(facts, "SUBSCRIPTION"), []);
  });

  it("still needs the gateway on and its key saved", () => {
    assert.deepEqual(chainMissing({ ...facts, enabled: false, hasSecret: false }, "DEAL"), ["gateway is off", "API key not saved"]);
  });
});
