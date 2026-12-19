import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { useReadyStripeDefault } from "./test-support/deal-gateway";
import { prisma } from "./db";
import { listAttributionSources } from "./deal-attribution";
import { grossWithinCap, summarizeLedger } from "./ledger";
import { requestPrefund, setGrossCapForTests } from "./marketplace-ledger";

describe("gross cap and ledger totals", () => {
  it("treats a zero cap as no cap and refuses a larger USD gross", () => {
    assert.equal(grossWithinCap({ grossCents: 50_000, maxGrossCents: 0 }).ok, true);
    assert.equal(grossWithinCap({ grossCents: 5_000, maxGrossCents: 5_000 }).ok, true);
    const over = grossWithinCap({ grossCents: 5_001, maxGrossCents: 5_000 });
    assert.equal(over.ok, false);
    if (!over.ok) assert.match(over.error, /Nothing was funded/);
  });

  it("sums each currency and leaves fees and shares out of the held amount", () => {
    const totals = summarizeLedger([
      {
        currency: "usd",
        grossCents: 10_000,
        feeType: "collaboration",
        entries: [
          { kind: "hold", amountCents: 10_000 },
          { kind: "fee", amountCents: 1_000 },
          { kind: "share", amountCents: 8_000 },
          { kind: "release", amountCents: 2_000 },
        ],
      },
      {
        currency: "GBP",
        grossCents: 7_500,
        entries: [{ kind: "hold", amountCents: 7_500 }],
      },
      {
        currency: "USD",
        grossCents: 1_000,
        feeType: "managed_intro",
        entries: [
          { kind: "hold", amountCents: 1_500 },
          { kind: "fee", amountCents: 200 },
        ],
      },
    ]);
    const usd = totals.find((row) => row.currency === "USD");
    const gbp = totals.find((row) => row.currency === "GBP");
    assert.equal(usd?.heldCents, 7_000 + 1_300);
    assert.equal(usd?.releasedCents, 2_000);
    assert.equal(usd?.feeCents, 1_200);
    assert.deepEqual(usd?.feesByType, [
      { feeType: "collaboration", amountCents: 1_000 },
      { feeType: "managed_intro", amountCents: 200 },
    ]);
    assert.equal(usd?.unbalanced, 1);
    assert.equal(gbp?.heldCents, 7_500);
    assert.equal(gbp?.feeCents, 0);
    assert.deepEqual(gbp?.feesByType, []);
  });

  it("keeps a blank currency out of the USD total", () => {
    const totals = summarizeLedger([
      {
        currency: "USD",
        grossCents: 1_000,
        entries: [{ kind: "hold", amountCents: 1_000 }],
      },
      {
        currency: "",
        grossCents: 2_000,
        entries: [{ kind: "hold", amountCents: 2_000 }],
      },
    ]);
    assert.equal(totals.find((row) => row.currency === "USD")?.heldCents, 1_000);
    assert.equal(totals.find((row) => row.currency === "")?.heldCents, 2_000);
    const source = readFileSync("src/lib/ledger.ts", "utf8");
    const marketplace = readFileSync("src/app/admin/contract-ledger/ledger-totals-panel.tsx", "utf8");
    const ops = readFileSync("src/app/admin/collaboration-ops/page.tsx", "utf8");
    assert.equal(source.includes('|| "USD"'), false);
    assert.equal(source.includes('?? "USD"'), false);
    assert.match(marketplace, /formatStoredMoney\(row\.heldCents, row\.currency\)/);
    assert.match(ops, /formatStoredMoney\(row\.heldCents, row\.currency\)/);
  });
});

describe("prefund gross cap", () => {
  let restoreGateway: () => void = () => undefined;
  before(() => {
    restoreGateway = useReadyStripeDefault();
  });
  after(() => restoreGateway());
  it("creates no row above the cap and does not treat the cap as a provider failure", async () => {
    const sources = await listAttributionSources();
    const source = sources.find((row) => row.active);
    if (!source) throw new Error("marketplace settings are missing");
    const titles = ["Cap blocks", "Cap allows"];
    try {
      setGrossCapForTests(5_000);
      const blocked = await requestPrefund({
        jurisdictionCode: "US",
        businessName: "Harbor Co",
        creatorSlug: "sofia-martinez",
        title: "Cap blocks",
        grossCents: 10_000,
        serviceLevel: "contracted",
        sourceId: source.id,
      });
      assert.equal(blocked.ok, false);
      if (!blocked.ok) assert.match(blocked.error, /admin cap/);
      assert.equal(await prisma.collaborationFunding.count({ where: { title: "Cap blocks" } }), 0);
      const allowed = await requestPrefund({
        jurisdictionCode: "US",
        businessName: "Harbor Co",
        creatorSlug: "sofia-martinez",
        title: "Cap allows",
        grossCents: 5_000,
        serviceLevel: "contracted",
        sourceId: source.id,
      });
      if (!allowed.ok) assert.doesNotMatch(allowed.error, /admin cap/);
      if (allowed.ok) {
        const row = await prisma.collaborationFunding.findFirst({
          where: { title: "Cap allows" },
          include: { entries: true },
        });
        assert.equal(row?.status, "awaiting_provider");
        assert.equal(row?.entries.length, 0);
      }
    } finally {
      setGrossCapForTests(null);
      await prisma.collaborationFunding.deleteMany({ where: { title: { in: titles } } });
    }
  });
});
