import assert from "node:assert/strict";
import test from "node:test";

import { prisma } from "./db";
import { withCampaignTestLock } from "./campaign-pages/test-lock";
import { confirmCampaignCreditPayment, extraPageOffer, startExtraPagePurchase } from "./campaign-pages/purchase";
import { saveCampaignPageSettings, saveCampaignPlanRow } from "./campaign-pages/settings";
import { createCampaignPageDraft, resolveCampaignOwner, slotUsage, submitCampaignPage } from "./campaign-pages/store";
import { ensureLaunchEntitlements, invalidateEntitlementCache } from "./entitlements-db";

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

test("buying an extra page: checkout, one credit per payment, used at the limit", async (t) => {
  if (!(await dbReady(t))) return;
  await withCampaignTestLock(async () => {
    await ensureLaunchEntitlements();
    const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
    await saveCampaignPageSettings({ ...(before ?? {}), enabled: true, extraAiCopy: 4, extraAiImages: 2, extraMaxRunDays: 14 }, "test");
    // The extra page price is one admin setting for every plan.
    const setPlan = async (extraPriceCents: number) => {
      await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: true, max: 1, aiCopy: 0, aiImages: 0 } });
      const current = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
      await saveCampaignPageSettings({ ...(current ?? {}), extraPriceCents }, "test");
      invalidateEntitlementCache();
    };
    await setPlan(0);
    const stamp = Date.now().toString(36);
    const user = await prisma.user.create({ data: { email: `buy-${stamp}@example.com`, role: "CREATOR", planTier: "PLUS" } });
    try {
      const owner = (await resolveCampaignOwner({ userId: user.id, audience: "creator" }))!;
      const opened: Record<string, string>[] = [];
      const open = async (input: { amountCents: number; successUrl: string; metadata: Record<string, string> }) => {
        opened.push({ ...input.metadata, amount: String(input.amountCents), success: input.successUrl });
        return { ok: true as const, id: `cs_test_${stamp}`, url: "https://checkout.stripe.test/pay" };
      };

      // No extra page price set: nothing to buy.
      assert.equal(await extraPageOffer(owner), null);
      assert.equal((await startExtraPagePurchase({ owner, actorUserId: user.id, returnUrl: "https://x.test/creator/campaign-pages", open })).ok, false);
      assert.equal(opened.length, 0);

      await setPlan(499);
      const offer = await extraPageOffer(owner);
      assert.deepEqual(offer, { priceCents: 499, priceLabel: "$4.99", maxRunDays: 14, aiCopy: 4, aiImages: 2 });
      assert.equal((await extraPageOffer({ ...owner, role: "member" })), null, "members can't buy");
      const started = await startExtraPagePurchase({ owner, actorUserId: user.id, returnUrl: "https://x.test/creator/campaign-pages", open });
      assert.deepEqual(started, { ok: true, url: "https://checkout.stripe.test/pay" });
      assert.equal(opened[0].purpose, "campaign_page_credit");
      assert.equal(opened[0].ownerKey, owner.key);
      assert.equal(opened[0].amount, "499");
      assert.match(opened[0].success, /notice=bought$/);
      assert.equal(await prisma.campaignPageCredit.count({ where: { ownerKey: owner.key } }), 0, "no credit before payment");

      const paid = { checkoutSessionId: `cs_test_${stamp}`, ownerKey: owner.key, userId: user.id, amountCents: 499, currency: "USD", paid: true };
      const unpaid = await confirmCampaignCreditPayment({ ...paid, paid: false });
      assert.equal(unpaid.ok, false);
      // The same payment delivered three times at once still adds one credit.
      const results = await Promise.all([confirmCampaignCreditPayment(paid), confirmCampaignCreditPayment(paid), confirmCampaignCreditPayment(paid)]);
      assert.ok(results.every((r) => r.ok));
      assert.equal(results.filter((r) => r.ok && !r.duplicate).length, 1);
      const credits = await prisma.campaignPageCredit.findMany({ where: { ownerKey: owner.key } });
      assert.equal(credits.length, 1);
      assert.equal(credits[0].aiCopy, 4);
      assert.equal(credits[0].maxRunDays, 14);
      assert.equal(credits[0].currency, "usd");
      assert.equal((await confirmCampaignCreditPayment({ ...paid, ownerKey: "x:nope", checkoutSessionId: "cs_other" })).ok, false);

      // The plan's one slot, then the bought page.
      const a = await createCampaignPageDraft(owner, { actorUserId: user.id, code: `buy-a-${stamp}` });
      const b = await createCampaignPageDraft(owner, { actorUserId: user.id, code: `buy-b-${stamp}` });
      assert.ok(a.ok && b.ok);
      assert.ok((await submitCampaignPage({ owner, pageId: a.ok ? a.value.id : "", actorUserId: user.id })).ok);
      const second = await submitCampaignPage({ owner, pageId: b.ok ? b.value.id : "", actorUserId: user.id });
      assert.ok(second.ok && second.value.use === "credit");
      const usage = await slotUsage(prisma, owner.key, new Date());
      assert.equal(usage.usedCreditSlots, 1);
      assert.equal(usage.availableCredits, 0);
      assert.equal(await prisma.auditLog.count({ where: { action: "campaign_page.credit_bought", actor: user.id } }), 1);
    } finally {
      await prisma.campaignPage.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.campaignPageCredit.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
      await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: false, max: 0, aiCopy: 0, aiImages: 0 } });
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: before?.enabled ?? false }, "test");
    }
  });
});
