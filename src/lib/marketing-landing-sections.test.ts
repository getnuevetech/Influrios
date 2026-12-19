import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { LANDING_PAGES } from "./marketing/content";
import { hasForm, newSection, normalizeSections, safeLink, SECTION_KINDS, SECTION_META, themeFor, videoEmbed } from "./marketing/sections";
import { sectionsFromGuide } from "./marketing/sections-guide";

describe("landing page sections", () => {
  it("every kind has designs and a starting section that survives normalizing", () => {
    for (const kind of SECTION_KINDS) {
      assert.ok(SECTION_META[kind].designs.length >= 2, kind);
      const [section] = normalizeSections([newSection(kind)]);
      assert.equal(section.kind, kind);
      assert.equal(section.design, SECTION_META[kind].designs[0].key);
    }
  });

  it("drops unknown kinds, fixes unknown designs, caps rows and keeps ids unique", () => {
    const sections = normalizeSections([
      { kind: "nope" },
      { id: "a", kind: "stats", design: "fancy", items: Array.from({ length: 9 }, (_, n) => ({ value: String(n), line: "x" })) },
      { id: "a", kind: "faq", hidden: true, items: [{ title: "Q", line: "A" }, {}] },
      "junk",
    ]);
    assert.deepEqual(sections.map((section) => section.kind), ["stats", "faq"]);
    assert.equal(sections[0].design, "band");
    assert.equal(sections[0].items.length, 4);
    assert.notEqual(sections[0].id, sections[1].id);
    assert.equal(sections[1].hidden, true);
    assert.equal(sections[1].items.length, 1);
  });

  it("accepts only safe images and links", () => {
    const [section] = normalizeSections([{ kind: "text", image: "javascript:alert(1)", ctaLink: "javascript:alert(1)" }]);
    assert.equal(section.image, "");
    assert.equal(section.ctaLink, "");
    assert.equal(safeLink("#form"), "#form");
    assert.equal(safeLink("/pricing"), "/pricing");
    assert.equal(safeLink("//evil.example"), "");
    assert.equal(safeLink("https://influrios.com/x"), "https://influrios.com/x");
  });

  it("embeds only YouTube and Vimeo videos", () => {
    assert.equal(videoEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    assert.equal(videoEmbed("https://youtu.be/dQw4w9WgXcQ"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    assert.equal(videoEmbed("https://vimeo.com/76979871"), "https://player.vimeo.com/video/76979871");
    assert.equal(videoEmbed("https://example.com/video.mp4"), "");
  });

  it("a built-in page is only a starting layout: its own copy, with a hero and the form", () => {
    for (const page of LANDING_PAGES) {
      const sections = sectionsFromGuide(page.key);
      assert.equal(sections[0].kind, "hero", page.key);
      assert.ok(sections[0].items.length > 0, page.key);
      assert.ok(hasForm(sections), page.key);
      assert.ok(!JSON.stringify(sections).includes("{1}"), page.key);
    }
    const blank = sectionsFromGuide("blank");
    assert.deepEqual(blank.map((section) => section.kind), ["hero", "form"]);
  });

  it("unknown themes fall back to midnight", () => {
    assert.equal(themeFor("nope").label, "Midnight");
    assert.equal(themeFor("plum").label, "Plum");
  });

  it("every admin page draws its own sections for the landing and its form step, and the funnel's screens for the rest", () => {
    const route = readFileSync("src/app/lp/[slug]/page.tsx", "utf8");
    assert.doesNotMatch(route, /page\.sections\.length/, "no fallback to the built-in page");
    assert.match(route, /visibleSections\(chosen\)\.length \? chosen : \[newSection\("form"\)\]/);
    assert.match(route, /one\(params, "r"\) \|\| one\(params, "d"\) \|\| one\(params, "member"\)/);
    assert.match(route, /return !step \|\| step === "form";/);
    assert.match(route, /if \(!settings\[landingType\(page\.type\)!\.switchKey\]\) notFound\(\);/);
  });

  it("each funnel's sign-up form is shared by its built-in page and the form section", () => {
    for (const [file, name] of [
      ["src/app/get-your-card/view.tsx", "CardEntryForm"],
      ["src/app/collab-ideas/view.tsx", "IdeasEntryForm"],
      ["src/app/campaign-brief/view.tsx", "BriefEntryForm"],
      ["src/app/global-collab/view.tsx", "ConceptEntryForm"],
    ]) {
      const view = readFileSync(file, "utf8");
      assert.match(view, new RegExp(`export async function ${name}\\(`), name);
      assert.match(view, new RegExp(`<${name} landing=\\{landing\\} params=\\{params\\} error=\\{error\\}`), name);
    }
    assert.match(readFileSync("src/components/marketing/landing-sections.tsx", "utf8"), /<ConceptEntryForm \{\.\.\.props\} \/>/);
  });
});

describe("landing page builder", () => {
  it("the sections module is safe for the builder in the browser (no database or server imports)", () => {
    const source = readFileSync("src/lib/marketing/sections.ts", "utf8");
    const imports = source.split("\n").filter((line) => line.startsWith("import "));
    assert.deepEqual(imports, ['import type { LandingPageKey } from "@/lib/marketing/content";']);
  });

  it("every builder action needs marketing.edit", () => {
    const actions = readFileSync("src/app/admin/marketing/pages/section-actions.ts", "utf8");
    const exported = actions.match(/export async function \w+/g) ?? [];
    const guarded = actions.match(/requireAdminAction\("marketing\.edit"\)/g) ?? [];
    assert.ok(exported.length >= 6);
    assert.equal(guarded.length, exported.length);
  });

  it("a live page's edits wait as a draft that only admins preview", () => {
    const pages = readFileSync("src/lib/marketing/landing-pages.ts", "utf8");
    assert.match(pages, /if \(page\.status === "live"\) \{\s*await prisma\.marketingLandingPage\.update\(\{ where: \{ id \}, data: \{ draftSections: sections/);
    const route = readFileSync("src/app/lp/[slug]/page.tsx", "utf8");
    assert.match(route, /one\(query, "draft"\) === "1" && page\.draftSections \? await canPreview\(\) : false/);
    assert.match(route, /preview \|\| framed \|\| draft \? null : <TrafficBeacon/);
  });

  it("new pages start from a guide and carry the chosen sign-up form", () => {
    const actions = readFileSync("src/app/admin/marketing/pages/landing-actions.ts", "utf8");
    assert.match(actions, /const sections = sectionsFromGuide\(start,/);
    assert.match(actions, /theme: GUIDE_THEME\[start\]/);
    assert.match(actions, /mode: guide === "ai" \? "design" : "rewrite"/);
    const form = readFileSync("src/app/admin/marketing/pages/new/page.tsx", "utf8");
    assert.match(form, /name="guide" value="blank"/);
    assert.match(form, /name="guide" value="ai"/);
    assert.match(form, /<select name="type"/);
  });
});

describe("older pages move onto their own sections", () => {
  const source = readFileSync("src/lib/marketing/landing-pages.ts", "utf8");

  it("a page with no sections and no theme is shown with sections made from its own words and photos", async () => {
    const { isOlderPage } = await import("./marketing/landing-pages");
    assert.equal(isOlderPage({ sections: [], theme: "" }), true);
    assert.equal(isOlderPage({ sections: [], theme: "teal" }), false, "a page whose sections were removed in the builder stays as it is");
    assert.equal(isOlderPage({ sections: [newSection("hero")], theme: "" }), false);
    assert.match(source, /sections: older \? sectionsFromGuide\(type\.key, content\)/);
    assert.match(source, /theme: older \? GUIDE_THEME\[type\.key\]/);
  });

  it("the move is saved once, only while the page is still older, and audit-logged", () => {
    const body = source.slice(source.indexOf("async function saveOlderPages"));
    assert.match(body.slice(0, 900), /where: \{ id: page\.id, theme: "" \}/);
    assert.match(body.slice(0, 900), /marketing_landing_page_sections_started/);
    assert.match(source.slice(source.indexOf("export async function listLandingPages")).slice(0, 400), /saveOlderPages/);
    assert.match(source.slice(source.indexOf("export async function landingPageById")).slice(0, 400), /saveOlderPages/);
  });

  it("every new page and every copy gets its own sections and theme", () => {
    const create = source.slice(source.indexOf("export async function createLandingPage"));
    assert.match(create.slice(0, 1200), /sectionsFromGuide\(input\.type/);
    assert.match(create.slice(0, 1200), /theme: input\.theme \|\| GUIDE_THEME\[input\.type\]/);
    const actions = readFileSync("src/app/admin/marketing/pages/landing-actions.ts", "utf8");
    const duplicate = actions.slice(actions.indexOf("export async function actionDuplicateLandingPage"));
    assert.match(duplicate.slice(0, 2000), /sections: source\.sections/);
  });

  it("the old template editor is gone from admin pages", () => {
    const edit = readFileSync("src/app/admin/marketing/pages/[id]/page.tsx", "utf8");
    assert.doesNotMatch(edit, /LandingContentFields|actionSaveLandingPage|Rebuild with its own sections/);
    assert.match(edit, /<SectionsArea /);
    const actions = readFileSync("src/app/admin/marketing/pages/landing-actions.ts", "utf8");
    assert.doesNotMatch(actions, /actionSaveLandingPage|actionDraftLandingWithAi|actionNewLandingPhotos/);
  });
});
