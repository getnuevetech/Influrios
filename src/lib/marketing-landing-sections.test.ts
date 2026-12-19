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

  it("a page with sections draws them for the landing and its form step, and the funnel's screens for the rest", () => {
    const route = readFileSync("src/app/lp/[slug]/page.tsx", "utf8");
    assert.match(route, /if \(!page\.sections\.length\) return false;/);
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
