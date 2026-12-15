import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_CONTENT, DEFAULT_INTRO, LANDING_PAGES, fillCities, introFromForm, normalizeContent, normalizeIntro } from "@/lib/marketing/content";
import { introFormHref, introHref, showIntro } from "@/lib/marketing/intro";

const read = (path: string) => readFileSync(path, "utf8");

test("every landing page has an intro before its form, opened at ?step=form", () => {
  for (const page of LANDING_PAGES) {
    const source = read(`src/app${page.path}/page.tsx`);
    assert.match(source, /async function Intro\(/, page.path);
    assert.match(source, /showIntro\(params/, page.path);
    assert.match(source, /introFormHref\("|formHref\(params\)/, page.path);
    assert.match(source, /intro\.headline/, page.path);
    assert.match(source, /intro\.ctaLabel/, page.path);
  }
});

test("the intro shows only on a bare visit; form values, results, errors and steps open the form", () => {
  assert.equal(showIntro({}), true);
  assert.equal(showIntro({ utm_source: "instagram", utm_campaign: "dec" }), true);
  for (const key of ["step", "r", "d", "error", "specialty", "handle", "homeCountry"]) assert.equal(showIntro({ [key]: "x" }), false, key);
  assert.equal(showIntro({ member: "1" }, ["member"]), false);
});

test("the intro button keeps the visit's UTM tags on the form and back", () => {
  const params = { utm_source: "tiktok", utm_medium: "social", utm_campaign: "launch", other: "x" };
  assert.equal(introFormHref("/collab-ideas", params), "/collab-ideas?step=form&utm_source=tiktok&utm_medium=social&utm_campaign=launch");
  assert.equal(introHref("/collab-ideas", params), "/collab-ideas?utm_source=tiktok&utm_medium=social&utm_campaign=launch");
  assert.equal(introFormHref("/global-collab", {}), "/global-collab?step=form");
  // Single-segment URLs only.
  for (const page of LANDING_PAGES) assert.equal(introFormHref(page.path, {}).split("?")[0]!.split("/").length, 2);
});

test("intro defaults follow the approved designs, with mixed fields and a woman and a man on the Card", () => {
  assert.equal(DEFAULT_INTRO.collab.examples[0]!.title, "Salon launch series");
  assert.equal(DEFAULT_INTRO.global.examples[0]!.title, "One dish, three cities");
  assert.equal(DEFAULT_INTRO.card.headline, "Your socials.");
  assert.equal(DEFAULT_INTRO.card.exampleLabel, "Example card");
  assert.deepEqual(DEFAULT_INTRO.card.examples.map((card) => card.image), ["/marketing/example-portrait.jpg", "/marketing/example-portrait-male.jpg"]);
  assert.equal(new Set(DEFAULT_INTRO.collab.examples.map((example) => example.image)).size, DEFAULT_INTRO.collab.examples.length);
  assert.equal(DEFAULT_INTRO.collab.examples.length, DEFAULT_CONTENT.collab.slides.length);
  assert.equal(DEFAULT_INTRO.global.examples.length, DEFAULT_CONTENT.global.slides.length);
  for (const page of LANDING_PAGES)
    for (const example of DEFAULT_INTRO[page.key].examples) if (example.image) assert.ok(read(`public${example.image}`).length > 1000, example.image);
});

test("global steps put the slide's cities in", () => {
  assert.equal(fillCities("{1} films the first take, {3} adds a twist", ["Houston", "Lagos", "Accra"]), "Houston films the first take, Accra adds a twist");
  assert.equal(fillCities("{2} shares", ["Toronto"]), "One city shares");
});

test("stored intro copy is cleaned and merged over the defaults", () => {
  const intro = normalizeIntro("collab", {
    headline: "  Find   your next ",
    headlineAccent: "",
    ctaLabel: "",
    examples: [{ title: "Gym week", image: "javascript:alert(1)", lines: [{ label: "The gym", text: "Hosts" }, { label: "", text: "" }] }, { title: "" }],
  });
  assert.equal(intro.headline, "Find your next");
  assert.equal(intro.headlineAccent, "");
  assert.equal(intro.ctaLabel, DEFAULT_INTRO.collab.ctaLabel);
  assert.deepEqual(intro.examples, [{ title: "Gym week", subtitle: "", image: "", tags: [], lines: [{ label: "The gym", text: "Hosts" }] }]);
  assert.deepEqual(normalizeContent("card", null).intro, DEFAULT_INTRO.card);
});

test("a Business page saved before intros were editable keeps its copy on the intro", () => {
  const content = normalizeContent("brief", { headline: "Plan a launch", headlineAccent: "that sells.", subheading: "Brief in minutes.", ctaLabel: "Start", examplesTitle: "Sample" });
  assert.equal(content.intro.headline, "Plan a launch");
  assert.equal(content.intro.headlineAccent, "that sells.");
  assert.equal(content.intro.ctaLabel, "Start");
  assert.equal(content.intro.exampleLabel, "Sample");
  assert.deepEqual(content.intro.steps, DEFAULT_INTRO.brief.steps);
  assert.equal(content.intro.secondaryLabel, "Open a saved brief");
});

test("the admin form sets intro copy, steps, examples and card details", () => {
  const values: Record<string, string> = {
    intro_headline: "Your socials.",
    intro_headlineAccent: "One link.",
    intro_subheading: "Sub",
    intro_ctaLabel: "Make it",
    intro_secondaryLabel: "",
    intro_exampleLabel: "Sample card",
    intro_footnote: "",
    intro_step0_title: "Preview",
    intro_step1_title: "",
    intro_step2_title: "Publish",
    intro_ex0_title: "Ada Obi",
    intro_ex0_subtitle: "@adaobi",
    intro_ex0_tag0: "tech",
    intro_ex0_tag1: "Lagos",
  };
  const intro = introFromForm("card", (key) => values[key] ?? "", ["/uploads/banners/ada.jpg"]);
  assert.equal(intro.headlineAccent, "One link.");
  assert.equal(intro.secondaryLabel, "");
  assert.equal(intro.footnote, "");
  assert.deepEqual(intro.steps.map((step) => step.title), ["Preview", "Publish"]);
  assert.deepEqual(intro.examples, [{ title: "Ada Obi", subtitle: "adaobi", image: "/uploads/banners/ada.jpg", tags: ["tech", "Lagos"], lines: [] }]);
});

test("the admin page edits the intro and the save action reads it", () => {
  const admin = read("src/app/admin/marketing/pages/page.tsx");
  for (const name of ["intro_headline", "intro_headlineAccent", "intro_subheading", "intro_ctaLabel", "intro_exampleLabel", "intro_step${index}_title", "intro_ex${index}_title"]) assert.ok(admin.includes(name), name);
  assert.match(read("src/app/admin/marketing/actions.ts"), /introFromForm\(page/);
});

test("the four landing pages show a focused header with the logo centred", async () => {
  const { usesLandingHeader, hidesMarketingChrome } = await import("@/lib/chrome-routes");
  for (const page of LANDING_PAGES) {
    assert.equal(usesLandingHeader(page.path), true, page.path);
    assert.equal(hidesMarketingChrome(page.path), false, page.path);
  }
  for (const path of ["/", "/pricing", "/card", "/get-your-card-x", "/collab-ideas/x"]) assert.equal(usesLandingHeader(path), false, path);
  const header = read("src/components/site-chrome.tsx");
  assert.match(header, /export function LandingHeader\(\)[\s\S]*?justify-center[\s\S]*?<InfluriosWordmark \/>/);
  assert.match(read("src/app/layout.tsx"), /landingHeader=\{<LandingHeader \/>\}/);
});
