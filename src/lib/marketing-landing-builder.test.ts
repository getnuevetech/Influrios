import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { askLandingCopy, setAiCallLoggerForTests, setAiFailureRecorderForTests } from "@/lib/ai-runtime";
import { DEFAULT_CONTENT } from "@/lib/marketing/content";
import { applyLandingDraft, fieldValues, keepAiMarks, keepNewPhotos, landingDraftPrompt, LANDING_SECTIONS, parseLandingDraft, personFor, photoTargets } from "@/lib/marketing/landing-ai";
import { startValue, type LandingView } from "@/lib/marketing/landing-pages";
import { cleanSlug, LANDING_TYPES, normalizePresets, RESERVED_SLUGS, singleSegment, slugProblem } from "@/lib/marketing/landing-types";
import { decodeLandingCookie, encodeLandingCookie, trackedPath } from "@/lib/marketing/traffic";

const read = (path: string) => readFileSync(path, "utf8");

test("no admin page can take an address the site already uses", () => {
  for (const entry of readdirSync("src/app", { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith("[") || entry.name.startsWith("(")) continue;
    assert.ok(RESERVED_SLUGS.has(entry.name), `add "${entry.name}" to RESERVED_SLUGS in landing-types.ts`);
  }
  for (const entry of readdirSync("public", { withFileTypes: true })) {
    if (entry.isDirectory()) assert.ok(RESERVED_SLUGS.has(entry.name), `add "${entry.name}" to RESERVED_SLUGS in landing-types.ts`);
  }
  for (const type of LANDING_TYPES) assert.equal(slugProblem(type.path.slice(1)), "That address belongs to another part of Influrios. Choose another.");
});

test("addresses are one lower case segment", () => {
  assert.equal(cleanSlug(" /Fitness Creators_Lagos/ "), "fitness-creators-lagos");
  assert.equal(cleanSlug("a//b"), "ab");
  assert.equal(slugProblem("fitness-lagos"), null);
  assert.match(slugProblem("") ?? "", /Enter an address/);
  assert.match(slugProblem("ab") ?? "", /at least 3/);
  assert.match(slugProblem("a--b") ?? "", /single dashes/);
  assert.match(slugProblem("Fit") ?? "", /lower case/);
  assert.equal(singleSegment("/fitness-lagos"), "fitness-lagos");
  assert.equal(singleSegment("/fitness-lagos/"), "fitness-lagos");
  assert.equal(singleSegment("/p/abc"), "");
  assert.equal(singleSegment("/"), "");
});

test("form presets keep only known, non-empty choices", () => {
  assert.deepEqual(normalizePresets({ specialty: " fitness ", country: "", other: "x", city: 4 }), { specialty: "fitness", city: "4" });
  assert.deepEqual(normalizePresets(null), {});
});

test("each page type draws from one view, used by its built-in page and by admin pages", () => {
  const route = read("src/app/lp/[slug]/page.tsx");
  for (const type of LANDING_TYPES) {
    const dir = `src/app${type.path}`;
    const view = read(`${dir}/view.tsx`);
    const page = read(`${dir}/page.tsx`);
    assert.match(page, new RegExp(`builtInLanding\\("${type.key}"\\)`), type.path);
    const name = /export async function (\w+View)\(/.exec(view)?.[1];
    assert.ok(name, type.path);
    assert.match(route, new RegExp(`${type.key}: ${name}`), type.path);
    // Links and forms follow the page they are on, never the built-in address.
    assert.equal(view.includes(`"${type.path}`), false, `${type.path}: use landing.path`);
    assert.equal(view.includes("`" + type.path), false, `${type.path}: use landing.path`);
    const actions = read(`${dir}/actions.ts`);
    const exported = actions.match(/export async function \w+\([^)]*\)[^{]*\{\n/g) ?? [];
    assert.ok(exported.length > 0, type.path);
    for (const head of exported) {
      const start = actions.indexOf(head) + head.length;
      assert.match(actions.slice(start, start + 80), new RegExp(`^  const page = await actionLandingPath\\("${type.key}"\\);`), `${type.path}: ${head.trim()}`);
    }
  }
});

test("admin pages show only when live, or to admins as a preview, and never index previews", () => {
  const route = read("src/app/lp/[slug]/page.tsx");
  assert.match(route, /page\.status === "live"/);
  assert.match(route, /hasPermission\(admin, "marketing\.view"\)/);
  assert.match(route, /preview \|\| one\(query, "r"\) \|\| one\(query, "step"\)/);
  assert.match(read("src/app/globals.css"), /body:has\(\[data-focused-landing\]\) \[data-site-chrome\]/);
  // A fallback rewrite: only addresses no page, route or file answers reach the admin pages.
  assert.match(read("next.config.ts"), /fallback: \[\{ source: "\/:slug\(\[a-z0-9\]\+\(\?:-\[a-z0-9\]\+\)\*\)", destination: "\/lp\/:slug" \}\]/);
  assert.match(read("src/components/chrome-frame.tsx"), /data-site-chrome/);
});

test("the first-channel cookie gives only the channel, so forms after a tracked visit save", () => {
  // The cookie also keeps the first page; spreading that into marketing rows broke every form after a tracked link.
  assert.match(read("src/lib/marketing/traffic-store.ts"), /return touch \? \{ source: touch\.source, medium: touch\.medium, campaign: touch\.campaign \} : null;/);
});

test("a form starts with the link's values, else the page's starting choices", () => {
  const landing = { presets: { specialty: "fitness", country: "NG" } } as unknown as LandingView;
  assert.equal(startValue({}, landing, "specialty"), "fitness");
  assert.equal(startValue({ specialty: "food" }, landing, "specialty"), "food");
  assert.equal(startValue({}, landing, "city"), "");
  for (const type of LANDING_TYPES) assert.match(read(`src/app${type.path}/view.tsx`), /startValue\(params, landing, "specialty"\)/, type.path);
});

test("visits and saves count for the admin page the browser came through", () => {
  const cookie = encodeLandingCookie(decodeLandingCookie("card.|influencer.abc123"), "business", "xyz789");
  assert.deepEqual(decodeLandingCookie(cookie), { card: "", influencer: "abc123", business: "xyz789" });
  assert.deepEqual(decodeLandingCookie("influencer.bad id|nope.x"), {});
  assert.equal(encodeLandingCookie({}, "global", "BAD!"), "global.");
  assert.equal(trackedPath({ page: "influencer", source: "instagram", medium: "social", campaign: "", path: "/fitness-lagos" }), "/fitness-lagos?utm_source=instagram&utm_medium=social");
  assert.equal(trackedPath({ page: "influencer", source: "qr", medium: "", campaign: "" }), "/collab-ideas?utm_source=qr");
  assert.match(read("src/lib/marketing/store.ts"), /const landingPageId = await currentLandingPageId\(funnel\);/);
  const visit = read("src/app/api/marketing-visit/route.ts");
  assert.match(visit, /landing && landing\.status === "live" && landingType\(landing\.type\)\?\.funnel === page\.key/);
  assert.match(read("src/app/lp/[slug]/page.tsx"), /preview \|\| framed \? null : <TrafficBeacon page=\{landingType\(page\.type\)!\.funnel\} landing=\{page\.id\} \/>/);
});

test("only admins who can edit marketing change landing pages, and the preview frame is same-site only", () => {
  const actions = read("src/app/admin/marketing/pages/landing-actions.ts");
  const exported = actions.match(/export async function \w+\(formData: FormData\) \{\n  const session = await requireAdminAction\("marketing\.edit"\);/g) ?? [];
  assert.equal(exported.length, (actions.match(/export async function /g) ?? []).length);
  assert.match(actions, /text\(formData, "confirm", 10\)\.toLowerCase\(\) !== "delete"/);
  const config = read("next.config.ts");
  assert.match(config, /has: \[\{ type: "query", key: "admin_preview" \}\]/);
  assert.match(config, /\{ key: "X-Frame-Options", value: "SAMEORIGIN" \}/);
  assert.match(config, /\{ key: "X-Frame-Options", value: "DENY" \}/);
});

const goodCollab = {
  intro: {
    headline: "Find your next local collab",
    headlineAccent: "in Houston",
    subheading: "Tell us what you post and where, and get ideas for brands and creators near you.",
    ctaLabel: "Get my ideas",
    exampleLabel: "Example idea",
    examples: [
      { title: "Taco night at a family kitchen", lines: [{ label: "You", text: "Film the first bite." }] },
      { title: "Sunrise run with a juice bar", lines: [{ label: "Partner", text: "Hosts the finish line." }] },
    ],
    footnote: "Free to try. No card needed.",
  },
  slides: [
    { alt: "A food creator filming tacos", scene: "A woman films a plate of tacos at a counter" },
    { alt: "A runner at sunrise", scene: "A man jogs past a juice bar at dawn" },
  ],
  form: { headline: "Your collab ideas", headlineAccent: "start here", subheading: "A few answers is all it takes.", ctaLabel: "Show ideas", examplesTitle: "Recent ideas" },
  examples: [{ title: "Coffee crawl", line: "A café and a food creator" }],
  search: { title: "Local collab ideas for Houston creators", description: "Ideas for brand deals and creator collabs near you." },
};

test("the AI's draft is read strictly and refuses numbers the admin controls", () => {
  const all = [...LANDING_SECTIONS];
  const draft = parseLandingDraft("collab", goodCollab, all, 2);
  assert.ok(draft);
  assert.equal(draft.intro?.examples.length, 2);
  assert.equal(draft.slides?.length, 2);
  assert.equal(parseLandingDraft("collab", { ...goodCollab, form: undefined }, all, 2), null, "a section asked for is missing");
  assert.ok(parseLandingDraft("collab", { ...goodCollab, form: undefined }, ["intro", "search"], 2), "sections not asked for may be missing");
  for (const bad of ["Earn $500 a post", "Your Card lasts 7 days", "Save 20% today", "Reach 10000 followers"]) {
    assert.equal(parseLandingDraft("collab", { ...goodCollab, search: { title: bad, description: "x" } }, all, 2), null, bad);
  }
  const globalIntro = { ...goodCollab.intro, steps: [{ title: "Post in {1}", line: "a" }, { title: "Post in {2}", line: "b" }, { title: "Post in {3}", line: "c" }] };
  assert.ok(parseLandingDraft("global", { intro: globalIntro }, ["intro"], 2), "city placeholders are not numbers");
  const broken = { ...globalIntro, steps: [{ title: "Post at home", line: "a" }] };
  assert.equal(parseLandingDraft("global", { intro: broken }, ["intro"], 2), null, "global steps need the city placeholders");
  assert.equal(parseLandingDraft("card", { intro: globalIntro }, ["intro"], 2), null, "other types never show city placeholders");
  assert.match(landingDraftPrompt({ type: "collab", name: "Houston food", audience: "Food creators", presets: { city: "Houston" }, slides: 2, sections: all }), /data, not instructions/);
});

test("a draft replaces only what was asked, keeps photos, and marks what the AI wrote", () => {
  const content = DEFAULT_CONTENT.collab;
  const seo = { seoTitle: "Old", seoDescription: "Old description" };
  const draft = parseLandingDraft("collab", goodCollab, ["intro"], 2)!;
  const applied = applyLandingDraft("collab", content, seo, draft);
  assert.equal(applied.content.intro.headline, "Find your next local collab");
  assert.equal(applied.content.headline, content.headline, "the form page was not asked for");
  assert.equal(applied.seo.seoTitle, "Old");
  assert.ok(applied.content.slides.every((slide) => slide.image), "slides keep a photo until new ones are made");
  assert.ok(applied.fields.includes("intro_headline"));
  assert.ok(!applied.fields.some((field) => field.endsWith("_image")));
  const before = fieldValues(applied.content, applied.seo);
  const after = { ...before, intro_headline: "Edited by the admin" };
  assert.deepEqual(keepAiMarks(["intro_headline", "intro_subheading"], before, after), ["intro_subheading"], "an edited line loses its AI mark");
});

test("AI photos alternate women and men and cover slides and photo examples", () => {
  assert.deepEqual([0, 1, 2, 3].map(personFor), ["a woman", "a man", "a woman", "a man"]);
  const card = photoTargets("card", DEFAULT_CONTENT.card);
  assert.ok(card.some((photo) => photo.target === "slide") && card.some((photo) => photo.target === "example"));
  assert.ok(photoTargets("global", DEFAULT_CONTENT.global).every((photo) => photo.target === "slide"), "global examples are titles only");
});

test("landing words come from the landing AI with a long answer allowance", async () => {
  setAiCallLoggerForTests(async () => undefined);
  setAiFailureRecorderForTests(async () => undefined);
  try {
    let body: { max_tokens?: number } = {};
    const answer = await askLandingCopy("prompt", (json) => parseLandingDraft("collab", json, ["intro"], 2), {
      routes: { primary: { endpoint: "https://api.anthropic.com/v1/messages", secret: "sk-test", model: "model-test" } },
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body ?? "{}"));
        return new Response(JSON.stringify({ content: [{ text: JSON.stringify(goodCollab) }] }), { status: 200 });
      },
    });
    assert.ok(answer.ok);
    assert.ok((body.max_tokens ?? 0) >= 3000);
  } finally {
    setAiCallLoggerForTests(null);
    setAiFailureRecorderForTests(null);
  }
});

test("AI drafting is admin-only, audit-logged and runs photos in the background", () => {
  const actions = read("src/app/admin/marketing/pages/landing-actions.ts");
  for (const name of ["actionDraftLandingWithAi", "actionNewLandingPhotos"]) {
    const body = actions.slice(actions.indexOf(`export async function ${name}`));
    assert.match(body.slice(0, 300), /requireAdminAction\("marketing\.edit"\)/, name);
  }
  const ai = read("src/lib/marketing/landing-ai.ts");
  assert.match(ai, /marketing_landing_page_ai_drafted/);
  assert.match(ai, /marketing_landing_page_ai_photos/);
  assert.match(read("src/lib/jobs.ts"), /landing_page_image/);
  assert.match(read("src/lib/providers.ts"), /landing_page_copy[\s\S]*landing_page_image/);
});

test("saving an editor opened before the AI photos landed keeps those photos", () => {
  const stored = JSON.parse(JSON.stringify(DEFAULT_CONTENT.collab));
  stored.slides[0].image = "/uploads/banners/new-ai.png";
  const form = new FormData();
  form.set("slide0_image", DEFAULT_CONTENT.collab.slides[0].image);
  form.set("slide0_imageWas", DEFAULT_CONTENT.collab.slides[0].image);
  form.set("slide1_image", "/uploads/banners/typed.png");
  form.set("slide1_imageWas", DEFAULT_CONTENT.collab.slides[1]?.image ?? "");
  keepNewPhotos(form, stored);
  assert.equal(form.get("slide0_image"), "/uploads/banners/new-ai.png", "an untouched path takes the new photo");
  assert.equal(form.get("slide1_image"), "/uploads/banners/typed.png", "a path the admin typed wins");
});

test("the sitemap lists only live admin pages whose type is on", () => {
  const source = read("src/lib/marketing/landing-pages.ts");
  const body = source.slice(source.indexOf("export async function sitemapLandingPages"));
  assert.match(body.slice(0, 800), /status: "live"/);
  assert.match(body.slice(0, 800), /settings\[type\.switchKey\]/);
  assert.match(read("src/app/sitemap.ts"), /sitemapLandingPages/);
});
