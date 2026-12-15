import assert from "node:assert/strict";
import test from "node:test";

import {
  CAMPAIGN_MESSAGE_DEFAULTS,
  CAMPAIGN_MESSAGE_KEYS,
  CAMPAIGN_MESSAGE_SPECS,
  checkCampaignMessages,
  parseCampaignMessages,
  renderCampaignMessage,
  storedCampaignMessages,
} from "@/lib/campaign-pages/messages";

const offer = { price: "$1", days: 30, drafts: 10, images: 5 };

test("default extra page wording fills in the admin numbers", () => {
  assert.equal(renderCampaignMessage(CAMPAIGN_MESSAGE_DEFAULTS.offerHeading, { max: 4 }), "You're using all 4 campaign pages on your plan.");
  assert.equal(renderCampaignMessage(CAMPAIGN_MESSAGE_DEFAULTS.offerHeading, { max: 1 }), "You're using the campaign page on your plan.");
  assert.equal(
    renderCampaignMessage(CAMPAIGN_MESSAGE_DEFAULTS.offerBody, offer),
    "Add one more page for $1. It can run up to 30 days and comes with 10 AI drafts plus 5 AI images. If review turns it down, you keep the page to use again.",
  );
  assert.equal(renderCampaignMessage(CAMPAIGN_MESSAGE_DEFAULTS.offerButton, offer), "Buy an extra page · $1");
});

test("parts in brackets drop out when their number is 0, and numbers change with the settings", () => {
  const body = CAMPAIGN_MESSAGE_DEFAULTS.offerBody;
  assert.equal(
    renderCampaignMessage(body, { ...offer, drafts: 0, images: 0, days: 7, price: "$4.99" }),
    "Add one more page for $4.99. It can run up to 7 days. If review turns it down, you keep the page to use again.",
  );
  assert.equal(
    renderCampaignMessage(body, { ...offer, drafts: 0, images: 1 }),
    "Add one more page for $1. It can run up to 30 days plus 1 AI image. If review turns it down, you keep the page to use again.",
  );
  assert.equal(renderCampaignMessage(body, { ...offer, drafts: 1, images: 0 }).includes("comes with 1 AI draft."), true);
});

test("admin wording replaces the default; blank goes back to the default", () => {
  const custom = parseCampaignMessages({ offerButton: "  Get page {max} now for {price} ", offerHeading: "" });
  assert.equal(custom.offerButton, "Get page {max} now for {price}");
  assert.equal(custom.offerHeading, CAMPAIGN_MESSAGE_DEFAULTS.offerHeading);
  assert.deepEqual(storedCampaignMessages(parseCampaignMessages({ offerButton: "Buy · {price}" })), { offerButton: "Buy · {price}" });
  assert.deepEqual(parseCampaignMessages(null), CAMPAIGN_MESSAGE_DEFAULTS);
});

test("a placeholder a message can't fill is refused", () => {
  const bad = checkCampaignMessages({ offerButton: "Buy for {price} with {drafts} drafts" });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.error, /\{drafts\}/);
  assert.equal(checkCampaignMessages({ offerBody: "Only {price}[, {images|# image|# images}]" }).ok, true);
});

test("every default uses only its own placeholders", () => {
  for (const key of CAMPAIGN_MESSAGE_KEYS) {
    assert.equal(checkCampaignMessages({ [key]: CAMPAIGN_MESSAGE_DEFAULTS[key] }).ok, true, key);
    assert.ok(CAMPAIGN_MESSAGE_DEFAULTS[key].length <= CAMPAIGN_MESSAGE_SPECS[key].max, key);
  }
});

test("no campaign page screen hardcodes the numbered sentences any more", async () => {
  const { readFileSync } = await import("node:fs");
  const screens = readFileSync("src/components/campaign-pages/screens.tsx", "utf8");
  const editor = readFileSync("src/components/campaign-pages/editor.tsx", "utf8");
  for (const phrase of ["Add one more page for", "campaign pages on your plan", "Buy an extra page", "usually takes about", "live or scheduled"]) {
    assert.equal(screens.includes(phrase), false, phrase);
  }
  for (const phrase of ["usually within", "left this month", "deleted after", "Buy an extra page"]) {
    assert.equal(editor.includes(phrase), false, phrase);
  }
});
