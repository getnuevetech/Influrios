import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { brandNameFrom, brandPairings, draftBrief, parseBriefEdits, parseBriefInput, type BriefInput } from "./marketing/brief";
import { CHALLENGE_PURPOSES } from "./marketing/codes";
import { demoSeedSet, possibleCollaborations, type DemoProfile } from "./marketing/demo";
import { briefHeroSlides, campaignCard, demoBriefExamples, influencerPhotoFor, ownBriefHeroSlides } from "./marketing/examples";
import { categoryImageFor } from "./seed-data";

const demos: DemoProfile[] = demoSeedSet().map((row, index) => ({ ...row, id: `d${index}`, status: "active" }));

describe("business page input", () => {
  it("reads a brand name from a website or handle", () => {
    assert.equal(brandNameFrom("https://www.glowfield.com/shop"), "Glowfield");
    assert.equal(brandNameFrom("@kora_skin"), "Kora Skin");
  });
  it("needs website or handle, industry, location and goal; budget and timing are optional", () => {
    const ok = parseBriefInput({ website: "glowfield.com", specialty: "beauty", country: "United States", goal: "launch" });
    assert.ok(ok.ok);
    if (ok.ok) {
      assert.equal(ok.value.country, "US");
      assert.equal(ok.value.budgetMax, 0);
      assert.equal(ok.value.timing, "");
    }
    assert.equal(parseBriefInput({ website: "", specialty: "beauty", country: "US", goal: "launch" }).ok, false);
    assert.equal(parseBriefInput({ website: "glowfield.com", specialty: "x", country: "US", goal: "launch" }).ok, false);
    assert.equal(parseBriefInput({ website: "glowfield.com", specialty: "beauty", country: "US", goal: "world-domination" }).ok, false);
    const budget = parseBriefInput({ website: "glowfield.com", specialty: "beauty", country: "US", goal: "sales", budget: "500-2000" });
    assert.ok(budget.ok && budget.value.budgetMin === 500 && budget.value.budgetMax === 2000);
  });
});

describe("the brief", () => {
  const input: BriefInput = { website: "glowfield.com", brandName: "Glowfield", specialty: "beauty", country: "US", city: "Houston", goal: "visits", budgetMin: 0, budgetMax: 0, timing: "" };
  it("covers goal, market, fit, deliverables, timing, budget and open questions, keeping unknowns open", () => {
    const brief = draftBrief(input);
    for (const value of Object.values(brief)) assert.ok(value.length > 5);
    assert.match(brief.market, /Houston, United States/);
    assert.match(brief.budget, /^Open/);
    assert.match(brief.timing, /^Open/);
    assert.match(brief.openQuestions, /budget/);
  });
  it("takes edits as plain text and keeps a field the person left blank", () => {
    const brief = draftBrief(input);
    const next = parseBriefEdits({ title: "  Grand   opening ", goal: "" }, brief);
    assert.equal(next.title, "Grand opening");
    assert.equal(next.goal, brief.goal);
  });
});

describe("Your brand × influencer", () => {
  it("pairs the brand with demo influencers from the main engine, with an example fee", () => {
    const result = possibleCollaborations({ key: "b", kind: "business", displayName: "Glowfield", specialties: ["beauty"], country: "US", budgetMin: 500, budgetMax: 2000 }, demos, { limit: 6 });
    const cards = brandPairings("launch", result.influencers);
    assert.ok(cards.length >= 3);
    assert.equal(result.title, "Possible collaborations");
    for (const card of cards) {
      assert.match(card.pairing, /^Your brand × @.+_demo$/);
      assert.match(card.fee, /^Example fee/);
    }
  });
});

describe("business page stays in the marketing store", () => {
  const store = readFileSync("src/lib/marketing/brief-store.ts", "utf8");
  const actions = readFileSync("src/app/campaign-brief/actions.ts", "utf8");
  // Headline, subheading and button copy live in the admin-editable defaults.
  const page = (readFileSync("src/app/campaign-brief/page.tsx", "utf8") + readFileSync("src/app/campaign-brief/view.tsx", "utf8")) + readFileSync("src/lib/marketing/content.ts", "utf8");
  it("never writes workspace briefs, member tables or payments", () => {
    assert.doesNotMatch(store + actions, /prisma\.(user|creator|businessBrief|businessWorkspace|managedMatchRequest|shortLink|payment\w*)\.(create|update|upsert|delete)/);
  });
  it("queues one review request per brief and account, only with its switch on", () => {
    assert.match(readFileSync("prisma/schema.prisma", "utf8"), /@@unique\(\[draftId, accountId\]\)/);
    assert.match(store, /if \(!settings\.businessReviewEnabled\)/);
  });
  it("uses its own code purposes, its switch and the agreed copy", () => {
    assert.ok(CHALLENGE_PURPOSES.includes("brief_save") && CHALLENGE_PURPOSES.includes("brief_return"));
    assert.match(page, /if \(!settings\.businessIntakeEnabled\) notFound\(\)/);
    for (const text of ["Build your influencer campaign", "Build my campaign brief", "Example brief", "Review influencer fit", "Example shortlist", "Example profile", "Submit request", "Verify email", "Finish signup", "Maybe later", "Request introductions", "Request received for review", "Matches with real influencers open up as influencers join Influrios."]) {
      assert.ok(page.includes(text), text);
    }
    assert.match(page, /robots: \{ index: false, follow: false \}/);
  });
  it("lets the sweep remove unsaved briefs", () => {
    assert.match(readFileSync("src/lib/marketing/store.ts", "utf8"), /marketingBusinessDraft\.deleteMany\(\{ where: \{ accountId: null, expiresAt/);
  });
});

describe("business page hero photos", () => {
  it("pairs each example brief with a photo of its own field, never the salon default", () => {
    const briefs = demoBriefExamples(demos, 4);
    assert.ok(briefs.length >= 2);
    const salon = [{ image: "/marketing/brief-hero.jpg", alt: "A stylist working in a salon", tags: [] }];
    const slides = briefHeroSlides(briefs, salon);
    assert.equal(slides.length, briefs.length);
    briefs.forEach((brief, index) => assert.equal(slides[index].image, categoryImageFor(brief.specialty)));
    assert.equal(briefs[0].specialty, "tech");
  });
  it("uses an admin photo tagged with the brief's field", () => {
    const slides = briefHeroSlides(
      [{ specialty: "tech", title: "A: new tech launch" }, { specialty: "food", title: "B: new food launch" }],
      [{ image: "/uploads/phone.jpg", alt: "A phone unboxing", tags: ["Tech"] }],
    );
    assert.equal(slides[0].image, "/uploads/phone.jpg");
    assert.equal(slides[1].image, categoryImageFor("food"));
  });
});

describe("admin-made business page hero photos", () => {
  const briefs = [
    { specialty: "tech", title: "A: new tech launch" },
    { specialty: "food", title: "B: new food launch" },
  ];
  it("shows every one of the page's own photos, in order, untagged ones included", () => {
    const own = ownBriefHeroSlides(briefs, [
      { image: "/uploads/1.png", alt: "One", tags: [] },
      { image: "/uploads/2.png", alt: "Two", tags: [] },
      { image: "/uploads/3.png", alt: "Three", tags: [] },
    ]);
    assert.deepEqual(own.slides.map((slide) => slide.image), ["/uploads/1.png", "/uploads/2.png", "/uploads/3.png"]);
    assert.deepEqual(own.briefs.map((brief) => brief.specialty), ["tech", "food", "tech"]);
  });
  it("slides a tagged photo with a brief of its field", () => {
    const own = ownBriefHeroSlides(briefs, [
      { image: "/uploads/food.png", alt: "Market", tags: ["food"] },
      { image: "/uploads/other.png", alt: "Other", tags: [] },
    ]);
    assert.deepEqual(own.briefs.map((brief) => brief.specialty), ["food", "tech"]);
  });
  it("the page uses its own photos and form heading only for admin-made pages", () => {
    const view = readFileSync("src/app/campaign-brief/view.tsx", "utf8");
    assert.match(view, /if \(landing\.pageId\) \{\s*const own = ownBriefHeroSlides/);
    assert.match(view, /landing\.pageId \? <Headline headline=\{content\.headline\}/);
  });
});

describe("business page intro", () => {
  const page = (readFileSync("src/app/campaign-brief/page.tsx", "utf8") + readFileSync("src/app/campaign-brief/view.tsx", "utf8"));
  it("shows the intro first and opens the form on the same single-segment URL", () => {
    assert.match(page, /if \(showIntro\(params\)\) return <Intro landing=\{landing\} params=\{params\} \/>/);
    assert.match(page, /introFormHref\(landing\.path, params\)/);
    // The intro copy is editable in admin; its built-in text lives with the other page defaults.
    const content = readFileSync("src/lib/marketing/content.ts", "utf8");
    for (const text of ["From idea to introduction", "Build a brief", "Review influencer fit", "Request introductions", "Open a saved brief"]) {
      assert.ok(content.includes(text), text);
    }
  });
  it("pairs each intro photo with an influencer of the example campaign's field", () => {
    const briefs = demoBriefExamples(demos, 4);
    const slides = briefHeroSlides(briefs, [], influencerPhotoFor);
    briefs.forEach((brief, index) => assert.equal(slides[index].image, influencerPhotoFor(brief.specialty)));
    assert.equal(influencerPhotoFor("tech"), "/demo/creators/creator-jordan.jpg");
    assert.equal(influencerPhotoFor("food"), categoryImageFor("food"));
  });
  it("gives every example campaign a name and three tags", () => {
    assert.deepEqual(campaignCard({ specialty: "tech" }), { campaign: "Launch a new tech product", tags: ["Tech reviewers", "Short videos", "Product review"] });
    const other = campaignCard({ specialty: "pets" });
    assert.ok(other.campaign.length > 0 && other.tags.length === 3);
  });
});
