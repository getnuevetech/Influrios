import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";

import { prisma } from "./db";
import { withCampaignTestLock } from "./campaign-pages/test-lock";
import { ensureLaunchEntitlements, invalidateEntitlementCache } from "./entitlements-db";
import { saveCampaignPageSettings, saveCampaignPlanRow } from "./campaign-pages/settings";
import { resolveCampaignOwner } from "./campaign-pages/store";
import { getOwnedCampaignPage, isApprovedPage, listCampaignPages, saveCampaignDraft, sameCampaignContent } from "./campaign-pages/pages";
import { decideReview, submitForReview } from "./campaign-pages/publish";
import { loadPublicCampaign } from "./campaign-pages/public";
import { recordCampaignEvent } from "./campaign-pages/tracking";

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

test("only scheduled, live or paused pages with an approved revision count as approved", () => {
  assert.equal(isApprovedPage({ liveRevisionId: "r1", status: "live" }), true);
  assert.equal(isApprovedPage({ liveRevisionId: "r1", status: "scheduled" }), true);
  assert.equal(isApprovedPage({ liveRevisionId: "r1", status: "paused" }), true);
  assert.equal(isApprovedPage({ liveRevisionId: null, status: "draft" }), false);
  assert.equal(isApprovedPage({ liveRevisionId: null, status: "in_review" }), false);
  assert.equal(isApprovedPage({ liveRevisionId: "r1", status: "ended" }), false);
  assert.equal(sameCampaignContent({ name: "A", headline: "B" }, { headline: "B", name: "A" }), true);
  assert.equal(sameCampaignContent({ name: "A" }, { name: "B" }), false);
});

test("any change to an approved page waits for a new approval; the approved version stays up", async (t) => {
  if (!(await dbReady(t))) return;
  await withCampaignTestLock(async () => {
    await ensureLaunchEntitlements();
    const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
    await saveCampaignPageSettings({ ...(before ?? {}), enabled: true, approvalMode: "manual", blockedHosts: [] }, "test");
    await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: true, max: 1, aiCopy: 0, aiImages: 0 } });
    invalidateEntitlementCache();
    const stamp = Date.now().toString(36);
    const user = await prisma.user.create({ data: { email: `rerev-${stamp}@example.com`, role: "CREATOR", planTier: "PLUS" } });
    try {
      await prisma.creator.create({ data: { userId: user.id, slug: `rerev-${stamp}`, displayName: "Rereview Tester", planTier: "PLUS" } });
      const owner = (await resolveCampaignOwner({ userId: user.id, audience: "creator" }))!;
      const rel = `test_${stamp}/x.png`;
      await fs.mkdir(path.join(process.cwd(), "data", "campaign-media", `test_${stamp}`), { recursive: true });
      await fs.writeFile(path.join(process.cwd(), "data", "campaign-media", rel), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const asset = await prisma.campaignPageAsset.create({ data: { ownerKey: owner.key, creatorUserId: user.id, source: "upload", privatePath: rel, mime: "image/png" } });
      const now = new Date();
      const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
      const code = `rerev-${stamp}`;
      const content = { name: "Open day", headline: "Open day", summary: "Come by.", ctaUrl: "https://shop.example.com", assetId: asset.id, altText: "Studio", startDate: day(-1), endDate: day(5) };
      const saved = await saveCampaignDraft({ owner, actorUserId: user.id, code, timeZone: "UTC", content });
      assert.ok(saved.ok && !saved.needsReview, "a draft that was never approved saves as a plain draft");
      const pageId = saved.ok ? saved.pageId : "";
      assert.deepEqual(await submitForReview({ owner, pageId, actorUserId: user.id }), { ok: true, kind: "page" });
      const first = await prisma.campaignPageReview.findFirstOrThrow({ where: { pageId, outcome: "manual" } });
      await decideReview({ reviewId: first.id, outcome: "approved", reviewer: "admin@test" });
      const approved = await prisma.campaignPage.findUniqueOrThrow({ where: { id: pageId } });
      assert.equal(approved.status, "live");
      const liveEnd = approved.endsAt!.getTime();

      // Nothing changed yet: there is nothing to send.
      const nothing = await submitForReview({ owner, pageId, actorUserId: user.id });
      assert.equal(nothing.ok, false);

      // Editing the approved page: saved aside, flagged for review, nothing public changes.
      const edit = await saveCampaignDraft({
        owner,
        actorUserId: user.id,
        pageId,
        timeZone: "Pacific/Auckland",
        content: { ...content, name: "Changed name", headline: "Changed headline", ctaUrl: "https://other.example.com", endDate: day(3) },
      });
      assert.ok(edit.ok && edit.needsReview, "saving an approved page says the change needs review");
      const afterEdit = await prisma.campaignPage.findUniqueOrThrow({ where: { id: pageId } });
      assert.equal(afterEdit.title, "Open day", "title stays as approved");
      assert.equal(afterEdit.timeZone, "UTC", "time zone stays as approved");
      assert.equal(afterEdit.draftTimeZone, "Pacific/Auckland");
      assert.equal(afterEdit.endsAt!.getTime(), liveEnd, "dates stay as approved");
      assert.equal(afterEdit.liveRevisionId, approved.liveRevisionId);
      const pub = await loadPublicCampaign(code);
      assert.ok(pub.kind === "live" && pub.content.headline === "Open day");
      const click = await recordCampaignEvent({ code, kind: "cta_click", requestHost: "influrios.com", ip: "203.0.113.9", userAgent: "Mozilla/5.0 test" });
      assert.equal(click.ctaUrl, "https://shop.example.com", "the button keeps the approved link");

      // The owner sees that the changes aren't live; the list shows the approved version.
      assert.equal((await getOwnedCampaignPage(owner, pageId))?.changes, "unsent");
      assert.equal((await getOwnedCampaignPage(owner, pageId))?.editTimeZone, "Pacific/Auckland");
      const row = (await listCampaignPages(owner)).find((r) => r.id === pageId)!;
      assert.equal(row.name, "Open day");
      assert.equal(row.changes, "unsent");

      // Sending them opens a review; the page stays live with the approved content meanwhile.
      assert.deepEqual(await submitForReview({ owner, pageId, actorUserId: user.id }), { ok: true, kind: "changes" });
      assert.equal((await getOwnedCampaignPage(owner, pageId))?.changes, "in_review");
      const still = await loadPublicCampaign(code);
      assert.ok(still.kind === "live" && still.content.headline === "Open day");

      // Approval publishes everything the revision carried: content, title, time zone and dates.
      const change = await prisma.campaignPageReview.findFirstOrThrow({ where: { pageId, outcome: "manual" } });
      await decideReview({ reviewId: change.id, outcome: "approved", reviewer: "admin@test" });
      const done = await prisma.campaignPage.findUniqueOrThrow({ where: { id: pageId } });
      assert.equal(done.title, "Changed name");
      assert.equal(done.timeZone, "Pacific/Auckland");
      assert.equal(done.draftTimeZone, null);
      assert.notEqual(done.endsAt!.getTime(), liveEnd);
      const fresh = await loadPublicCampaign(code);
      assert.ok(fresh.kind === "live" && fresh.content.headline === "Changed headline");
      assert.equal((await getOwnedCampaignPage(owner, pageId))?.changes, "none");

      // A rejected change leaves the approved version up and the owner's edits marked as not live.
      await saveCampaignDraft({ owner, actorUserId: user.id, pageId, content: { ...content, name: "Changed name", headline: "Third try", endDate: day(3) } });
      assert.equal((await submitForReview({ owner, pageId, actorUserId: user.id })).ok, true);
      const third = await prisma.campaignPageReview.findFirstOrThrow({ where: { pageId, outcome: "manual" } });
      await decideReview({ reviewId: third.id, outcome: "rejected", reviewer: "admin@test", reasons: ["No"] });
      const kept = await loadPublicCampaign(code);
      assert.ok(kept.kind === "live" && kept.content.headline === "Changed headline");
      assert.equal((await getOwnedCampaignPage(owner, pageId))?.changes, "unsent");
    } finally {
      await fs.rm(path.join(process.cwd(), "data", "campaign-media", `test_${stamp}`), { recursive: true, force: true });
      const published = await prisma.campaignPageAsset.findMany({ where: { creatorUserId: user.id, publicPath: { not: "" } }, select: { publicPath: true } });
      for (const row of published) if (row.publicPath) await fs.rm(path.join(process.cwd(), "public", row.publicPath), { force: true });
      await prisma.campaignPage.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.campaignPageAsset.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.creator.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
      await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: false, max: 0, aiCopy: 0, aiImages: 0 } });
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: before?.enabled ?? false }, "test");
    }
  });
});
