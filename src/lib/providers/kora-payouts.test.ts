import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import {
  decodeKoraDestination,
  encodeKoraDestination,
  koraDestinationProblem,
  koraPayoutLocalMinor,
  koraTransferEventHandler,
  maskKoraDestination,
  saveKoraPayoutAccount,
} from "./kora-payouts";
import { gatewayNeedsInfluencerAccount } from "../payout-gateway-accounts";
import { choosePayoutOnboardingRail, payoutMethodsCompatibleWithCollection } from "../payout-readiness";
import { prisma } from "../db";
import { encryptSecret } from "../provider-secrets";

const hasDbUrl = Boolean(process.env.DATABASE_URL);

describe("Kora payout destination", () => {
  it("round-trips and masks the destination", () => {
    const dest = { method: "bank" as const, country: "NG", code: "058", number: "0123456789" };
    const token = encodeKoraDestination(dest);
    assert.equal(token, "bank|NG|058|0123456789");
    assert.deepEqual(decodeKoraDestination(token), dest);
    assert.equal(decodeKoraDestination("card|NG|1|2"), null);
    assert.equal(maskKoraDestination(dest), "Bank 058 ••••6789");
  });

  it("checks the typed details per country", () => {
    assert.equal(koraDestinationProblem({ country: "NG", method: "bank", code: "058", number: "0123456789" }), null);
    assert.match(koraDestinationProblem({ country: "NG", method: "bank", code: "058", number: "12345" }) ?? "", /10 digits/);
    assert.match(koraDestinationProblem({ country: "NG", method: "momo", code: "mtn", number: "2348000000000" }) ?? "", /not offered/);
    assert.equal(koraDestinationProblem({ country: "KE", method: "momo", code: "safaricom-ke", number: "254700000000" }), null);
    assert.match(koraDestinationProblem({ country: "CM", method: "momo", code: "mtn", number: "237600000000" }) ?? "", /Nigeria, Ghana, Kenya and South Africa/);
  });

  it("pays USD out at the deal's own rate when the currency matches, else the admin rate", () => {
    const dealRate = { localCurrency: "NGN", minorPerUsd: 160_000 };
    assert.deepEqual(koraPayoutLocalMinor({ amountCents: 1000, currency: "USD", localCurrency: "NGN", dealRate, adminMinorPerUsd: 150_000 }), {
      ok: true,
      localMinor: 1_600_000,
      minorPerUsd: 160_000,
    });
    assert.deepEqual(koraPayoutLocalMinor({ amountCents: 1000, currency: "USD", localCurrency: "KES", dealRate, adminMinorPerUsd: 13_000 }), {
      ok: true,
      localMinor: 130_000,
      minorPerUsd: 13_000,
    });
    assert.equal(koraPayoutLocalMinor({ amountCents: 1000, currency: "USD", localCurrency: "KES", dealRate, adminMinorPerUsd: null }).ok, false);
    assert.deepEqual(koraPayoutLocalMinor({ amountCents: 500, currency: "NGN", localCurrency: "NGN", dealRate: null, adminMinorPerUsd: null }), { ok: true, localMinor: 500, minorPerUsd: 100 });
  });
});

describe("Kora payout route", () => {
  it("needs an influencer account and opens the Kora payout page", () => {
    assert.equal(gatewayNeedsInfluencerAccount("kora"), true);
    const rail = choosePayoutOnboardingRail({
      countryCode: "NG",
      corridorActive: true,
      collectionProviderCode: "kora",
      stripeConnectReady: false,
      providerReady: false,
      hasStripeConnectAccount: false,
      hasProviderAccount: false,
    });
    assert.equal(rail.rail, "provider");
    assert.equal(rail.showProvider, true);
    assert.deepEqual(payoutMethodsCompatibleWithCollection("kora", ["local_bank", "mpesa", "usd_bank"]), ["local_bank", "mpesa"]);
  });
});

describe("Kora payout account and transfer events", { skip: !hasDbUrl }, () => {
  const slug = `kora-payout-test-${Date.now()}`;
  let creatorId = "";

  after(async () => {
    if (creatorId) {
      await prisma.payoutGatewayAccount.deleteMany({ where: { creatorId } }).catch(() => undefined);
      await prisma.creator.delete({ where: { id: creatorId } }).catch(() => undefined);
    }
    await prisma.creatorKycSubmission.deleteMany({ where: { creatorSlug: slug } }).catch(() => undefined);
    await prisma.moneyMovement.deleteMany({ where: { idempotencyKey: { startsWith: `kora:test_${slug}` } } }).catch(() => undefined);
  });

  it("saves a Nigerian bank account and matches the name Kora returns with the verified name", async () => {
    await prisma.integrationProvider.upsert({
      where: { kind_code: { kind: "payment", code: "kora" } },
      update: { enabled: true, secretCipher: encryptSecret("sk_test_kora_ci") },
      create: { kind: "payment", code: "kora", name: "Kora", enabled: true, secretCipher: encryptSecret("sk_test_kora_ci") },
    });
    const creator = await prisma.creator.create({ data: { slug, displayName: "Ada Obi", locationCountry: "Nigeria" } as never });
    creatorId = creator.id;
    await prisma.creatorKycSubmission.create({ data: { creatorSlug: slug, creatorId, countryCode: "NG", kycModel: "gateway", status: "verified", legalName: "Ada Obi" } });
    const lookup = (name: string) =>
      (async () => new Response(JSON.stringify({ status: true, data: { account_name: name } }), { status: 200 })) as unknown as typeof fetch;
    const saved = await saveKoraPayoutAccount({ creatorId, country: "NG", method: "bank", code: "058", number: "0123456789", fetchImpl: lookup("OBI ADA") });
    assert.deepEqual(saved, { ok: true, nameCheck: "match", holderName: "OBI ADA" });
    const other = await saveKoraPayoutAccount({ creatorId, country: "NG", method: "bank", code: "058", number: "0123456780", fetchImpl: lookup("John Smith") });
    assert.equal(other.ok && other.nameCheck, "mismatch");
    const row = await prisma.payoutGatewayAccount.findUnique({ where: { creatorId_gateway: { creatorId, gateway: "kora" } } });
    assert.equal(row?.beneficiaryId, "bank|NG|058|0123456780");
    // South Africa has no Kora name lookup: the account waits for admin review.
    const za = await saveKoraPayoutAccount({ creatorId, country: "ZA", method: "bank", code: "250655", number: "62000000000" });
    assert.equal(za.ok && za.nameCheck, "unchecked");
  });

  it("settles and fails a payout movement from signed transfer events", async () => {
    const make = (n: number) =>
      prisma.moneyMovement.create({
        data: { gateway: "kora", kind: "influencer_payout", fromRole: "COLLABORATION", toRole: "INFLUENCER", amountCents: 100, currency: "USD", idempotencyKey: `kora:test_${slug}_${n}`, externalRef: `ref_${slug}_${n}`, status: "sent" },
      });
    const a = await make(1);
    const b = await make(2);
    const base = { merchantReference: "", amount: 1, currency: "NGN", data: {} };
    assert.deepEqual(await koraTransferEventHandler({ ...base, event: "transfer.success", reference: a.externalRef, status: "success" }), { handled: true, ok: true, result: "settled" });
    assert.equal((await prisma.moneyMovement.findUnique({ where: { id: a.id } }))?.status, "settled");
    assert.deepEqual(await koraTransferEventHandler({ ...base, event: "transfer.failed", reference: b.externalRef, status: "failed" }), { handled: true, ok: true, result: "failed" });
    assert.equal((await prisma.moneyMovement.findUnique({ where: { id: b.id } }))?.status, "failed");
    assert.deepEqual(await koraTransferEventHandler({ ...base, event: "charge.success", reference: "x", status: "success" }), { handled: false });
  });
});
