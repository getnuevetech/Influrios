import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";

import { prisma } from "./db";
import { withCampaignTestLock } from "./campaign-pages/test-lock";
import { campaignMediaPath } from "./campaign-pages/media";
import { loadPublicCampaign } from "./campaign-pages/public";
import { sweepCampaignPages } from "./campaign-pages/publish";
import { markCreditRefunded } from "./campaign-pages/purchase";
import { sweepCampaignAssets } from "./campaign-pages/retention";
import { saveCampaignPageSettings, saveCampaignPlanRow } from "./campaign-pages/settings";
import { createCampaignPageDraft, resolveCampaignOwner, slotUsage, submitCampaignPage } from "./campaign-pages/store";
import { ensureLaunchEntitlements, invalidateEntitlementCache } from "./entitlements-db";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]);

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

test("hardening: image retention, refunds, downgrade, cancel, expiry and the master switch", async (t) => {
  if (!(await dbReady(t))) return;
  await withCampaignTestLock(async () => {
    await ensureLaunchEntitlements();
    const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
    await saveCampaignPageSettings({ ...(before ?? {}), enabled: true, imageRetentionDays: 30 }, "test");
    const setPlan = async (values: { enabled: boolean; max: number }) => {
      await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { ...values, aiCopy: 0, aiImages: 0, extraPriceCents: 500 } });
      invalidateEntitlementCache();
    };
    await setPlan({ enabled: true, max: 2 });
    const stamp = Date.now().toString(36);
    const user = await prisma.user.create({ data: { email: `hard-${stamp}@example.com`, role: "CREATOR", planTier: "PLUS" } });
    const folder = `hard_${stamp}`;
    try {
      const owner = (await resolveCampaignOwner({ userId: user.id, audience: "creator" }))!;
      const now = new Date();
      const past = new Date(now.getTime() - 86_400_000);

      // --- Image retention ---
      await fs.mkdir(campaignMediaPath(`${folder}/x.png`)!.replace(/x\.png$/, ""), { recursive: true });
      const makeAsset = async (name: string, extra: Record<string, unknown> = {}) => {
        await fs.writeFile(campaignMediaPath(`${folder}/${name}.png`)!, PNG);
        return prisma.campaignPageAsset.create({
          data: { ownerKey: owner.key, creatorUserId: user.id, source: "upload", privatePath: `${folder}/${name}.png`, mime: "image/png", deleteAfter: past, ...extra },
        });
      };
      const unused = await makeAsset("unused");
      const onDraft = await makeAsset("draft");
      const published = await makeAsset("published", { publicPath: "/uploads/campaign/x.png" });
      const failedAi = await prisma.campaignPageAsset.create({
        data: { ownerKey: owner.key, creatorUserId: user.id, source: "ai", status: "failed", createdAt: new Date(now.getTime() - 2 * 86_400_000) },
      });
      const fresh = await makeAsset("fresh", { deleteAfter: new Date(now.getTime() + 86_400_000) });
      const draftPage = await createCampaignPageDraft(owner, { actorUserId: user.id, code: `hard-d-${stamp}` });
      assert.ok(draftPage.ok);
      await prisma.campaignPage.update({ where: { id: draftPage.ok ? draftPage.value.id : "" }, data: { draft: { name: "D", assetId: onDraft.id } } });

      const shrunk: number[] = [];
      const result = await sweepCampaignAssets(now, { shrink: async (bytes) => (shrunk.push(bytes.length), { bytes: Buffer.from("small"), ext: "webp" }) });
      assert.ok(result.deleted >= 2);
      const after = async (id: string) => prisma.campaignPageAsset.findUniqueOrThrow({ where: { id } });
      const gone = await after(unused.id);
      assert.ok(gone.deletedAt);
      assert.equal(gone.privatePath, "");
      assert.equal(gone.auditPath, `audit/${owner.key.replace(/[^a-z0-9]+/gi, "_")}/${unused.id}.webp`);
      assert.equal(await fs.readFile(campaignMediaPath(gone.auditPath)!, "utf8"), "small", "a compressed copy is kept for the audit log");
      await assert.rejects(fs.access(campaignMediaPath(`${folder}/unused.png`)!), "the original is deleted");
      assert.ok(shrunk.includes(PNG.length));
      assert.ok((await after(failedAi.id)).deletedAt, "failed AI images go after a day");
      const kept = await after(onDraft.id);
      assert.equal(kept.deletedAt, null, "an image on a page's draft stays");
      assert.ok(kept.deleteAfter && kept.deleteAfter > now, "and is checked again after another keep period");
      assert.equal((await after(published.id)).deletedAt, null);
      assert.equal((await after(published.id)).deleteAfter, null);
      assert.equal((await after(fresh.id)).deletedAt, null);
      assert.ok((await prisma.auditLog.count({ where: { action: "campaign_page.image_deleted", objectId: unused.id } })) === 1);

      // --- Refunds ---
      const available = await prisma.campaignPageCredit.create({ data: { ownerKey: owner.key, creatorUserId: user.id, checkoutSessionId: `cs_a_${stamp}`, amountCents: 500 } });
      const held = await prisma.campaignPageCredit.create({ data: { ownerKey: owner.key, creatorUserId: user.id, checkoutSessionId: `cs_h_${stamp}`, amountCents: 500, status: "held" } });
      assert.equal((await markCreditRefunded({ creditId: held.id, actor: "admin@test" })).ok, false, "a credit on a page can't be refunded");
      assert.ok((await markCreditRefunded({ creditId: available.id, actor: "admin@test" })).ok);
      assert.ok((await markCreditRefunded({ creditId: available.id, actor: "admin@test" })).ok, "marking twice is harmless");
      assert.equal((await slotUsage(prisma, owner.key, now)).availableCredits, 0, "a refunded credit can't be used");
      await prisma.campaignPageCredit.delete({ where: { id: held.id } });

      // --- Downgrade, cancel, expiry ---
      const livePage = async (name: string, endsAt: Date) => {
        const made = await createCampaignPageDraft(owner, { actorUserId: user.id, code: `hard-${name}-${stamp}` });
        assert.ok(made.ok);
        const id = made.ok ? made.value.id : "";
        const revision = await prisma.campaignPageRevision.create({ data: { pageId: id, number: 1, createdByUserId: user.id, content: { name, headline: name, summary: "s", ctaLabel: "Go", ctaUrl: "https://x.example" }, approvedAt: now } });
        await prisma.campaignPage.update({ where: { id }, data: { status: "live", startsAt: past, endsAt, liveRevisionId: revision.id } });
        return id;
      };
      const a = await livePage("a", new Date(now.getTime() + 5 * 86_400_000));
      const b = await livePage("b", new Date(now.getTime() + 5 * 86_400_000));
      const third = await createCampaignPageDraft(owner, { actorUserId: user.id, code: `hard-c-${stamp}` });
      assert.ok(third.ok);
      const thirdId = third.ok ? third.value.id : "";

      // Downgrade to 1: both pages keep running, nothing new goes in.
      await setPlan({ enabled: true, max: 1 });
      const down = await submitCampaignPage({ owner, pageId: thirdId, actorUserId: user.id });
      assert.ok(!down.ok && down.refusal.reason === "over_limit_after_downgrade");
      assert.equal((await loadPublicCampaign(`hard-a-${stamp}`, now)).kind, "live");
      assert.equal((await loadPublicCampaign(`hard-b-${stamp}`, now)).kind, "live");

      // Plan cancelled (feature off on the plan): running pages run to their end date, nothing new.
      await setPlan({ enabled: false, max: 0 });
      const cancelled = await submitCampaignPage({ owner, pageId: thirdId, actorUserId: user.id });
      assert.ok(!cancelled.ok && cancelled.refusal.reason === "no_feature");
      assert.equal((await loadPublicCampaign(`hard-a-${stamp}`, now)).kind, "live");

      // Expiry: past the end date the page shows as ended and the sweep frees its slot.
      await prisma.campaignPage.update({ where: { id: a }, data: { endsAt: new Date(now.getTime() - 1000) } });
      assert.equal((await loadPublicCampaign(`hard-a-${stamp}`, now)).kind, "ended");
      await sweepCampaignPages(now);
      assert.equal((await prisma.campaignPage.findUniqueOrThrow({ where: { id: a } })).status, "ended");
      await setPlan({ enabled: true, max: 1 });
      assert.equal((await slotUsage(prisma, owner.key, now)).usedPlanSlots, 1);
      assert.ok(b);

      // Master switch off: every public page is unavailable; no data is deleted.
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: false }, "test");
      assert.equal((await loadPublicCampaign(`hard-b-${stamp}`, now)).kind, "unavailable");
      assert.equal(await prisma.campaignPage.count({ where: { creatorUserId: user.id } }), 4);
    } finally {
      await fs.rm(path.dirname(campaignMediaPath(`${folder}/x.png`)!), { recursive: true, force: true });
      const audits = await prisma.campaignPageAsset.findMany({ where: { creatorUserId: user.id, auditPath: { not: "" } }, select: { auditPath: true } });
      for (const row of audits) await fs.rm(campaignMediaPath(row.auditPath)!, { force: true });
      await prisma.campaignPage.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.campaignPageAsset.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.campaignPageCredit.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
      await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: false, max: 0, aiCopy: 0, aiImages: 0, extraPriceCents: 0 } });
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: before?.enabled ?? false }, "test");
    }
  });
});
