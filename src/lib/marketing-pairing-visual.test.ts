import assert from "node:assert/strict";
import { test } from "node:test";
import { compactCount, deliverableTile, deliverableTiles, timelineSegments, timelineWeeks, whyBadges } from "@/lib/marketing/pairing-visual";

test("pairing visuals: deliverables become icon tiles with counts and short labels", () => {
  assert.deepEqual(deliverableTile("3 stories with your link"), { icon: "story", count: "3", label: "Stories" });
  assert.deepEqual(deliverableTile("30 days of usage rights"), { icon: "rights", count: "30d", label: "Usage rights" });
  assert.deepEqual(deliverableTile("A discount code for your audience"), { icon: "code", count: "1", label: "Discount code" });
  assert.deepEqual(deliverableTile("Cross-posted on both accounts"), { icon: "post", count: "All", label: "Cross-posted" });
  assert.deepEqual(deliverableTile("3 short videos, one filmed in each country"), { icon: "reel", count: "3", label: "Short videos" });
  assert.equal(deliverableTiles(["a", "b", "c", "d"]).length, 3);
});

test("pairing visuals: timeline text becomes weeks and a plan-create-post strip", () => {
  assert.equal(timelineWeeks("About 6 weeks, including the 30 days"), 6);
  assert.equal(timelineWeeks("2 to 3 weeks"), 3);
  assert.equal(timelineWeeks("Open: to be agreed."), 4);
  assert.deepEqual(timelineSegments(4), [
    { label: "Plan", weeks: 1 },
    { label: "Create", weeks: 2 },
    { label: "Post", weeks: 1 },
  ]);
  assert.equal(timelineSegments(2).length, 2);
  assert.equal(timelineSegments(6).reduce((sum, segment) => sum + segment.weeks, 0), 6);
});

test("pairing visuals: engine reasons become at most three short badges", () => {
  const badges = whyBadges(["Complementary specialties: Fitness ↔ Nutrition", "Shared platform presence for joint distribution", "Same city: Houston", "Likely fee fits the budget"]);
  assert.deepEqual(badges.map((badge) => badge.text), ["Fitness × Nutrition", "Shared platform", "Houston"]);
  assert.deepEqual(whyBadges(["Same field: Beauty", "Shared language for the campaign"]).map((badge) => badge.icon), ["spark", "chat"]);
});

test("pairing visuals: compact counts", () => {
  assert.equal(compactCount(48200), "48K");
  assert.equal(compactCount(1250000), "1.3M");
  assert.equal(compactCount(900), "900");
});
