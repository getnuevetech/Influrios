import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { koraRefundEventHandler, koraRefundLocalMinor, requestKoraRefund } from "./kora-refunds";
import { koraSplitFor } from "./kora-checkout";
import { gatewayTaxMover, TAX_TRANSFER_GATEWAYS } from "../providers";
import { prisma } from "../db";
import { encryptSecret } from "../provider-secrets";

const hasDbUrl = Boolean(process.env.DATABASE_URL);

describe("Kora refunds and splits", () => {
  it("refunds in the charge's local currency at the rate it was paid", () => {
    assert.equal(koraRefundLocalMinor({ amountCents: 1000, currency: "USD", charge: { localCurrency: "NGN", minorPerUsd: 160_000 } }), 1_600_000);
    assert.equal(koraRefundLocalMinor({ amountCents: 700, currency: "KES", charge: { localCurrency: "KES", minorPerUsd: 100 } }), 700);
  });

  it("never splits deal money; plans and one-off fees use their own rule", () => {
    const settings = { splitSubscription: "SPL_SUB", splitOneOff: "SPL_ONE" };
    assert.equal(koraSplitFor("funding", settings), "");
    assert.equal(koraSplitFor("subscription", settings), "SPL_SUB");
    assert.equal(koraSplitFor("featured", settings), "SPL_ONE");
    assert.equal(koraSplitFor("mentorship", { splitSubscription: "", splitOneOff: "" }), "");
  });

  it("moves deal tax on Kora", async () => {
    assert.ok((TAX_TRANSFER_GATEWAYS as readonly string[]).includes("kora"));
    assert.equal(typeof (await gatewayTaxMover("kora")), "function");
  });
});

describe("Kora refund round trip", { skip: !hasDbUrl }, () => {
  const reference = `inf_test_refund_${Date.now()}`;
  const key = `refund_test_${Date.now()}`;

  after(async () => {
    await prisma.moneyMovement.deleteMany({ where: { idempotencyKey: { startsWith: `kora:${key}` } } }).catch(() => undefined);
    await prisma.koraCharge.deleteMany({ where: { reference } }).catch(() => undefined);
  });

  it("asks Kora for a partial refund in local currency and settles it on refund.success", async () => {
    await prisma.integrationProvider.upsert({
      where: { kind_code: { kind: "payment", code: "kora" } },
      update: { enabled: true, secretCipher: encryptSecret("sk_test_kora_ci") },
      create: { kind: "payment", code: "kora", name: "Kora", enabled: true, secretCipher: encryptSecret("sk_test_kora_ci") },
    });
    await prisma.koraCharge.create({
      data: { reference, purpose: "mentorship", objectId: "x", amountCents: 2000, currency: "USD", localCurrency: "NGN", localMinor: 3_200_000, minorPerUsd: 160_000, status: "paid" },
    });
    const sent: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ status: true, data: { status: "processing" } }), { status: 200 });
    }) as unknown as typeof fetch;
    const tooMuch = await requestKoraRefund({ chargeReference: reference, amountCents: 2001, movementKey: key, reason: "test", fetchImpl });
    assert.equal(tooMuch.ok, false);
    const refund = await requestKoraRefund({ chargeReference: reference, amountCents: 500, movementKey: key, reason: "test", fetchImpl });
    assert.equal(refund.ok, true);
    assert.equal(sent[0]?.amount, 8000);
    assert.equal(sent[0]?.payment_reference, reference);
    if (!refund.ok) return;
    const again = await requestKoraRefund({ chargeReference: reference, amountCents: 500, movementKey: key, reason: "test", fetchImpl });
    assert.equal(again.ok && again.reference, refund.reference);
    assert.equal(sent.length, 1, "a sent refund is not sent twice");
    const base = { merchantReference: "", amount: 80, currency: "NGN", data: {} };
    assert.deepEqual(await koraRefundEventHandler({ ...base, event: "refund.success", reference: refund.reference, status: "success" }), { handled: true, ok: true, result: "refunded" });
    const row = await prisma.moneyMovement.findUnique({ where: { idempotencyKey: `kora:${key}` } });
    assert.equal(row?.status, "settled");
    assert.deepEqual(await koraRefundEventHandler({ ...base, event: "transfer.success", reference: "x", status: "success" }), { handled: false });
  });
});
