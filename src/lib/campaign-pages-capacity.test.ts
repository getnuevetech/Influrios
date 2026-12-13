import assert from "node:assert/strict";
import test from "node:test";

import {
  campaignRoleAllows,
  canMove,
  cleanPageCode,
  decideSlot,
  ownerKeyFor,
  pageHoldsSlot,
  parseOwnerKey,
  refusal,
  REFUSAL_REASONS,
  statusAfterApproval,
  usageMonth,
  type SlotFacts,
} from "./campaign-pages/capacity";

const now = new Date("2026-12-14T12:00:00Z");
const base: SlotFacts = {
  featureOn: true,
  plan: { available: true, max: 2, extraPriceCents: 499 },
  role: "owner",
  usedPlanSlots: 0,
  availableCredits: 0,
};

test("owner keys keep influencers and workspaces apart", () => {
  assert.equal(ownerKeyFor("creator", "abc"), "u:abc");
  assert.equal(ownerKeyFor("business", "abc"), "w:abc");
  assert.deepEqual(parseOwnerKey("w:abc"), { type: "business", id: "abc" });
  assert.equal(parseOwnerKey("x:abc"), null);
});

test("owners and managers submit and buy, members only draft", () => {
  for (const action of ["view", "draft", "submit", "pause", "end", "buy"] as const) {
    assert.equal(campaignRoleAllows("owner", action), true);
    assert.equal(campaignRoleAllows("manager", action), true);
  }
  assert.equal(campaignRoleAllows("member", "draft"), true);
  assert.equal(campaignRoleAllows("member", "view"), true);
  assert.equal(campaignRoleAllows("member", "submit"), false);
  assert.equal(campaignRoleAllows("member", "buy"), false);
  assert.equal(campaignRoleAllows(null, "view"), false);
});

test("in review, scheduled and live hold a slot until their end date", () => {
  const future = new Date("2026-12-20T00:00:00Z");
  const past = new Date("2026-12-01T00:00:00Z");
  for (const status of ["in_review", "scheduled", "live"]) {
    assert.equal(pageHoldsSlot({ status, endsAt: future }, now), true, status);
    assert.equal(pageHoldsSlot({ status, endsAt: null }, now), true, status);
    assert.equal(pageHoldsSlot({ status, endsAt: past }, now), false, status);
  }
  for (const status of ["draft", "paused", "ended", "archived"]) {
    assert.equal(pageHoldsSlot({ status, endsAt: future }, now), false, status);
  }
});

test("slot decisions follow switch, role, plan, limit and credits", () => {
  assert.deepEqual(decideSlot(base), { ok: true, use: "plan" });
  const off = decideSlot({ ...base, featureOn: false });
  assert.equal(!off.ok && off.refusal.reason, "feature_off");
  const member = decideSlot({ ...base, role: "member" });
  assert.equal(!member.ok && member.refusal.reason, "not_permitted");
  const noPlan = decideSlot({ ...base, plan: { available: false, max: 0, extraPriceCents: 0 } });
  assert.equal(!noPlan.ok && noPlan.refusal.reason, "no_feature");
  const full = decideSlot({ ...base, usedPlanSlots: 2 });
  assert.ok(!full.ok);
  if (!full.ok) {
    assert.equal(full.refusal.reason, "limit_reached");
    assert.equal(full.refusal.action, "buy_extra");
    assert.match(full.refusal.message, /2 of 2/);
    assert.match(full.refusal.message, /\$4\.99/);
  }
  assert.deepEqual(decideSlot({ ...base, usedPlanSlots: 2, availableCredits: 1 }), { ok: true, use: "credit" });
  const noExtras = decideSlot({ ...base, usedPlanSlots: 2, plan: { available: true, max: 2, extraPriceCents: 0 } });
  assert.equal(!noExtras.ok && noExtras.refusal.action, "upgrade");
});

test("after a downgrade running pages stay, new ones wait", () => {
  const over = decideSlot({ ...base, plan: { available: true, max: 1, extraPriceCents: 0 }, usedPlanSlots: 3 });
  assert.equal(!over.ok && over.refusal.reason, "over_limit_after_downgrade");
  assert.deepEqual(decideSlot({ ...base, plan: { available: true, max: 1, extraPriceCents: 0 }, usedPlanSlots: 3, availableCredits: 1 }), {
    ok: true,
    use: "credit",
  });
});

test("every refusal has a message", () => {
  for (const reason of REFUSAL_REASONS) assert.ok(refusal(reason).message.length > 10, reason);
});

test("status moves", () => {
  assert.equal(canMove("draft", "in_review"), true);
  assert.equal(canMove("in_review", "draft"), true);
  assert.equal(canMove("live", "in_review"), false);
  assert.equal(canMove("ended", "live"), false);
  assert.equal(canMove("archived", "draft"), false);
  assert.equal(canMove("nonsense", "draft"), false);
});

test("approval goes live once the start has come", () => {
  assert.equal(statusAfterApproval(null, now), "live");
  assert.equal(statusAfterApproval(new Date("2026-12-14T11:00:00Z"), now), "live");
  assert.equal(statusAfterApproval(new Date("2026-12-15T00:00:00Z"), now), "scheduled");
});

test("page codes and usage months", () => {
  assert.equal(cleanPageCode(" Salon-Launch "), "salon-launch");
  assert.equal(cleanPageCode("ab"), null);
  assert.equal(cleanPageCode("-bad"), null);
  assert.equal(cleanPageCode("bad--dash"), null);
  assert.equal(cleanPageCode("has space"), null);
  assert.equal(usageMonth(now), "2026-12");
});
