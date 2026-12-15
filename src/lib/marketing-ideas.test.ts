import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { CHALLENGE_PURPOSES } from "./marketing/codes";
import { demoAsMember, demoSeedSet, possibleCollaborations, visitorAsMember, type DemoProfile } from "./marketing/demo";
import { ideaCards, orderByIds, parseIdeasInput, PARTNERS_PER_KIND, type IdeasInput } from "./marketing/ideas";
import { opportunityReport } from "./pairing-groups";

const demos: DemoProfile[] = demoSeedSet().map((row, index) => ({ ...row, id: `d${index}`, status: "active" }));
const input: IdeasInput = { platform: "INSTAGRAM", handle: "amara", specialty: "beauty", country: "NG", city: "Lagos" };
const visitor = {
  key: "v",
  kind: "influencer" as const,
  displayName: "@amara",
  specialties: ["beauty"],
  country: "NG",
  city: "Lagos",
  socials: [{ platform: "INSTAGRAM" as const, followers: 0 }],
};

describe("influencer page input", () => {
  it("needs platform, handle, specialty and country; city is optional", () => {
    const ok = parseIdeasInput({ platform: "instagram", handle: "@amara.glow", specialty: "beauty", country: "Nigeria" });
    assert.ok(ok.ok);
    if (ok.ok) assert.deepEqual(ok.value, { platform: "INSTAGRAM", handle: "amara.glow", specialty: "beauty", country: "NG", city: "" });
    assert.equal(parseIdeasInput({ handle: "amara", specialty: "beauty", country: "NG" }).ok, false);
    assert.equal(parseIdeasInput({ platform: "TIKTOK", handle: "a", specialty: "beauty", country: "NG" }).ok, false);
    assert.equal(parseIdeasInput({ platform: "TIKTOK", handle: "amara", specialty: "not-a-field", country: "NG" }).ok, false);
    assert.equal(parseIdeasInput({ platform: "TIKTOK", handle: "amara", specialty: "beauty", country: "Atlantis" }).ok, false);
  });
  it("takes a pasted profile link", () => {
    const parsed = parseIdeasInput({ platform: "TIKTOK", handle: "https://www.tiktok.com/@amara", specialty: "beauty", country: "NG" });
    assert.ok(parsed.ok && parsed.value.handle === "amara");
  });
});

describe("idea cards", () => {
  const result = possibleCollaborations(visitor, demos, { limit: PARTNERS_PER_KIND });
  it("puts the visitor at the centre of three brand deals and three creator collabs", () => {
    const cards = ideaCards(input, result);
    assert.equal(cards.length, 6);
    assert.ok(cards.slice(0, 3).every((card) => card.partner.kind === "business" && card.pairing.startsWith("You × ")));
    assert.ok(cards.slice(3).every((card) => card.partner.kind === "influencer" && card.pairing.startsWith("You × @") && card.pairing.endsWith("_demo")));
    for (const card of cards) {
      assert.ok(card.title && card.idea && card.timeline);
      assert.ok(card.deliverables.length >= 3);
      assert.match(card.budget, /Example|brand deals/);
    }
  });
  it("uses the main engine's report for the top creator pairing", () => {
    const report = { ...opportunityReport([visitorAsMember(visitor), demoAsMember(demos[0]!)]), contentIdeas: ["A joint glow-up challenge"], whyCollaborate: ["Both audiences grow"] };
    const cards = ideaCards(input, result, report);
    assert.equal(cards[3]!.idea, "A joint glow-up challenge");
    assert.ok(cards[3]!.why.includes("Both audiences grow"));
    assert.notEqual(cards[4]!.idea, "A joint glow-up challenge");
  });
  it("is never empty while demos are on, and shows nothing invented when they are off", () => {
    assert.equal(ideaCards(input, possibleCollaborations(visitor, [], {})).length, 0);
  });
  it("keeps the first-shown partners and order on reload", () => {
    const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
    assert.deepEqual(orderByIds(rows, ["c", "a"]).map((row) => row.id), ["c", "a"]);
    assert.deepEqual(orderByIds(rows, []).map((row) => row.id), ["a", "b", "c"]);
  });
});

describe("influencer page stays in the marketing store", () => {
  const store = readFileSync("src/lib/marketing/ideas-store.ts", "utf8");
  const page = (readFileSync("src/app/collab-ideas/page.tsx", "utf8") + readFileSync("src/app/collab-ideas/view.tsx", "utf8")) + readFileSync("src/lib/marketing/content.ts", "utf8"); // copy defaults live in content.ts
  const actions = readFileSync("src/app/collab-ideas/actions.ts", "utf8");
  it("never writes member tables or pairings", () => {
    assert.doesNotMatch(store + actions, /prisma\.(user|creator|influencerPairing|shortLink|influenceCard)\.(create|update|upsert|delete)/);
    assert.doesNotMatch(store, /marketingCard\.create/);
  });
  it("uses its own code purposes", () => {
    assert.ok(CHALLENGE_PURPOSES.includes("ideas_save"));
    assert.ok(CHALLENGE_PURPOSES.includes("ideas_return"));
  });
  it("is hidden while its switch is off, and shows results under Possible collaborations with no badge", () => {
    assert.match(page, /if \(!settings\.influencerIntakeEnabled\) notFound\(\)/);
    assert.match(page, /\{result\.title\}/);
    assert.match(page, /\{result\.line\}/);
    assert.doesNotMatch(page, />\s*Demo\s*</);
    assert.doesNotMatch(page, /verified/i);
  });
  it("keeps results private and lets the sweep remove unsaved ones", () => {
    assert.match(page, /robots: \{ index: false, follow: false \}/);
    assert.match(readFileSync("src/lib/marketing/store.ts", "utf8"), /marketingInfluencerIntake\.deleteMany\(\{ where: \{ accountId: null, expiresAt/);
  });
  it("uses the agreed labels", () => {
    for (const label of ["Find your next collaborator", "Find collaboration ideas", "Save my ideas", "Verify email", "Finish signup", "Maybe later", "Create my Card", "Make this real"]) {
      assert.ok(page.includes(label), label);
    }
  });
});
