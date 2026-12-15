import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import test from "node:test";

import { prisma } from "./db";
import { withCampaignTestLock } from "./campaign-pages/test-lock";
import { draftCampaignCopy, draftStaysOnOwner, generateCampaignImage, imageEndpointFor, imageRequestBody, mentionsPlatform, parseCampaignCopy, providerErrorText, setAiFailureRecorderForTests } from "./ai-runtime";
import { allowanceFrom, briefProblem, campaignAiAllowance, imageIdeaProblem, imagePromptFor, makeCampaignImage, requestCampaignImage, returnAiUse, takeAiUse } from "./campaign-pages/ai";
import { EMPTY_CONTENT } from "./campaign-pages/content";
import { campaignMediaPath } from "./campaign-pages/media";
import { saveCampaignPageSettings, saveCampaignPlanRow } from "./campaign-pages/settings";
import { resolveCampaignOwner } from "./campaign-pages/store";
import { ensureLaunchEntitlements, invalidateEntitlementCache } from "./entitlements-db";

const OPENAI = { endpoint: "https://api.openai.com/v1/chat/completions", secret: "sk-test", model: "gpt-test" };
const SECOND = { endpoint: "https://other.example/v1/chat/completions", secret: "sk-2", model: "img-2" };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);

function chatAnswer(json: unknown) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(json) } }] }), { status: 200 });
}

test("copy answers are read strictly and trimmed", () => {
  assert.deepEqual(parseCampaignCopy({ headline: "  New  menu ", summary: "Taste it.", details: "", ctaLabel: "Book" }), {
    headline: "New menu",
    summary: "Taste it.",
    details: "",
    ctaLabel: "Book",
  });
  assert.equal(parseCampaignCopy({ headline: "Hi", summary: "", ctaLabel: "Go" }), null, "a summary is required");
  assert.equal(parseCampaignCopy({ headline: "x".repeat(200), summary: "s", ctaLabel: "Go" })?.headline.length, 80);
});

test("images use the provider's image endpoint, never Anthropic", () => {
  assert.equal(imageEndpointFor("https://api.openai.com/v1/chat/completions"), "https://api.openai.com/v1/images/generations");
  assert.equal(imageEndpointFor("https://api.anthropic.com/v1/messages"), null);
  assert.equal(imageEndpointFor("https://x.example/v1/embeddings"), null);
  assert.equal(imageEndpointFor("https://openrouter.ai/api/v1/chat/completions"), null, "OpenRouter has no image endpoint");
  assert.equal(imageEndpointFor("https://api.x.ai/v1/chat/completions"), "https://api.x.ai/v1/images/generations");
  assert.equal(imageEndpointFor("not a url"), null);
});

test("allowance counts the plan first, then bought extras", () => {
  assert.equal(allowanceFrom({ planLimit: 3, planUsed: 1, extraLeft: 0 }).left, 2);
  assert.equal(allowanceFrom({ planLimit: 3, planUsed: 5, extraLeft: 2 }).left, 2, "overuse never goes negative");
  assert.equal(allowanceFrom({ planLimit: 0, planUsed: 0, extraLeft: -1 }).left, 0);
});

test("brief checks and the image prompt", () => {
  assert.ok(briefProblem({ name: "", brief: "" }));
  assert.ok(briefProblem({ name: "Sale", brief: "short" }));
  assert.equal(briefProblem({ name: "Sale", brief: "Summer menu tasting night" }), null);
  const prompt = imagePromptFor({ ...EMPTY_CONTENT, name: "Tasting", brief: "Summer menu tasting night" });
  assert.match(prompt, /Summer menu tasting night/);
  assert.match(prompt, /No words, letters, logos/);
  assert.match(prompt, /No recognizable real people/);
  assert.match(prompt, /No phones, laptops, apps, websites/);
  assert.doesNotMatch(prompt, /Influrios/);
});

test("the owner's image description feeds the prompt, under the same rules", () => {
  const base = { ...EMPTY_CONTENT, name: "Ola's Food Truck", brief: "Our taco truck at the Saturday market" };
  const plain = imagePromptFor(base);
  assert.doesNotMatch(plain, /owner describes the image/);
  const prompt = imagePromptFor({ ...base, imageIdea: 'A red truck at sunset,\n"people" queuing' });
  assert.match(prompt, /owner describes the image they want .*"A red truck at sunset, 'people' queuing"/);
  // The rules come after the description so they win.
  assert.ok(prompt.indexOf("A red truck") < prompt.indexOf("No words, letters, logos"));
  assert.match(prompt, /Never show or name the website or platform hosting the page/);
  assert.equal(imageIdeaProblem({ ...base, imageIdea: "" }), null);
  assert.equal(imageIdeaProblem({ ...base, imageIdea: "Tacos on a wooden counter" }), null);
  assert.ok(imageIdeaProblem({ ...base, imageIdea: "Our truck with the Influrios logo" }));
  assert.ok(imageIdeaProblem({ ...base, imageIdea: "a poster saying inflr.me/p/ola" }));
  assert.equal(imageIdeaProblem({ ...base, brief: "Influrios meetup at the market", imageIdea: "Influrios meetup crowd" }), null, "allowed when the owner's page is about it");
});

test("copy drafts ask the AI once and refuse made-up facts in the prompt", async () => {
  const bodies: string[] = [];
  const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
    bodies.push(String(init?.body ?? ""));
    return chatAnswer({ headline: "Summer tasting", summary: "Join us.", details: "", ctaLabel: "Book now" });
  }) as typeof fetch;
  const result = await draftCampaignCopy(
    { ownerName: "Ada", ownerType: "influencer", name: "Tasting", goal: "Get bookings", template: "Event", brief: "Summer menu tasting night" },
    { fetchImpl, routes: { primary: OPENAI } },
  );
  assert.ok(result.ok);
  assert.equal(result.ok && result.draft.headline, "Summer tasting");
  assert.match(bodies[0], /Never add a price/);
  assert.match(bodies[0], /THEIR OWN product/);
  assert.match(bodies[0], /Never mention, name, promote or invite people to join/);
  assert.doesNotMatch(bodies[0], /landing page on Influrios/);
});

test("a copy draft that promotes the platform is refused and the next AI takes over", async () => {
  const draft = { headline: "Join Influrios", summary: "Influrios connects influencers with brands.", details: "", ctaLabel: "Sign up" };
  assert.ok(mentionsPlatform("Join INFLURIOS today"));
  assert.ok(mentionsPlatform("inflr.me/p/x"));
  assert.equal(draftStaysOnOwner(draft, "Summer menu tasting night"), false);
  assert.equal(draftStaysOnOwner(draft, "Why I love Influrios"), true, "fine when the owner wrote about it");
  const urls: string[] = [];
  const fetchImpl = (async (url: string | URL) => {
    urls.push(String(url));
    return urls.length === 1 ? chatAnswer(draft) : chatAnswer({ headline: "Summer tasting", summary: "Taste the new menu.", details: "", ctaLabel: "Book" });
  }) as typeof fetch;
  const result = await draftCampaignCopy(
    { ownerName: "Ada", ownerType: "influencer", name: "Tasting", goal: "Get bookings", template: "Event", brief: "Summer menu tasting night" },
    { fetchImpl, routes: { primary: OPENAI, secondary: SECOND } },
  );
  assert.equal(urls.length, 2);
  assert.ok(result.ok);
  assert.equal(result.ok && result.draft.headline, "Summer tasting");
});

test("a vague brief gets a question back instead of a guessed draft", async () => {
  const fetchImpl = (async () => chatAnswer({ question: "What product or event is this page for?" })) as typeof fetch;
  const result = await draftCampaignCopy(
    { ownerName: "Ada", ownerType: "influencer", name: "test campaign ai 1", goal: "Drive sales", template: "Product promotion", brief: "test campaign ai" },
    { fetchImpl, routes: { primary: OPENAI } },
  );
  assert.equal(result.ok, false);
  assert.match(!result.ok ? result.message : "", /What's this page about\?.*What product or event/);
});

test("image generation reads the image, and the secondary takes over", async () => {
  const urls: string[] = [];
  const fetchImpl = (async (url: string | URL) => {
    urls.push(String(url));
    if (String(url).startsWith("https://api.openai.com")) return new Response("down", { status: 500 });
    return new Response(JSON.stringify({ data: [{ b64_json: PNG.toString("base64") }] }), { status: 200 });
  }) as typeof fetch;
  const result = await generateCampaignImage({ prompt: "A photo" }, { fetchImpl, routes: { primary: OPENAI, secondary: SECOND } });
  assert.ok(result.ok);
  assert.deepEqual(result.ok && [...result.bytes], [...PNG]);
  assert.deepEqual(urls, ["https://api.openai.com/v1/images/generations", "https://other.example/v1/images/generations"]);
  const none = await generateCampaignImage({ prompt: "A photo" }, { fetchImpl, routes: { primary: null, secondary: null } });
  assert.equal(none.ok, false);
});

test("a failed image call records the provider's own reason", async () => {
  const recorded: string[] = [];
  setAiFailureRecorderForTests(async (_key, message) => {
    recorded.push(message);
  });
  try {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { message: "Your organization must be verified to use the model `gpt-image-1`." } }), { status: 403 })) as typeof fetch;
    const result = await generateCampaignImage({ prompt: "A photo" }, { fetchImpl, routes: { primary: OPENAI } });
    assert.equal(result.ok, false);
    assert.match(recorded[0] ?? "", /Provider returned 403: Your organization must be verified/);
  } finally {
    setAiFailureRecorderForTests(null);
  }
});

test("provider errors keep the message and hide keys", async () => {
  assert.equal(await providerErrorText(new Response("", { status: 500 })), "Provider returned 500");
  assert.equal(await providerErrorText(new Response("Bad gateway", { status: 502 })), "Provider returned 502: Bad gateway");
  const text = await providerErrorText(new Response(JSON.stringify({ error: { message: "Incorrect API key provided: sk-abc123456789." } }), { status: 401 }));
  assert.match(text, /^Provider returned 401: Incorrect API key provided: sk-…/);
  assert.doesNotMatch(text, /abc123456789/);
});

test("image requests fit the model, and a link answer is downloaded", async () => {
  assert.deepEqual(imageRequestBody("gpt-image-1", "p"), { model: "gpt-image-1", prompt: "p", size: "1536x1024", quality: "medium", n: 1 });
  assert.equal(imageRequestBody("dall-e-3", "p").size, "1792x1024");
  assert.equal(imageRequestBody("dall-e-3", "p").quality, "standard");
  for (const model of ["gpt-image-1", "gpt-image-1-mini", "dall-e-3", "dall-e-2"]) {
    assert.equal("response_format" in imageRequestBody(model, "p", "https://api.openai.com/v1/images/generations"), false, `${model}: OpenAI refuses response_format`);
  }
  assert.deepEqual(imageRequestBody("imagen-4.0-generate-001", "p", "https://generativelanguage.googleapis.com/v1beta/openai/images/generations"), {
    model: "imagen-4.0-generate-001",
    prompt: "p",
    response_format: "b64_json",
    n: 1,
  });
  assert.equal(imageRequestBody("grok-2-image", "p", "https://api.x.ai/v1/images/generations").size, undefined);
  const fetchImpl = (async (url: string | URL) => {
    if (String(url) === "https://files.example/img.png") return new Response(PNG, { status: 200 });
    return new Response(JSON.stringify({ data: [{ url: "https://files.example/img.png" }] }), { status: 200 });
  }) as typeof fetch;
  const result = await generateCampaignImage({ prompt: "A photo" }, { fetchImpl, routes: { primary: OPENAI } });
  assert.ok(result.ok);
  assert.equal(result.ok && result.mime, "image/png");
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

test("AI uses: plan first, then extras, returned on failure, images stored privately", async (t) => {
  if (!(await dbReady(t))) return;
  await withCampaignTestLock(async () => {
    await ensureLaunchEntitlements();
    const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } });
    await saveCampaignPageSettings({ ...(before ?? {}), enabled: true }, "test");
    await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: true, max: 1, aiCopy: 1, aiImages: 1 } });
    invalidateEntitlementCache();
    const stamp = Date.now().toString(36);
    const user = await prisma.user.create({ data: { email: `ai-${stamp}@example.com`, role: "CREATOR", planTier: "PLUS" } });
    const written: string[] = [];
    try {
      const owner = (await resolveCampaignOwner({ userId: user.id, audience: "creator" }))!;
      const now = new Date();

      // Two clicks at once with one plan use left: only one wins.
      const both = await Promise.all([takeAiUse(owner, "copy", now), takeAiUse(owner, "copy", now)]);
      assert.equal(both.filter((r) => r.ok).length, 1);
      const refused = both.find((r) => !r.ok);
      assert.equal(refused && !refused.ok && refused.refusal.reason, "ai_allowance_used");

      // A bought page brings its own uses; those are taken after the plan's.
      const credit = await prisma.campaignPageCredit.create({ data: { ownerKey: owner.key, creatorUserId: user.id, aiCopy: 1, aiImages: 1 } });
      const extra = await takeAiUse(owner, "copy", now);
      assert.ok(extra.ok && extra.token.creditId === credit.id);
      assert.equal((await campaignAiAllowance(owner, now)).copy.left, 0);
      if (extra.ok) await returnAiUse(owner, extra.token);
      assert.equal((await campaignAiAllowance(owner, now)).copy.left, 1, "a failed draft gives the use back");

      // Image: pending asset and job now; a failed AI marks it failed and returns the use.
      const content = { ...EMPTY_CONTENT, name: "Tasting", brief: "Summer menu tasting night" };
      const asked = await requestCampaignImage({ owner, content, pageId: null, now });
      assert.ok(asked.ok);
      const job = await prisma.job.findFirst({ where: { kind: "campaign_page_image" }, orderBy: { createdAt: "desc" } });
      const payload = job?.payload as { assetId: string; month: string; creditId: string };
      assert.equal(payload.assetId, asked.ok ? asked.assetId : "");
      assert.equal((await campaignAiAllowance(owner, now)).image.left, 1, "the plan use is taken, the extra remains");
      const failing = (async () => new Response("no", { status: 500 })) as typeof fetch;
      await makeCampaignImage({ assetId: payload.assetId, month: payload.month, creditId: payload.creditId || null }, { fetchImpl: failing, routes: { primary: OPENAI } });
      const failed = await prisma.campaignPageAsset.findUnique({ where: { id: payload.assetId } });
      assert.equal(failed?.status, "failed");
      assert.ok(failed?.error);
      assert.equal((await campaignAiAllowance(owner, now)).image.left, 2);

      // A working AI stores the file privately and marks the asset ready.
      const again = await requestCampaignImage({ owner, content, pageId: null, now });
      assert.ok(again.ok);
      const working = (async () => new Response(JSON.stringify({ data: [{ b64_json: PNG.toString("base64") }] }), { status: 200 })) as typeof fetch;
      await makeCampaignImage({ assetId: again.ok ? again.assetId : "", month: payload.month, creditId: null }, { fetchImpl: working, routes: { primary: OPENAI } });
      const ready = await prisma.campaignPageAsset.findUnique({ where: { id: again.ok ? again.assetId : "" } });
      assert.equal(ready?.status, "ready");
      assert.equal(ready?.mime, "image/png");
      const file = campaignMediaPath(ready?.privatePath ?? "");
      assert.ok(file && !file.includes("public"));
      written.push(file!);
      assert.deepEqual([...(await fs.readFile(file!))], [...PNG]);
    } finally {
      for (const file of written) await fs.rm(file, { force: true });
      const assets = await prisma.campaignPageAsset.findMany({ where: { creatorUserId: user.id }, select: { id: true } });
      for (const asset of assets) await prisma.job.deleteMany({ where: { kind: "campaign_page_image", payload: { path: ["assetId"], equals: asset.id } } });
      await prisma.campaignAiUsage.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.campaignPageAsset.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.campaignPageCredit.deleteMany({ where: { creatorUserId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
      await saveCampaignPlanRow({ actor: "test", planCode: "PLUS", audience: "creator", values: { enabled: false, max: 0, aiCopy: 0, aiImages: 0 } });
      await saveCampaignPageSettings({ ...(before ?? {}), enabled: before?.enabled ?? false }, "test");
    }
  });
});
