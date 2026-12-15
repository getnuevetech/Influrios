import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";

import { prisma } from "./db";
import { withCampaignTestLock } from "./campaign-pages/test-lock";
import { isModerationModel, moderateCampaignPage, parseCampaignReview, reviewCampaignPage, setAiCallLoggerForTests, setAiFailureRecorderForTests } from "./ai-runtime";
import { checkDestination, combineReview, isPrivateAddress, runCampaignReview } from "./campaign-pages/review";
import { ensureLaunchEntitlements, invalidateEntitlementCache } from "./entitlements-db";
import { saveCampaignPageSettings, saveCampaignPlanRow } from "./campaign-pages/settings";
import { resolveCampaignOwner } from "./campaign-pages/store";
import { saveCampaignDraft } from "./campaign-pages/pages";
import { submitForReview } from "./campaign-pages/publish";
import { loadPublicCampaign } from "./campaign-pages/public";
import { readFindings } from "./campaign-pages/admin";
import { requeueStaleJobs } from "./jobs";

setAiCallLoggerForTests(async () => undefined);
setAiFailureRecorderForTests(async () => undefined);

const OPENAI = { endpoint: "https://api.openai.com/v1/chat/completions", secret: "sk-test", model: "gpt-test" };
const publicLookup = async () => [{ address: "93.184.216.34" }];

function chatAnswer(json: unknown) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(json) } }] }), { status: 200 });
}

test("reviewer answers are read strictly", () => {
  assert.deepEqual(parseCampaignReview({ verdict: "approve", reasons: [], categories: [] }), { verdict: "approve", reasons: [], categories: [] });
  assert.equal(parseCampaignReview({ verdict: "maybe" }), null);
  assert.equal(parseCampaignReview({ verdict: "reject", reasons: [] }), null, "a rejection needs reasons");
  assert.equal(parseCampaignReview({ verdict: "approve", categories: ["gambling"] })?.verdict, "unsure", "gambling always needs a person");
  assert.deepEqual(parseCampaignReview({ verdict: "reject", reasons: ["Remove the guarantee"], categories: ["price_or_guarantee", "bogus"] })?.categories, ["price_or_guarantee"]);
});

test("private addresses are never checked", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "0.0.0.0"]) {
    assert.equal(isPrivateAddress(a), true, a);
  }
  for (const a of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) assert.equal(isPrivateAddress(a), false, a);
});

test("the button link check", async () => {
  const ok = async () => new Response("", { status: 200 });
  const notFound = async () => new Response("", { status: 404 });
  assert.equal((await checkDestination("https://shop.example.com", [], ok, publicLookup)).status, "ok");
  assert.equal((await checkDestination("https://shop.example.com", [], notFound, publicLookup)).status, "unreachable");
  assert.equal((await checkDestination("https://shop.example.com", [], ok, async () => [{ address: "10.0.0.5" }])).status, "blocked");
  assert.equal((await checkDestination("https://x.bad.example", ["bad.example"], ok, publicLookup)).status, "blocked");
  assert.equal((await checkDestination("http://shop.example.com", [], ok, publicLookup)).status, "blocked");
  const redirect = async () => new Response("", { status: 302, headers: { location: "https://elsewhere.example" } });
  assert.equal((await checkDestination("https://shop.example.com", [], redirect, publicLookup)).status, "ok");
});

test("checks combine into one decision", () => {
  const clear = { status: "clear" as const, categories: [] };
  const okLink = { status: "ok" as const, message: "" };
  assert.equal(combineReview({ moderation: clear, link: okLink, ai: { verdict: "approve", reasons: [] } }).outcome, "approved");
  assert.equal(combineReview({ moderation: { status: "flagged", categories: ["violence"] }, link: okLink, ai: null }).outcome, "rejected");
  assert.equal(combineReview({ moderation: clear, link: { status: "blocked", message: "x" }, ai: null }).outcome, "rejected");
  assert.deepEqual(combineReview({ moderation: clear, link: okLink, ai: { verdict: "reject", reasons: ["Fix it"] } }), { outcome: "rejected", reasons: ["Fix it"] });
  assert.equal(combineReview({ moderation: clear, link: okLink, ai: { verdict: "unsure", reasons: [] } }).outcome, "manual");
  assert.equal(combineReview({ moderation: clear, link: okLink, ai: null }).outcome, "manual", "no AI means a person decides");
  assert.equal(combineReview({ moderation: { status: "unavailable", categories: [] }, link: { status: "unreachable", message: "down" }, ai: { verdict: "approve", reasons: [] } }).outcome, "manual");
});

test("moderation and review calls send the image", async () => {
  const seen: { url: string; body: string }[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    seen.push({ url: String(url), body: String(init?.body ?? "") });
    if (String(url).endsWith("/moderations")) return new Response(JSON.stringify({ results: [{ flagged: true, categories: { violence: true, sexual: false } }] }));
    return chatAnswer({ verdict: "approve", reasons: [], categories: [] });
  }) as typeof fetch;
  const image = { mime: "image/png", base64: "iVBORw0KGgo=" };
  const mod = await moderateCampaignPage({ text: "Hello", image }, { fetchImpl, routes: { primary: OPENAI } });
  assert.deepEqual(mod, { status: "flagged", categories: ["violence"] });
  assert.equal(seen[0].url, "https://api.openai.com/v1/moderations");
  assert.match(seen[0].body, /data:image\/png;base64,iVBORw0KGgo=/);
  const review = await reviewCampaignPage({ ownerName: "A", ownerType: "influencer", text: "Hi", ctaUrl: "https://x.example", image }, { fetchImpl, routes: { primary: OPENAI } });
  assert.equal(review.result?.verdict, "approve");
  assert.match(seen[1].body, /"image_url"/);
  const none = await moderateCampaignPage({ text: "Hello" }, { fetchImpl, routes: { primary: { ...OPENAI, endpoint: "https://api.anthropic.com/v1/messages" } } });
  assert.equal(none.status, "unavailable", "moderation needs an OpenAI provider");
  assert.match(none.reason ?? "", /OpenAI/);
});

test("a blank moderation model never sends the provider's chat model to /v1/moderations", async () => {
  const bodies: string[] = [];
  const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
    bodies.push(String(init?.body ?? ""));
    return new Response(JSON.stringify({ results: [{ flagged: false, categories: {} }] }));
  }) as typeof fetch;
  const mod = await moderateCampaignPage({ text: "Hello" }, { fetchImpl, routes: { primary: { ...OPENAI, model: "gpt-4o-mini" } } });
  assert.equal(mod.status, "clear");
  assert.match(bodies[0], /"model":"omni-moderation-latest"/);
  assert.equal(isModerationModel("text-moderation-latest"), true);
  assert.equal(isModerationModel("gpt-4o"), false);
});

test("a review AI that fails says why", async () => {
  const fetchImpl = (async () => new Response(JSON.stringify({ error: { message: "model not found" } }), { status: 404 })) as typeof fetch;
  const review = await reviewCampaignPage({ ownerName: "A", ownerType: "influencer", text: "Hi", ctaUrl: "https://x.example" }, { fetchImpl, routes: { primary: OPENAI } });
  assert.equal(review.result, null);
  assert.match("reason" in review ? review.reason : "", /review AI failed/);
  const none = await reviewCampaignPage({ ownerName: "A", ownerType: "influencer", text: "Hi", ctaUrl: "https://x.example" }, { routes: { primary: null } });
  assert.match("reason" in none ? none.reason : "", /No AI is set up/);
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

test("AI approval publishes, AI rejection sends reasons back, unsure waits for a person", async (t) => {
  if (!(await dbReady(t))) return;
  await withCampaignTestLock(async () => {
    await ensureLaunchEntitlements();
    const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
    await saveCampaignPageSettings({ ...(before ?? {}), enabled: true, approvalMode: "ai" }, "test");
    await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: true, max: 3, aiCopy: 0, aiImages: 0 } });
    invalidateEntitlementCache();
    const stamp = Date.now().toString(36);
    const user = await prisma.user.create({ data: { email: `rev-${stamp}@example.com`, role: "CREATOR", planTier: "PLUS" } });
    const dir = path.join(process.cwd(), "data", "campaign-media", `rev_${stamp}`);
    try {
      const owner = (await resolveCampaignOwner({ userId: user.id, audience: "creator" }))!;
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, "a.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const asset = await prisma.campaignPageAsset.create({ data: { ownerKey: owner.key, creatorUserId: user.id, source: "upload", privatePath: `rev_${stamp}/a.png`, mime: "image/png" } });
      const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
      const make = async (code: string) => {
        const saved = await saveCampaignDraft({
          owner,
          actorUserId: user.id,
          code: `${code}-${stamp}`,
          timeZone: "UTC",
          content: { name: code, headline: code, summary: "Hello", ctaUrl: "https://shop.example.com", assetId: asset.id, altText: "x", startDate: day(-1), endDate: day(3) },
        });
        assert.ok(saved.ok);
        const pageId = saved.ok ? saved.pageId : "";
        assert.ok((await submitForReview({ owner, pageId, actorUserId: user.id })).ok);
        const review = await prisma.campaignPageReview.findFirstOrThrow({ where: { pageId, outcome: "pending" } });
        assert.equal(await prisma.job.count({ where: { kind: "campaign_page_review", payload: { equals: { reviewId: review.id } } } }), 1);
        return { pageId, reviewId: review.id };
      };
      const answer = (verdict: unknown) =>
        ({
          fetchImpl: (async (url: string | URL) =>
            String(url).endsWith("/moderations")
              ? new Response(JSON.stringify({ results: [{ flagged: false, categories: {} }] }))
              : String(url).includes("shop.example.com")
                ? new Response("", { status: 200 })
                : chatAnswer(verdict)) as typeof fetch,
        });
      const run = (reviewId: string, verdict: unknown) => {
        const a = answer(verdict);
        return runCampaignReview(reviewId, { fetchImpl: a.fetchImpl, lookupImpl: publicLookup, aiOptions: { fetchImpl: a.fetchImpl, routes: { primary: OPENAI } } });
      };

      const good = await make("good");
      assert.equal((await run(good.reviewId, { verdict: "approve", reasons: [], categories: [] })).decision, "approved");
      assert.equal((await loadPublicCampaign(`good-${stamp}`)).kind, "live");

      const bad = await make("bad");
      assert.equal((await run(bad.reviewId, { verdict: "reject", reasons: ["Remove the 100% guarantee"], categories: ["price_or_guarantee"] })).decision, "rejected");
      const badPage = await prisma.campaignPage.findUniqueOrThrow({ where: { id: bad.pageId } });
      assert.equal(badPage.status, "draft");
      assert.deepEqual((badPage.lastRejection as { reasons: string[] }).reasons, ["Remove the 100% guarantee"]);

      const unsure = await make("unsure");
      assert.equal((await run(unsure.reviewId, { verdict: "unsure", reasons: ["Check the health claim"], categories: ["health_claim"] })).decision, "manual");
      assert.equal((await prisma.campaignPageReview.findUniqueOrThrow({ where: { id: unsure.reviewId } })).outcome, "manual");
      assert.equal((await prisma.campaignPage.findUniqueOrThrow({ where: { id: unsure.pageId } })).status, "in_review");

      // AI not working: the page goes to a person and the admin sees why.
      const broken = await make("broken");
      const down = (async (url: string | URL) =>
        String(url).includes("shop.example.com") ? new Response("", { status: 200 }) : new Response(JSON.stringify({ error: { message: "invalid model" } }), { status: 400 })) as typeof fetch;
      assert.equal((await runCampaignReview(broken.reviewId, { fetchImpl: down, lookupImpl: publicLookup, aiOptions: { fetchImpl: down, routes: { primary: OPENAI } } })).decision, "manual");
      const brokenRow = await prisma.campaignPageReview.findUniqueOrThrow({ where: { id: broken.reviewId } });
      assert.equal(brokenRow.outcome, "manual");
      const problems = readFindings(brokenRow.findings)?.problems ?? [];
      assert.ok(problems.some((p) => /Moderation failed/.test(p)), problems.join(" | "));
      assert.ok(problems.some((p) => /review AI failed/.test(p)), problems.join(" | "));

      // A review job cut off mid-run is queued again.
      const job = await prisma.job.findFirstOrThrow({ where: { kind: "campaign_page_review", payload: { equals: { reviewId: broken.reviewId } } } });
      await prisma.job.update({ where: { id: job.id }, data: { status: "running" } });
      await prisma.$executeRaw`UPDATE "Job" SET "updatedAt" = now() - interval '1 hour' WHERE id = ${job.id}`;
      assert.ok((await requeueStaleJobs()) >= 1);
      assert.equal((await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).status, "queued");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
      const pages = await prisma.campaignPage.findMany({ where: { creatorUserId: user.id }, select: { id: true } });
      const reviews = await prisma.campaignPageReview.findMany({ where: { pageId: { in: pages.map((p) => p.id) } }, select: { id: true } });
      for (const r of reviews) await prisma.job.deleteMany({ where: { kind: "campaign_page_review", payload: { equals: { reviewId: r.id } } } });
      const published = await prisma.campaignPageAsset.findMany({ where: { creatorUserId: user.id, publicPath: { not: "" } } });
      for (const a of published) await fs.unlink(path.join(process.cwd(), "public", a.publicPath)).catch(() => undefined);
      await prisma.campaignPage.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.campaignPageAsset.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
      await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: false, max: 0, aiCopy: 0, aiImages: 0 } });
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: before?.enabled ?? false }, "test");
    }
  });
});
