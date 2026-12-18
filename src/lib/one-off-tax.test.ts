import assert from "node:assert/strict";
import test from "node:test";

import { prisma } from "./db";
import { withCampaignTestLock } from "./campaign-pages/test-lock";
import { confirmCampaignCreditPayment, startExtraPagePurchase } from "./campaign-pages/purchase";
import { saveCampaignPageSettings, saveCampaignPlanRow } from "./campaign-pages/settings";
import { resolveCampaignOwner } from "./campaign-pages/store";
import { ensureLaunchEntitlements, invalidateEntitlementCache } from "./entitlements-db";
import { oneOffFeesOwing, oneOffTax } from "./one-off-payments";
import { saveTaxConfiguration } from "./payment-standard-store";

async function dbReady(t: { skip: (msg?: string) => void }) {
  if (!process.env.DATABASE_URL) {
    t.skip("DATABASE_URL not set");
    return false;
  }
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    t.skip("Postgres not reachable");
    return false;
  }
}

function taxRule(countryCode: string, appliesTo: string, rateBps: number) {
  return saveTaxConfiguration({
    name: `test ${countryCode} ${appliesTo} ${Date.now()}`,
    appliesTo,
    customerRole: "subscriber",
    linkedIds: [],
    countryCode,
    regionCode: "",
    environment: "sandbox",
    providerCode: "",
    providerAccountId: "",
    calculationMethod: "percentage",
    taxCategory: "",
    inclusive: false,
    liableEntity: "",
    registrationStatus: "not_synced",
    filingArrangement: "",
    filingOwner: "",
    rateBps,
    jurisdiction: "",
    effectiveFrom: new Date(),
    effectiveTo: null,
    treatment: "taxable",
    status: "ready",
    planIds: [],
    feeRuleIds: [],
    serviceIds: [],
    activate: true,
  });
}

test("one-off charges: own product rate, Others fallback, none, and the paid split", async (t) => {
  if (!(await dbReady(t))) return;
  // Two test-only countries keep other tests' rules out of the way.
  const others = await taxRule("TV", "others", 1200);
  const featured = await taxRule("TV", "featured_placement", 500);
  const ids = [others.id, featured.id];
  try {
    const feat = await oneOffTax({ kind: "featured_placement", countryCode: "TV", baseCents: 10_000, currency: "USD" });
    const page = await oneOffTax({ kind: "campaign_credit", countryCode: "TV", baseCents: 10_000, currency: "USD" });
    const none = await oneOffTax({ kind: "mentorship", countryCode: "NR", baseCents: 4_900, currency: "USD" });
    const blank = await oneOffTax({ kind: "mentorship", countryCode: "", baseCents: 4_900, currency: "USD" });
    assert.equal(feat.ok && feat.taxCents, 500, "Featured placement uses its own rate");
    assert.equal(page.ok && page.taxCents, 1_200, "Extra campaign page falls back to Others");
    assert.equal(none.ok && none.taxCents, 0, "no rate in that country adds no tax");
    assert.equal(blank.ok && blank.taxCents, 0, "no buyer country adds no tax");

    await withCampaignTestLock(async () => {
      await ensureLaunchEntitlements();
      const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
      await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: true, max: 1, aiCopy: 0, aiImages: 0 } });
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: true, extraPriceCents: 1_000 }, "test");
      invalidateEntitlementCache();
      const stamp = Date.now().toString(36);
      const user = await prisma.user.create({ data: { email: `tax-buy-${stamp}@example.com`, role: "CREATOR", planTier: "PLUS" } });
      try {
        const owner = (await resolveCampaignOwner({ userId: user.id, audience: "creator" }))!;
        const opened: { amountCents: number; name: string; metadata: Record<string, string> }[] = [];
        const open = async (input: { amountCents: number; name: string; metadata: Record<string, string> }) => {
          opened.push(input);
          return { ok: true as const, id: `cs_tax_${stamp}`, url: "https://checkout.stripe.test/pay" };
        };
        const started = await startExtraPagePurchase({ owner, actorUserId: user.id, returnUrl: "https://x.test/c", open, countryCode: "TV" });
        assert.equal(started.ok, true);
        assert.equal(opened[0].amountCents, 1_120, "price plus 12% Others tax");
        assert.equal(opened[0].metadata.taxCents, "120");
        assert.equal(opened[0].metadata.priceCents, "1000");
        assert.match(opened[0].name, /Price \$10\.00 · Tax \$1\.20/);

        const paid = await confirmCampaignCreditPayment({ checkoutSessionId: `cs_tax_${stamp}`, ownerKey: owner.key, userId: user.id, amountCents: 1_120, taxCents: 120, currency: "usd", paid: true });
        assert.equal(paid.ok, true);
        const credit = await prisma.campaignPageCredit.findFirstOrThrow({ where: { ownerKey: owner.key } });
        assert.equal(credit.amountCents, 1_000, "the fee part");
        assert.equal(credit.taxCents, 120, "the tax part");
        const owing = (await oneOffFeesOwing()).find((row) => row.id === credit.id);
        assert.equal(owing?.taxCents, 120, "fee and tax wait to move until Operations and Tax accounts are set");

        // No rate for the buyer's country: the price alone.
        opened.length = 0;
        await startExtraPagePurchase({ owner, actorUserId: user.id, returnUrl: "https://x.test/c", open, countryCode: "NR" });
        assert.equal(opened[0].amountCents, 1_000);
        assert.equal(opened[0].metadata.taxCents, "0");

        // A named extra from the Pricing table is added, taxed like the price, and moves with the fee.
        const extrasBefore = await prisma.priceElementSettings.findUnique({ where: { id: "default" } });
        await prisma.priceElementSettings.upsert({ where: { id: "default" }, create: { id: "default", extra1Enabled: true, extra1Name: "Insurance" }, update: { extra1Enabled: true, extra1Name: "Insurance" } });
        await prisma.countryPrice.create({ data: { countryCode: "TV", productKey: "campaign_page", period: "once", extra1Method: "fixed", extra1Value: 100 } });
        try {
          opened.length = 0;
          await startExtraPagePurchase({ owner, actorUserId: user.id, returnUrl: "https://x.test/c", open, countryCode: "TV" });
          assert.equal(opened[0].amountCents, 1_000 + 100 + 132, "price, insurance, 12% tax on both");
          assert.equal(opened[0].metadata.extraCents, "100");
          assert.match(opened[0].name, /Insurance \$1\.00/);
          const second = await confirmCampaignCreditPayment({ checkoutSessionId: `cs_tax2_${stamp}`, ownerKey: owner.key, userId: user.id, amountCents: 1_232, taxCents: 132, extraCents: 100, feeCents: 0, currency: "usd", paid: true });
          assert.equal(second.ok, true);
          const credit2 = await prisma.campaignPageCredit.findUniqueOrThrow({ where: { checkoutSessionId: `cs_tax2_${stamp}` } });
          assert.deepEqual([credit2.amountCents, credit2.extraCents, credit2.taxCents], [1_000, 100, 132]);
          const owing2 = (await oneOffFeesOwing()).find((row) => row.id === credit2.id);
          assert.equal(owing2?.amountCents, 1_100, "price and extra move to Operations together");
        } finally {
          await prisma.countryPrice.deleteMany({ where: { countryCode: "TV" } });
          if (extrasBefore) await prisma.priceElementSettings.update({ where: { id: "default" }, data: { extra1Enabled: extrasBefore.extra1Enabled, extra1Name: extrasBefore.extra1Name } });
          else await prisma.priceElementSettings.delete({ where: { id: "default" } });
        }
      } finally {
        await prisma.campaignPageCredit.deleteMany({ where: { purchasedByUserId: user.id } });
        await prisma.auditLog.deleteMany({ where: { actor: user.id } }).catch(() => undefined);
        await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
        if (before) await saveCampaignPageSettings(before as never, "test");
        invalidateEntitlementCache();
      }
    });
  } finally {
    await prisma.taxPolicyVersion.updateMany({ where: { id: { in: ids } }, data: { status: "replaced" } });
  }
});
