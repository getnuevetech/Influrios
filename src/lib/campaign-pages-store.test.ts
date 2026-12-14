import assert from "node:assert/strict";
import test from "node:test";

import { prisma } from "./db";
import { withCampaignTestLock } from "./campaign-pages/test-lock";
import {
  createCampaignPageDraft,
  decideCampaignPage,
  endCampaignPage,
  resolveCampaignOwner,
  submitCampaignPage,
  type CampaignOwner,
} from "./campaign-pages/store";
import { saveCampaignPageSettings, saveCampaignPlanRow } from "./campaign-pages/settings";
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

const stamp = Date.now().toString(36);

async function setPlan(code: string, audience: "creator" | "business", max: number) {
  await saveCampaignPlanRow({
    actor: "test",
    planCode: code,
    audience,
    values: { enabled: max > 0, max, aiCopy: 0, aiImages: 0, extraPriceCents: 0 },
  });
  invalidateEntitlementCache();
}

async function draft(owner: CampaignOwner, actor: string, name: string) {
  const made = await createCampaignPageDraft(owner, { actorUserId: actor, code: `${name}-${stamp}` });
  assert.ok(made.ok, JSON.stringify(made));
  return made.ok ? made.value.id : "";
}

test("slot check, credits, downgrade and roles against Postgres", async (t) => {
  if (!(await dbReady(t))) return;
  await withCampaignTestLock(async () => {
    await ensureLaunchEntitlements();
    const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
    await saveCampaignPageSettings({ ...(before ?? {}), enabled: true }, "test");
    try {
      const user = await prisma.user.create({ data: { email: `cp-${stamp}@example.com`, role: "CREATOR", planTier: "PRO" } });
      const bizUser = await prisma.user.create({ data: { email: `cpb-${stamp}@example.com`, role: "BUSINESS" } });
      const other = await prisma.user.create({ data: { email: `cpo-${stamp}@example.com`, role: "BUSINESS" } });
      const workspace = await prisma.businessWorkspace.create({
        data: { name: `CP ${stamp}`, plan: "BUSINESS_PRO", industry: "Beauty", ownerUserId: bizUser.id },
      });
      await setPlan("PRO", "creator", 1);
      await setPlan("BUSINESS_PRO", "business", 1);

      const owner = await resolveCampaignOwner({ userId: user.id, audience: "creator" });
      assert.ok(owner);
      assert.equal(owner!.planCode, "PRO");
      const biz = await resolveCampaignOwner({ userId: bizUser.id, audience: "business" });
      assert.equal(biz?.workspaceId, workspace.id);
      assert.equal(biz?.planCode, "BUSINESS_PRO");
      assert.equal(await resolveCampaignOwner({ userId: other.id, audience: "business", workspaceId: workspace.id }), null);

      // Two submits at once with a limit of 1: exactly one wins.
      const a = await draft(owner!, user.id, "a");
      const b = await draft(owner!, user.id, "b");
      const both = await Promise.all([
        submitCampaignPage({ owner: owner!, pageId: a, actorUserId: user.id }),
        submitCampaignPage({ owner: owner!, pageId: b, actorUserId: user.id }),
      ]);
      assert.equal(both.filter((r) => r.ok).length, 1);
      const lost = both.find((r) => !r.ok);
      assert.equal(lost && !lost.ok && lost.refusal.reason, "limit_reached");

      // The workspace has its own limit.
      const w = await draft(biz!, bizUser.id, "w");
      assert.ok((await submitCampaignPage({ owner: biz!, pageId: w, actorUserId: bizUser.id })).ok);

      // Another account cannot submit this page.
      const intruder = await resolveCampaignOwner({ userId: other.id, audience: "creator" });
      assert.equal((await submitCampaignPage({ owner: intruder!, pageId: b, actorUserId: other.id })).ok, false);

      // Rejection frees the slot; the other page then fits.
      const winner = both[0].ok ? a : b;
      const loser = winner === a ? b : a;
      await decideCampaignPage({ pageId: winner, outcome: "rejected", reviewer: "ai", reasons: ["Price not in the brief"] });
      const rejected = await prisma.campaignPage.findUnique({ where: { id: winner } });
      assert.equal(rejected?.status, "draft");
      assert.ok((await submitCampaignPage({ owner: owner!, pageId: loser, actorUserId: user.id })).ok);

      // A bought credit lets one more page in, comes back on rejection, and is spent once live.
      const credit = await prisma.campaignPageCredit.create({
        data: { ownerKey: owner!.key, creatorUserId: user.id, amountCents: 499 },
      });
      assert.deepEqual(await submitCampaignPage({ owner: owner!, pageId: winner, actorUserId: user.id }), {
        ok: true,
        value: { status: "in_review", use: "credit" },
      });
      assert.equal((await prisma.campaignPageCredit.findUnique({ where: { id: credit.id } }))?.status, "held");
      await decideCampaignPage({ pageId: winner, outcome: "rejected", reviewer: "ai" });
      assert.equal((await prisma.campaignPageCredit.findUnique({ where: { id: credit.id } }))?.status, "available");
      await submitCampaignPage({ owner: owner!, pageId: winner, actorUserId: user.id });
      await decideCampaignPage({ pageId: winner, outcome: "approved", reviewer: "ai" });
      assert.equal((await prisma.campaignPage.findUnique({ where: { id: winner } }))?.status, "live");
      assert.equal((await prisma.campaignPageCredit.findUnique({ where: { id: credit.id } }))?.status, "spent");

      // Downgrade to 0 pages-on: running pages stay, new submits are refused.
      await decideCampaignPage({ pageId: loser, outcome: "approved", reviewer: "ai" });
      await setPlan("PRO", "creator", 0);
      const c = await createCampaignPageDraft(owner!, { actorUserId: user.id, code: `c-${stamp}` });
      assert.equal(!c.ok && c.refusal.reason, "no_feature");
      await setPlan("PRO", "creator", 1);
      const d = await draft(owner!, user.id, "d");
      await prisma.campaignPage.update({ where: { id: winner }, data: { creditId: null } });
      const overLimit = await submitCampaignPage({ owner: owner!, pageId: d, actorUserId: user.id });
      assert.equal(!overLimit.ok && overLimit.refusal.reason, "over_limit_after_downgrade");
      assert.equal((await prisma.campaignPage.findUnique({ where: { id: loser } }))?.status, "live");

      // Ending frees the slot.
      assert.ok((await endCampaignPage({ owner: owner!, pageId: winner, actorUserId: user.id })).ok);
      assert.ok((await submitCampaignPage({ owner: owner!, pageId: d, actorUserId: user.id })).ok === false);
      assert.ok((await endCampaignPage({ owner: owner!, pageId: loser, actorUserId: user.id })).ok);
      assert.ok((await submitCampaignPage({ owner: owner!, pageId: d, actorUserId: user.id })).ok);

      const audit = await prisma.auditLog.count({ where: { action: "campaign_page.limit_denied", actor: user.id } });
      assert.ok(audit >= 2);

      await prisma.campaignPage.deleteMany({ where: { ownerKey: { in: [owner!.key, biz!.key] } } });
      await prisma.campaignPageCredit.deleteMany({ where: { ownerKey: owner!.key } });
      await prisma.businessWorkspace.delete({ where: { id: workspace.id } });
      await prisma.user.deleteMany({ where: { id: { in: [user.id, bizUser.id, other.id] } } });
    } finally {
      await setPlan("PRO", "creator", 0);
      await setPlan("BUSINESS_PRO", "business", 0);
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: before?.enabled ?? false }, "test");
    }
  });
});
