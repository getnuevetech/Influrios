import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  audienceOf,
  buildGroups,
  canWorkTogether,
  groupKey,
  groupStatusAfterResponses,
  mergeProviderReport,
  opportunityReport,
  pairFit,
  selectGroups,
  type GroupMember,
} from "./pairing-groups";

function creator(slug: string, over: Partial<GroupMember> = {}): GroupMember {
  return {
    slug,
    displayName: `${slug[0]!.toUpperCase()}${slug.slice(1)} Example`,
    title: "Creator",
    bio: "",
    locationCity: "Lagos",
    locationCountry: "Nigeria",
    languages: ["English"],
    avatarColor: "#000",
    image: "",
    badge: "",
    statusLabel: "",
    planTier: "STARTER",
    specialties: [],
    socials: [{ platform: "INSTAGRAM", handle: `@${slug}`, url: "", followers: 10_000 }],
    openToCollab: true,
    ...over,
  } as GroupMember;
}

const fitness = creator("ada", { specialties: ["fitness"], title: "Fitness coach", offer: "workout programs", need: "nutrition content" });
const nutrition = creator("bola", {
  specialties: ["nutrition"],
  title: "Nutritionist",
  offer: "nutrition plans",
  need: "workout content",
  socials: [{ platform: "INSTAGRAM", handle: "@bola", url: "", followers: 40_000 }],
});
const tech = creator("chi", {
  specialties: ["tech"],
  title: "Gadget reviewer",
  offer: "smart wearables reviews",
  socials: [{ platform: "INSTAGRAM", handle: "@chi", url: "", followers: 20_000 }, { platform: "TIKTOK", handle: "@chi", url: "", followers: 5_000 }],
});
const faraway = creator("dan", { locationCountry: "Japan", locationCity: "Tokyo", languages: ["Japanese"], specialties: ["nutrition"] });

describe("influencer collaboration groups", () => {
  it("only groups influencers who share a country or a language", () => {
    assert.equal(canWorkTogether(fitness, nutrition), true);
    assert.equal(canWorkTogether(fitness, faraway), false);
    assert.equal(pairFit(fitness, faraway), null);
  });

  it("scores across the whole range instead of clustering high", () => {
    const strong = pairFit(fitness, nutrition);
    assert.ok(strong, "fitness and nutrition fit");
    assert.ok(strong.score > 0 && strong.score <= 100);
    const twin = pairFit(fitness, creator("eve", { specialties: ["fitness"], title: "Fitness coach" }));
    assert.ok(!twin || twin.score < strong.score, "two identical fields fit less than complementary ones");
  });

  it("adds a third member only when they fit both and bring a new field", () => {
    const groups = buildGroups([fitness, nutrition, tech, faraway], { minScore: 1, allowTrios: true });
    const trio = groups.find((group) => group.members.length === 3);
    assert.ok(trio, "fitness, nutrition and tech form a group of three");
    assert.equal(trio.pairScores.length, 3);
    assert.ok(trio.members.every((member) => member.slug !== "dan"));
    const pairsOnly = buildGroups([fitness, nutrition, tech], { minScore: 1, allowTrios: false });
    assert.ok(pairsOnly.every((group) => group.members.length === 2));
  });

  it("never re-suggests a known group and respects each influencer's open limit", () => {
    const groups = buildGroups([fitness, nutrition, tech], { minScore: 1, allowTrios: true });
    const known = new Set([groupKey(groups[0]!.members.map((member) => member.slug))]);
    const picked = selectGroups(groups, { maxPerInfluencer: 1, openCounts: new Map(), known });
    assert.ok(!picked.some((group) => known.has(groupKey(group.members.map((member) => member.slug)))));
    const seen = picked.flatMap((group) => group.members.map((member) => member.slug));
    assert.equal(new Set(seen).size, seen.length, "each influencer appears at most once");
  });

  it("connects only when every member is interested", () => {
    assert.equal(groupStatusAfterResponses(["interested", "interested", "interested"]), "connected");
    assert.equal(groupStatusAfterResponses(["interested", null, "interested"]), "notified");
    assert.equal(groupStatusAfterResponses(["interested", "not_now", null]), "declined");
  });

  it("builds a report from the profiles: combined audience, shares, benefits for each member, an estimate", () => {
    const report = opportunityReport([fitness, nutrition, tech]);
    assert.equal(report.combinedAudience, audienceOf(fitness) + audienceOf(nutrition) + audienceOf(tech));
    assert.equal(report.combinedAudience, 75_000);
    assert.equal(Object.values(report.audienceShares).reduce((sum, value) => sum + value, 0) >= 99, true);
    assert.equal(Object.keys(report.memberBenefits).length, 3);
    assert.ok(report.industries.includes("Health and wellness"));
    assert.ok(report.earningRange.low > 0 && report.earningRange.high > report.earningRange.low);
    assert.match(report.earningRange.basis, /estimate/);
  });

  it("takes words from the AI but never its numbers or unknown members", () => {
    const rules = opportunityReport([fitness, nutrition]);
    const merged = mergeProviderReport(
      rules,
      { summary: "Great pair.", contentIdeas: ["Meal-prep workouts"], memberBenefits: { ada: ["New audience"], intruder: ["x"] }, combinedAudience: 9_999_999 },
      ["ada", "bola"],
    );
    assert.equal(merged.summary, "Great pair.");
    assert.deepEqual(merged.contentIdeas, ["Meal-prep workouts"]);
    assert.deepEqual(merged.memberBenefits.ada, ["New audience"]);
    assert.equal(merged.memberBenefits.intruder, undefined);
    assert.equal(merged.combinedAudience, rules.combinedAudience);
    assert.equal(merged.source, "provider");
    assert.equal(mergeProviderReport(rules, "nonsense", ["ada"]).source, "rules");
  });
});
