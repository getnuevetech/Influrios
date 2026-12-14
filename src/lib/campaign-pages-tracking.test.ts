import assert from "node:assert/strict";
import test from "node:test";

import { prisma } from "./db";
import { withCampaignTestLock } from "./campaign-pages/test-lock";
import {
  archivePlacement,
  campaignAnalytics,
  campaignShortUrl,
  channelFor,
  cleanPlacementCode,
  cleanPlacementName,
  createPlacement,
  newPlacementCode,
  recordCampaignEvent,
  visitorHashFor,
} from "./campaign-pages/tracking";
import { parseShortPath } from "./short-link-phase4";
import { resolveCampaignOwner } from "./campaign-pages/store";
import { saveCampaignPageSettings } from "./campaign-pages/settings";

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

test("placement links parse on the short domain and keep their code", () => {
  assert.deepEqual(parseShortPath("/p/summer-sale/ab12cd"), { kind: "page", code: "summer-sale", placement: "ab12cd" });
  assert.deepEqual(parseShortPath("/p/summer-sale"), { kind: "page", code: "summer-sale" });
  assert.equal(parseShortPath("/p/summer-sale/AB").kind, "unknown");
  assert.equal(campaignShortUrl("summer-sale", "ab12cd"), "https://inflr.me/p/summer-sale/ab12cd");
  assert.equal(cleanPlacementCode(" AB12CD "), "ab12cd");
  assert.equal(cleanPlacementCode("x"), null);
  assert.equal(cleanPlacementName("  Instagram   bio <b>\n"), "Instagram bio b");
  let i = 0;
  assert.equal(newPlacementCode(() => i++ % 3), "abcabc");
});

test("channel: link, then utm_source, then referrer; own sites are direct", () => {
  assert.equal(channelFor({ placementSource: "tiktok", utmSource: "email", referrer: "https://l.instagram.com/x" }), "tiktok");
  assert.equal(channelFor({ utmSource: "Newsletter", referrer: "https://l.instagram.com/x" }), "newsletter");
  assert.equal(channelFor({ referrer: "https://l.instagram.com/x" }), "instagram");
  assert.equal(channelFor({ referrer: "https://t.co/abc" }), "x");
  assert.equal(channelFor({ referrer: "https://blog.example.org/post" }), "blog.example.org");
  assert.equal(channelFor({ referrer: "https://influrios.com/p/x", requestHost: "influrios.com" }), "");
  assert.equal(channelFor({ referrer: "https://inflr.me/p/x" }), "");
  assert.equal(channelFor({ referrer: "" }), "");
});

test("the visitor hash changes by day and page", () => {
  const a = visitorHashFor({ pageId: "p1", ip: "1.2.3.4", userAgent: BROWSER, day: "2026-12-14" });
  assert.equal(a, visitorHashFor({ pageId: "p1", ip: "1.2.3.4", userAgent: BROWSER, day: "2026-12-14" }));
  assert.notEqual(a, visitorHashFor({ pageId: "p1", ip: "1.2.3.4", userAgent: BROWSER, day: "2026-12-15" }));
  assert.notEqual(a, visitorHashFor({ pageId: "p2", ip: "1.2.3.4", userAgent: BROWSER, day: "2026-12-14" }));
  assert.ok(!a.includes("1.2.3.4"));
});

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

test("visits and clicks: live only, no bots, once a day, by source and link", async (t) => {
  if (!(await dbReady(t))) return;
  await withCampaignTestLock(async () => {
    const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
    await saveCampaignPageSettings({ ...(before ?? {}), enabled: true }, "test");
    const stamp = Date.now().toString(36);
    const user = await prisma.user.create({ data: { email: `trk-${stamp}@example.com`, role: "CREATOR", planTier: "PLUS" } });
    const other = await prisma.user.create({ data: { email: `trk2-${stamp}@example.com`, role: "CREATOR", planTier: "PLUS" } });
    try {
      const owner = (await resolveCampaignOwner({ userId: user.id, audience: "creator" }))!;
      const stranger = (await resolveCampaignOwner({ userId: other.id, audience: "creator" }))!;
      const now = new Date();
      const code = `trk-${stamp}`;
      const page = await prisma.campaignPage.create({
        data: { ownerKey: owner.key, ownerType: "creator", creatorUserId: user.id, createdByUserId: user.id, code, status: "live", startsAt: new Date(now.getTime() - 86_400_000), endsAt: new Date(now.getTime() + 5 * 86_400_000), timeZone: "UTC" },
      });
      const revision = await prisma.campaignPageRevision.create({
        data: { pageId: page.id, number: 1, createdByUserId: user.id, content: { name: "Trk", ctaUrl: "https://shop.example.com/buy" }, approvedAt: now },
      });
      await prisma.campaignPage.update({ where: { id: page.id }, data: { liveRevisionId: revision.id } });

      const link = await createPlacement({ owner, actorUserId: user.id, pageId: page.id, name: "Instagram bio", source: "instagram" });
      assert.ok(link.ok);
      const placementCode = link.ok ? link.placement.code : "";
      assert.equal((await createPlacement({ owner: stranger, actorUserId: other.id, pageId: page.id, name: "x", source: "x" })).ok, false, "only the owner adds links");
      assert.equal((await createPlacement({ owner, actorUserId: user.id, pageId: page.id, name: " ", source: "x" })).ok, false);

      const base = { code, ip: "203.0.113.7", userAgent: BROWSER, now };
      // Crawler and link preview: not counted.
      assert.equal((await recordCampaignEvent({ ...base, kind: "visit", userAgent: "facebookexternalhit/1.1" })).counted, false);
      assert.equal((await recordCampaignEvent({ ...base, kind: "visit", userAgent: null })).counted, false);
      // A visit through the Instagram link, twice the same day: counted once.
      assert.equal((await recordCampaignEvent({ ...base, kind: "visit", placement: placementCode })).counted, true);
      assert.equal((await recordCampaignEvent({ ...base, kind: "visit", placement: placementCode })).counted, false);
      // Their click comes from our page, so it takes the visit's channel and link.
      const click = await recordCampaignEvent({ ...base, kind: "cta_click", referrer: `https://influrios.com/p/${code}` });
      assert.deepEqual(click, { counted: true, ctaUrl: "https://shop.example.com/buy", pageCode: code });
      // Another visitor from a newsletter, and one with no referrer, at once.
      await Promise.all([
        recordCampaignEvent({ ...base, ip: "198.51.100.1", kind: "visit", utmSource: "newsletter" }),
        recordCampaignEvent({ ...base, ip: "198.51.100.1", kind: "visit", utmSource: "newsletter" }),
        recordCampaignEvent({ ...base, ip: "198.51.100.2", kind: "visit" }),
      ]);
      // A link code from another page doesn't attach.
      await recordCampaignEvent({ ...base, ip: "198.51.100.3", kind: "visit", placement: "zzzzzz" });

      const stats = await campaignAnalytics(page.id, 30, now);
      assert.equal(stats.range.visits, 4);
      assert.equal(stats.range.clicks, 1);
      assert.equal(stats.range.rate, 25);
      assert.deepEqual(stats.bySource.find((row) => row.key === "instagram"), { key: "instagram", label: "Instagram", visits: 1, clicks: 1 });
      assert.equal(stats.bySource.find((row) => row.key === "newsletter")?.visits, 1);
      assert.equal(stats.bySource.find((row) => row.key === "")?.visits, 2);
      assert.equal(stats.byPlacement.find((row) => row.label === "Instagram bio")?.visits, 1);
      assert.equal(stats.byPlacement.find((row) => row.label === "Main page link")?.visits, 3);
      assert.equal(stats.series.length, 30);
      assert.equal(stats.series[29].visits, 4);

      // Removing a link keeps its numbers.
      assert.equal((await archivePlacement({ owner: stranger, actorUserId: other.id, placementId: link.ok ? link.placement.id : "" })).ok, false);
      assert.ok((await archivePlacement({ owner, actorUserId: user.id, placementId: link.ok ? link.placement.id : "" })).ok);
      assert.equal((await campaignAnalytics(page.id, 30, now)).byPlacement.find((row) => row.label === "Instagram bio (removed)")?.visits, 1);

      // Paused or taken down: nothing counted, and a click goes back to the page.
      await prisma.campaignPage.update({ where: { id: page.id }, data: { status: "paused" } });
      const paused = await recordCampaignEvent({ ...base, ip: "192.0.2.9", kind: "cta_click" });
      assert.deepEqual(paused, { counted: false, ctaUrl: null, pageCode: code });
      assert.equal((await recordCampaignEvent({ ...base, ip: "192.0.2.9", kind: "visit" })).counted, false);
      assert.equal((await recordCampaignEvent({ ...base, code: "no-such-page-xyz", kind: "visit" })).counted, false);
      // Master switch off: nothing counted, and a click goes back to the (unavailable) page.
      await prisma.campaignPage.update({ where: { id: page.id }, data: { status: "live" } });
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: false }, "test");
      assert.deepEqual(await recordCampaignEvent({ ...base, ip: "192.0.2.10", kind: "cta_click" }), { counted: false, ctaUrl: null, pageCode: code });
    } finally {
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: before?.enabled ?? false }, "test");
      await prisma.campaignPage.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } });
    }
  });
});
