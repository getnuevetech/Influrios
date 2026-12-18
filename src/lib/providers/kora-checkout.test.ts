import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { koraChargeEventHandler, koraLocalAmount, koraLocalCurrency, koraPaymentCovers, openKoraCheckout } from "./kora-checkout";
import { gatewayConfirmsCharges, subscriptionModesFor } from "../providers";
import { prisma } from "../db";
import { encryptSecret } from "../provider-secrets";

const hasDbUrl = Boolean(process.env.DATABASE_URL);

describe("Kora local currency", () => {
  it("maps the four Kora countries to their currency", () => {
    assert.equal(koraLocalCurrency("ng"), "NGN");
    assert.equal(koraLocalCurrency("GH"), "GHS");
    assert.equal(koraLocalCurrency("KE"), "KES");
    assert.equal(koraLocalCurrency("ZA"), "ZAR");
    assert.equal(koraLocalCurrency("CM"), null);
    assert.equal(koraLocalCurrency(null), null);
  });

  it("converts USD with the admin FX rate and refuses without one", () => {
    assert.deepEqual(koraLocalAmount({ amountCents: 1000, currency: "USD", localCurrency: "NGN", minorPerUsd: 160_000 }), {
      ok: true,
      localMinor: 1_600_000,
      minorPerUsd: 160_000,
    });
    const missing = koraLocalAmount({ amountCents: 1000, currency: "USD", localCurrency: "NGN", minorPerUsd: null });
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.match(missing.error, /Nothing was charged/);
    assert.deepEqual(koraLocalAmount({ amountCents: 500, currency: "KES", localCurrency: "KES", minorPerUsd: null }), { ok: true, localMinor: 500, minorPerUsd: 100 });
    assert.equal(koraLocalAmount({ amountCents: 500, currency: "EUR", localCurrency: "KES", minorPerUsd: 1 }).ok, false);
    assert.equal(koraLocalAmount({ amountCents: 0, currency: "USD", localCurrency: "KES", minorPerUsd: 100 }).ok, false);
  });

  it("a payment covers the charge only in the same currency and at least the amount", () => {
    const row = { localCurrency: "NGN", localMinor: 1_600_000 };
    assert.equal(koraPaymentCovers(row, { amount: 16_000, currency: "NGN" }), true);
    assert.equal(koraPaymentCovers(row, { amount: 16_000.5, currency: "ngn" }), true);
    assert.equal(koraPaymentCovers(row, { amount: 15_999.99, currency: "NGN" }), false);
    assert.equal(koraPaymentCovers(row, { amount: 16_000, currency: "GHS" }), false);
  });
});

describe("Kora plans", () => {
  it("renews by a payment page each period and can be asked about a page", () => {
    assert.deepEqual([...subscriptionModesFor("kora")], ["pay_link"]);
    assert.equal(gatewayConfirmsCharges("kora"), true);
    assert.equal(gatewayConfirmsCharges("stripe"), false);
  });
});

describe("Kora checkout", { skip: !hasDbUrl }, () => {
  const objectId = `test_kora_${Date.now()}`;
  const fake = (calls: { body?: Record<string, unknown> }[]) =>
    (async (_url: string, init?: RequestInit) => {
      calls.push({ body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify({ status: true, data: { checkout_url: "https://checkout.korapay.com/pay/abc", reference: "x" } }), { status: 200 });
    }) as unknown as typeof fetch;

  after(async () => {
    await prisma.koraCharge.deleteMany({ where: { objectId } }).catch(() => undefined);
  });

  it("opens a local-currency checkout, stores the rate, and reuses it", async () => {
    await prisma.integrationProvider.upsert({
      where: { kind_code: { kind: "payment", code: "kora" } },
      update: { enabled: true, secretCipher: encryptSecret("sk_test_kora_ci") },
      create: { kind: "payment", code: "kora", name: "Kora", enabled: true, secretCipher: encryptSecret("sk_test_kora_ci") },
    });
    await prisma.fxRate.upsert({ where: { currency: "NGN" }, update: { minorPerUsd: 160_000, active: true }, create: { currency: "NGN", minorPerUsd: 160_000 } });
    const calls: { body?: Record<string, unknown> }[] = [];
    const input = {
      purpose: "mentorship" as const,
      objectId,
      amountCents: 2500,
      currency: "USD",
      countryCode: "NG",
      title: "Mentorship",
      email: "payer@example.com",
      redirectUrl: "https://example.com/back",
      fetchImpl: fake(calls),
    };
    const opened = await openKoraCheckout(input);
    assert.equal(opened.ok, true);
    if (!opened.ok) return;
    assert.equal(opened.localCurrency, "NGN");
    assert.equal(opened.localMinor, 4_000_000);
    assert.equal(calls[0]?.body?.amount, 40_000);
    assert.equal(calls[0]?.body?.currency, "NGN");
    const row = await prisma.koraCharge.findUnique({ where: { reference: opened.reference } });
    assert.equal(row?.minorPerUsd, 160_000);
    assert.equal(row?.status, "open");
    const again = await openKoraCheckout(input);
    assert.equal(again.ok && again.reference, opened.reference);
    assert.equal(calls.length, 1, "an open checkout is reused");

    const refused = await openKoraCheckout({ ...input, objectId: `${objectId}_x`, countryCode: "CM" });
    assert.equal(refused.ok, false);

    // A short payment is kept for review and applies nothing.
    const short = await koraChargeEventHandler({
      event: "charge.success",
      reference: opened.reference,
      merchantReference: "",
      status: "success",
      amount: 39_000,
      currency: "NGN",
      data: {},
    });
    assert.deepEqual(short, { handled: true, ok: true, result: "mismatch" });
    const failed = await koraChargeEventHandler({ event: "charge.failed", reference: opened.reference, merchantReference: "", status: "failed", amount: 0, currency: "NGN", data: {} });
    assert.deepEqual(failed, { handled: true, ok: true, result: "failed" });
    assert.equal((await prisma.koraCharge.findUnique({ where: { reference: opened.reference } }))?.status, "failed");
    const unknown = await koraChargeEventHandler({ event: "charge.success", reference: "not_ours", merchantReference: "", status: "success", amount: 1, currency: "NGN", data: {} });
    assert.deepEqual(unknown, { handled: false });
  });
});
