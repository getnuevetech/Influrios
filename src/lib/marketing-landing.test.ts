import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  DEFAULT_CONTENT,
  LANDING_PAGES,
  normalizeContent,
  parseExampleLines,
  safeImage,
  slidesFromRows,
} from "@/lib/marketing/content";
import { builtInDemoProfiles, possibleCollaborations, type MarketingVisitor } from "@/lib/marketing/demo";
import { demoBriefExamples, demoExamples } from "@/lib/marketing/examples";

const demos = builtInDemoProfiles();
const read = (path: string) => readFileSync(path, "utf8");

function influencer(specialty: string): MarketingVisitor {
  return { key: `t:${specialty}`, kind: "influencer", displayName: "@me", specialties: [specialty], country: "US", socials: [{ platform: "INSTAGRAM", followers: 0 }] };
}

test("built-in demo partners have stable ids and are all active", () => {
  const again = builtInDemoProfiles();
  assert.ok(demos.length >= 100);
  assert.deepEqual(
    demos.map((demo) => demo.id),
    again.map((demo) => demo.id),
  );
  assert.ok(demos.every((demo) => demo.status === "active" && demo.id.startsWith("seed-")));
});

test("possible collaborations put the visitor's own field first (a tech creator never sees beauty first)", () => {
  for (const field of ["tech", "beauty", "food", "fitness"]) {
    const result = possibleCollaborations(influencer(field), demos, { limit: 3 });
    assert.equal(result.influencers.length, 3, field);
    assert.ok(result.businesses.length >= 2, field);
    assert.equal(result.influencers[0]!.field, possibleCollaborations(influencer(field), demos, { limit: 1 }).influencers[0]!.field);
    const label = field === "tech" ? "Tech" : field === "beauty" ? "Beauty" : field === "food" ? "Food" : "Fitness";
    assert.equal(result.businesses[0]!.field, label, `${field} business`);
    assert.ok(result.influencers.some((partner) => partner.field === label), `${field} influencer`);
  }
  const tech = possibleCollaborations(influencer("tech"), demos, { limit: 3 });
  assert.ok(![...tech.influencers, ...tech.businesses].some((partner) => partner.field === "Beauty"));
});

test("landing examples mix fields and pair types, from the demo accounts", () => {
  const examples = demoExamples(demos, 6);
  assert.equal(examples.length, 6);
  assert.equal(new Set(examples.map((example) => example.specialty)).size, 6);
  assert.ok(examples.some((example) => example.kind === "business"));
  assert.ok(examples.some((example) => example.kind === "influencer"));
  assert.ok(examples.every((example) => example.names.includes(" × ")));
  assert.ok(!examples.every((example) => /beauty|hair|salon/i.test(example.line)));
});

test("example briefs use demo businesses from several fields with engine-picked influencers", () => {
  const briefs = demoBriefExamples(demos, 4);
  assert.equal(briefs.length, 4);
  assert.equal(new Set(briefs.map((brief) => brief.specialty)).size, 4);
  for (const brief of briefs) assert.match(brief.rows[1]![1], /paired by Influrios/);
});

test("page content falls back to defaults and drops unsafe values", () => {
  assert.deepEqual(normalizeContent("card", null), DEFAULT_CONTENT.card);
  const content = normalizeContent("card", {
    slides: [{ image: "javascript:alert(1)" }, { image: "/x/../y.jpg" }, { image: "//evil.test/a.jpg" }, { image: "/uploads/banners/a.jpg", alt: " A  man " }],
    intervalSeconds: 999,
    headline: "",
    headlineAccent: "",
    ctaLabel: "Go",
  });
  assert.deepEqual(content.slides, [{ image: "/uploads/banners/a.jpg", alt: "A man", tags: [] }]);
  assert.equal(content.intervalSeconds, 20);
  assert.equal(content.headline, DEFAULT_CONTENT.card.headline);
  assert.equal(content.headlineAccent, "");
  assert.equal(content.ctaLabel, "Go");
  assert.equal(safeImage("https://cdn.example.test/a.jpg"), "https://cdn.example.test/a.jpg");
  assert.equal(safeImage("http://cdn.example.test/a.jpg"), "");
});

test("default slides mix women and men on every page, with images that exist", () => {
  for (const page of LANDING_PAGES) {
    const slides = DEFAULT_CONTENT[page.key].slides;
    assert.ok(slides.length >= 3, page.key);
    for (const slide of slides) assert.ok(readFileSync(`public${slide.image}`).length > 1000, slide.image);
  }
  const card = DEFAULT_CONTENT.card.slides.map((slide) => slide.image).join(" ");
  assert.match(card, /creator-marcus|creator-jordan/);
});

test("admin slide rows keep order, drop removed rows and read city tags", () => {
  const slides = slidesFromRows([
    { image: "/b.jpg", alt: "B", tags: "", order: 2, remove: false },
    { image: "/a.jpg", alt: "A", tags: "Lagos, Accra, Houston, Paris", order: 1, remove: false },
    { image: "/c.jpg", alt: "C", tags: "", order: 0, remove: true },
    { image: "", alt: "empty", tags: "", order: 0, remove: false },
  ]);
  assert.deepEqual(
    slides.map((slide) => slide.image),
    ["/a.jpg", "/b.jpg"],
  );
  assert.deepEqual(slides[0]!.tags, ["Lagos", "Accra", "Houston"]);
  assert.deepEqual(parseExampleLines("Gym week | Fitness + gym | /a.jpg\n\n  | no title\nSolo"), [
    { title: "Gym week", line: "Fitness + gym", image: "/a.jpg" },
    { title: "Solo", line: "", image: "" },
  ]);
});

test("every landing hero is a slider and the Card form requires a specialty", () => {
  for (const file of ["get-your-card", "collab-ideas", "campaign-brief", "global-collab"]) {
    const source = read(`src/app/${file}/page.tsx`);
    assert.match(source, /<SliderGroup/, file);
    assert.match(source, /<SlideImages/, file);
    assert.match(source, /getLandingContent\(/, file);
  }
  const card = read("src/app/get-your-card/page.tsx");
  assert.match(card, /name="specialty"\s+required/);
  assert.doesNotMatch(card, /STATIC_IDEAS|Salon launch series/);
  assert.match(read("src/app/get-your-card/actions.ts"), /Choose your area of specialty/);
  const slider = read("src/components/marketing/hero-slider.tsx");
  assert.match(slider, /prefers-reduced-motion/);
  assert.match(slider, /onMouseEnter/);
  assert.match(slider, /onFocus/);
});

test("the Card preview shows a QR for the link it will get", () => {
  const card = read("src/app/get-your-card/page.tsx");
  assert.match(card, /qrSrc=\{`\/api\/marketing-qr\?d=/);
  const route = read("src/app/api/marketing-qr/route.ts");
  assert.match(route, /getGuestDraft\(draftId, await guestKeyHash\(\)\)/);
  assert.match(route, /private, no-store/);
  assert.doesNotMatch(read("src/components/marketing/temporary-card.tsx"), /standardQr: false/);
});
