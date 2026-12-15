import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { WORDING_KEYS, WORDING_SPECS, checkWordingInput, mergeWording, wordingDefaults } from "@/lib/wording/catalog";
import { renderWording } from "@/lib/wording/render";
import { cardHighlights, highlightLine } from "@/lib/plan-presentation";
import { proposalDenialMessage } from "@/lib/collaborations";

test("every default uses only its own placeholders", () => {
  for (const key of WORDING_KEYS) {
    const spec = WORDING_SPECS[key];
    const checked = checkWordingInput(spec.area, { [key]: spec.default });
    assert.equal(checked.ok, true, key);
    assert.ok(spec.default.length <= spec.max, key);
  }
});

test("default wording reads as before", () => {
  const d = wordingDefaults();
  assert.equal(renderWording(d["business.briefs.full"], { limit: 1 }), "This plan allows 1 open campaign brief at once. Close one or upgrade from Billing & Plans.");
  assert.equal(renderWording(d["business.openings.full"], { limit: 4 }), "This plan allows 4 published requests a month. Upgrade from Billing & Plans for more.");
  assert.equal(renderWording(d["peer.usage"], { used: 1, limit: 2 }), "1 of 2 paired collaborations in use on your plan.");
  assert.equal(renderWording(d["card.specialties.full"], { limit: 1, upgrade: "" }), "This card includes 1 specialty.");
  assert.equal(renderWording(d["marketing.temporaryAccount"], { days: 90 }), "Your temporary account lasts 90 days.");
  assert.equal(highlightLine("card.social_links.max", { featureKey: "card.social_links.max", enabled: true, limitInt: 1, valueText: null }), "1 social link");
});

test("admin wording replaces the default everywhere it is used", () => {
  const wording = mergeWording([
    { key: "plan.card.social_links.max", text: "Up to {count} socials" },
    { key: "proposals.full", text: "Limit of {limit} proposals per {days} days reached.{upgrade}" },
    { key: "unknown.key", text: "ignored" },
    { key: "peer.full", text: "   " },
  ]);
  assert.equal(wording["unknown.key"], undefined);
  assert.equal(wording["peer.full"], WORDING_SPECS["peer.full"].default);
  const row = { featureKey: "card.social_links.max", enabled: true, limitInt: 5, valueText: null };
  assert.equal(highlightLine("card.social_links.max", row, { "card.social_links.max": wording["plan.card.social_links.max"] }), "Up to 5 socials");
  const lines = cardHighlights([{ name: "Plus", features: [row] }], 0, ["card.social_links.max"], 3, { "card.social_links.max": "Up to {count} socials" });
  assert.deepEqual(lines, ["Up to 5 socials"]);
  const denial = proposalDenialMessage({ ok: false, limit: 8, feature: "collaboration.proposals.max", upgradePlanLabel: null } as never, 30, wording["proposals.full"]);
  assert.equal(denial, "Limit of 8 proposals per 30 days reached.");
});

test("a placeholder a message can't fill is refused, and default text is not stored", () => {
  const bad = checkWordingInput("limits", { "peer.full": "Only {count} at once" });
  assert.equal(bad.ok, false);
  const same = checkWordingInput("limits", { "peer.full": WORDING_SPECS["peer.full"].default });
  assert.equal(same.ok && same.values["peer.full"], "");
});

test("no screen hardcodes the numbered sentences any more", () => {
  const files: Record<string, string[]> = {
    "src/lib/business.ts": ["Shortlist limit reached (", "open campaign ${", "Monthly inquiry limit reached ("],
    "src/lib/marketplace-listings.ts": ["published ${", "applications this month. Upgrade"],
    "src/lib/peer-collaboration.ts": ["paired ${"],
    "src/lib/claim.ts": ["This plan includes ${", "This card includes ${"],
    "src/app/collaboration/business/page.tsx": ["open campaign briefs`", "requests published this month`"],
    "src/app/collaboration/peer/new/page.tsx": ["paired collaborations in use"],
    "src/app/collaboration/propose/page.tsx": ["proposals left in the last"],
    "src/components/account/creator-opportunities.tsx": ["applications used this month"],
    "src/components/creator-profile/links-panel.tsx": ["This plan allows {campaignMax}", "on this plan are in use.`"],
    "src/app/collab-ideas/view.tsx": ["temporary account lasts {"],
    "src/app/get-your-card/view.tsx": ["temporary account lasts {"],
    "src/app/campaign-brief/view.tsx": ["We keep your brief for {"],
  };
  for (const [file, phrases] of Object.entries(files)) {
    const source = readFileSync(file, "utf8");
    for (const phrase of phrases) assert.equal(source.includes(phrase), false, `${file}: ${phrase}`);
  }
});
