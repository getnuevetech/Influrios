import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";

import { prisma } from "./db";
import { withCampaignTestLock } from "./campaign-pages/test-lock";
import { ensureLaunchEntitlements, invalidateEntitlementCache } from "./entitlements-db";
import { saveCampaignPageSettings, saveCampaignPlanRow } from "./campaign-pages/settings";
import { resolveCampaignOwner } from "./campaign-pages/store";
import { saveCampaignDraft } from "./campaign-pages/pages";
import { decideReview, pauseCampaignPage, resumeCampaignPage, setTakedown, submitForReview, sweepCampaignPages } from "./campaign-pages/publish";
import { loadPublicCampaign } from "./campaign-pages/public";
import { readPublicUpload } from "./public-uploads";
import { deleteOwnerAiImage } from "./campaign-pages/retention";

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

test("submit, review, public page, pause, resume, takedown and the sweep", async (t) => {
  if (!(await dbReady(t))) return;
  await withCampaignTestLock(async () => {
    await ensureLaunchEntitlements();
    const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
    await saveCampaignPageSettings({ ...(before ?? {}), enabled: true, approvalMode: "manual", blockedHosts: ["bad.example"] }, "test");
    await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: true, max: 1, aiCopy: 0, aiImages: 0 } });
    invalidateEntitlementCache();
    const stamp = Date.now().toString(36);
    const user = await prisma.user.create({ data: { email: `pub-${stamp}@example.com`, role: "CREATOR", planTier: "PLUS" } });
    try {
      await prisma.creator.create({ data: { userId: user.id, slug: `pub-${stamp}`, displayName: "Pub Tester", planTier: "PLUS" } });
      const owner = (await resolveCampaignOwner({ userId: user.id, audience: "creator" }))!;
      const rel = `test_${stamp}/x.png`;
      await fs.mkdir(path.join(process.cwd(), "data", "campaign-media", `test_${stamp}`), { recursive: true });
      await fs.writeFile(path.join(process.cwd(), "data", "campaign-media", rel), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const asset = await prisma.campaignPageAsset.create({ data: { ownerKey: owner.key, creatorUserId: user.id, source: "upload", privatePath: rel, mime: "image/png" } });
      const now = new Date();
      const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
      const content = {
        name: "Spring sale",
        headline: "Spring sale",
        summary: "Everything 20% off.",
        ctaUrl: "https://bad.example/shop",
        assetId: asset.id,
        altText: "Shop window",
        startDate: day(-1),
        endDate: day(5),
      };
      const saved = await saveCampaignDraft({ owner, actorUserId: user.id, code: `spring-${stamp}`, timeZone: "UTC", content });
      assert.ok(saved.ok);
      const pageId = saved.ok ? saved.pageId : "";

      // An AI image the owner made for this page but didn't choose, and one being made right now.
      const unusedRel = `test_${stamp}/ai-unused.png`;
      await fs.writeFile(path.join(process.cwd(), "data", "campaign-media", unusedRel), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const unused = await prisma.campaignPageAsset.create({ data: { ownerKey: owner.key, creatorUserId: user.id, pageId, source: "ai", status: "ready", privatePath: unusedRel, mime: "image/png" } });
      const making = await prisma.campaignPageAsset.create({ data: { ownerKey: owner.key, creatorUserId: user.id, pageId, source: "ai", status: "pending" } });

      // The owner's X: never the chosen image, an upload or one still being made; an unused AI image goes.
      const xRel = `test_${stamp}/ai-x.png`;
      await fs.writeFile(path.join(process.cwd(), "data", "campaign-media", xRel), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const xImage = await prisma.campaignPageAsset.create({ data: { ownerKey: owner.key, creatorUserId: user.id, pageId, source: "ai", status: "ready", privatePath: xRel, mime: "image/png" } });
      assert.equal((await deleteOwnerAiImage({ ownerKey: owner.key, assetId: xImage.id, chosenAssetId: xImage.id })).ok, false, "chosen image kept");
      assert.equal((await deleteOwnerAiImage({ ownerKey: owner.key, assetId: asset.id })).ok, false, "uploads not deleted here");
      assert.equal((await deleteOwnerAiImage({ ownerKey: owner.key, assetId: making.id })).ok, false, "image being made kept");
      assert.equal((await deleteOwnerAiImage({ ownerKey: "someone-else", assetId: xImage.id })).ok, false, "other owners refused");
      await saveCampaignDraft({ owner, actorUserId: user.id, pageId, content: { ...content, assetId: xImage.id } });
      assert.equal((await deleteOwnerAiImage({ ownerKey: owner.key, assetId: xImage.id })).ok, false, "image in a saved draft kept");
      await saveCampaignDraft({ owner, actorUserId: user.id, pageId, content });
      assert.deepEqual(await deleteOwnerAiImage({ ownerKey: owner.key, assetId: xImage.id }), { ok: true });
      const xGone = await prisma.campaignPageAsset.findUniqueOrThrow({ where: { id: xImage.id } });
      assert.ok(xGone.deletedAt && xGone.auditPath, "deleted with an audit copy");

      // A blocked link is refused with the field to fix.
      const blocked = await submitForReview({ owner, pageId, actorUserId: user.id });
      assert.equal(!blocked.ok && blocked.issues?.[0]?.field, "ctaUrl");
      await saveCampaignDraft({ owner, actorUserId: user.id, pageId, content: { ...content, ctaUrl: "https://shop.example.com" } });

      const sent = await submitForReview({ owner, pageId, actorUserId: user.id });
      assert.deepEqual(sent, { ok: true, kind: "page" });
      // Sending it deletes the unchosen AI image (keeping an audit copy) and keeps the chosen and in-progress ones.
      const gone = await prisma.campaignPageAsset.findUniqueOrThrow({ where: { id: unused.id } });
      assert.ok(gone.deletedAt, "unchosen AI image deleted on submit");
      assert.equal(gone.privatePath, "");
      assert.ok(gone.auditPath, "audit copy kept");
      await assert.rejects(fs.access(path.join(process.cwd(), "data", "campaign-media", unusedRel)));
      assert.equal((await prisma.campaignPageAsset.findUniqueOrThrow({ where: { id: asset.id } })).deletedAt, null, "chosen image kept");
      assert.equal((await prisma.campaignPageAsset.findUniqueOrThrow({ where: { id: making.id } })).deletedAt, null, "image still being made kept");
      assert.equal((await loadPublicCampaign(`spring-${stamp}`)).kind, "missing", "nothing public before approval");
      const review = await prisma.campaignPageReview.findFirstOrThrow({ where: { pageId, outcome: "manual" } });

      // Approve: the chosen image is copied to a public, unguessable path.
      assert.ok((await decideReview({ reviewId: review.id, outcome: "approved", reviewer: "admin@test" })).ok);
      const live = await loadPublicCampaign(`spring-${stamp}`);
      assert.equal(live.kind, "live");
      if (live.kind === "live") {
        assert.equal(live.content.ctaUrl, "https://shop.example.com");
        assert.match(live.imageUrl, /^\/uploads\/campaign\/[a-f0-9]{36}\.png$/);
        // A server started before approval doesn't know the new public file; /uploads/[...path] serves it.
        const served = await readPublicUpload(live.imageUrl.split("/").slice(2));
        assert.ok(served && served.mime === "image/png" && served.bytes.length === 8);
        await fs.unlink(path.join(process.cwd(), "public", live.imageUrl)).catch(() => undefined);
      }

      // Edits stay in the draft until approved; the live version stays up.
      await saveCampaignDraft({ owner, actorUserId: user.id, pageId, content: { ...content, ctaUrl: "https://shop.example.com", headline: "New headline" } });
      assert.deepEqual(await submitForReview({ owner, pageId, actorUserId: user.id }), { ok: true, kind: "changes" });
      const change = await prisma.campaignPageReview.findFirstOrThrow({ where: { pageId, outcome: "manual" } });
      await decideReview({ reviewId: change.id, outcome: "rejected", reviewer: "admin@test", reasons: ["Headline makes a claim"] });
      const still = await loadPublicCampaign(`spring-${stamp}`);
      assert.ok(still.kind === "live" && still.content.headline === "Spring sale");
      assert.equal((await prisma.campaignPage.findUnique({ where: { id: pageId } }))?.status, "live");

      // Pause frees the slot; resume needs it back.
      assert.ok((await pauseCampaignPage({ owner, pageId, actorUserId: user.id })).ok);
      assert.equal((await loadPublicCampaign(`spring-${stamp}`)).kind, "paused");
      assert.ok((await resumeCampaignPage({ owner, pageId, actorUserId: user.id })).ok);

      // Takedown hides it and blocks resume.
      await setTakedown({ pageId, admin: "admin@test", takenDown: true });
      assert.equal((await loadPublicCampaign(`spring-${stamp}`)).kind, "unavailable");
      assert.equal((await resumeCampaignPage({ owner, pageId, actorUserId: user.id })).ok, false);
      await setTakedown({ pageId, admin: "admin@test", takenDown: false });
      assert.ok((await resumeCampaignPage({ owner, pageId, actorUserId: user.id })).ok);

      // The sweep ends pages past their end date.
      await prisma.campaignPage.update({ where: { id: pageId }, data: { endsAt: new Date(now.getTime() - 1000) } });
      assert.equal((await loadPublicCampaign(`spring-${stamp}`)).kind, "ended");
      const swept = await sweepCampaignPages(now);
      assert.ok(swept.ended >= 1);
      assert.equal((await prisma.campaignPage.findUnique({ where: { id: pageId } }))?.status, "ended");
    } finally {
      await fs.rm(path.join(process.cwd(), "data", "campaign-media", `test_${stamp}`), { recursive: true, force: true });
      const audits = await prisma.campaignPageAsset.findMany({ where: { creatorUserId: user.id, auditPath: { not: "" } }, select: { auditPath: true } });
      for (const row of audits) await fs.rm(path.join(process.cwd(), "data", "campaign-media", row.auditPath), { force: true });
      await prisma.campaignPage.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.campaignPageAsset.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.creator.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
      await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: false, max: 0, aiCopy: 0, aiImages: 0 } });
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: before?.enabled ?? false }, "test");
    }
  });
});
