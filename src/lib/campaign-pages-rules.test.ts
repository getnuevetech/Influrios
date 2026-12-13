import assert from "node:assert/strict";
import test from "node:test";

import {
  CAMPAIGN_PAGE_DEFAULTS,
  campaignPlanKeys,
  centsToDollarsInput,
  cleanHost,
  cleanHostList,
  dollarsToCents,
  effectiveCampaignPlan,
  hostIsBlocked,
  isCampaignPlanKey,
  parseCampaignSettings,
  parsePlanTableRow,
} from "./campaign-pages/rules";
import { EDITABLE_FEATURE_KEYS, getEntitlements, limitsToFeatureRows } from "./entitlements";
import { presentFeature } from "./plan-presentation";

test("settings start off, AI review, 15 minute target", () => {
  assert.deepEqual(parseCampaignSettings(null), CAMPAIGN_PAGE_DEFAULTS);
  assert.equal(CAMPAIGN_PAGE_DEFAULTS.enabled, false);
  assert.equal(CAMPAIGN_PAGE_DEFAULTS.approvalMode, "ai");
  assert.equal(CAMPAIGN_PAGE_DEFAULTS.reviewTargetMinutes, 15);
});

test("settings clamp numbers and fall back on blanks", () => {
  const s = parseCampaignSettings({
    enabled: "on",
    approvalMode: "manual",
    reviewTargetMinutes: "99999",
    extraMaxRunDays: "",
    extraAiCopy: "-4",
    imageRetentionDays: "abc",
    blockedHosts: "https://Bad.Example/path, *.spam.test bad.example nonsense",
  });
  assert.equal(s.enabled, true);
  assert.equal(s.approvalMode, "manual");
  assert.equal(s.reviewTargetMinutes, 1440);
  assert.equal(s.extraMaxRunDays, 30);
  assert.equal(s.extraAiCopy, 0);
  assert.equal(s.imageRetentionDays, 30);
  assert.deepEqual(s.blockedHosts, ["bad.example", "spam.test"]);
  assert.equal(parseCampaignSettings({ approvalMode: "other" }).approvalMode, "ai");
});

test("hosts are cleaned and subdomains are blocked", () => {
  assert.equal(cleanHost("HTTP://Shop.Example.com:8080/x?y"), "shop.example.com");
  assert.equal(cleanHost("localhost"), "");
  assert.deepEqual(cleanHostList(["a.test", "A.test"]), ["a.test"]);
  assert.equal(hostIsBlocked("www.bad.example", ["bad.example"]), true);
  assert.equal(hostIsBlocked("notbad.example", ["bad.example"]), false);
  assert.equal(hostIsBlocked("", []), true);
});

test("plan keys exist for both audiences and are editable", () => {
  for (const audience of ["creator", "business"] as const) {
    const keys = campaignPlanKeys(audience);
    for (const key of Object.values(keys)) assert.ok(isCampaignPlanKey(key), key);
  }
  const card = campaignPlanKeys("creator");
  const rowKeys = limitsToFeatureRows(getEntitlements("PRO")).map((row) => row.featureKey);
  for (const key of Object.values(card)) {
    assert.ok((EDITABLE_FEATURE_KEYS as readonly string[]).includes(key), key);
    assert.ok(rowKeys.includes(key), key);
  }
});

test("every plan launches with Campaign Pages off", () => {
  for (const tier of ["STARTER", "PLUS", "PRO"] as const) {
    const limits = getEntitlements(tier);
    assert.equal(limits.campaignPages, false, tier);
    assert.equal(limits.campaignPagesMax, 0, tier);
  }
});

test("a plan without pages gives no AI or extras", () => {
  const off = effectiveCampaignPlan({ enabled: false, max: 3, aiCopy: 10, aiImages: 5, extraPriceCents: 500 });
  assert.equal(off.available, false);
  assert.equal(off.aiCopy, 0);
  assert.equal(off.extraPriceCents, 0);
  const on = effectiveCampaignPlan({ enabled: true, max: 3, aiCopy: 10, aiImages: 5, extraPriceCents: 500 });
  assert.equal(on.available, true);
  assert.equal(on.aiImages, 5);
});

test("dollar prices become cents", () => {
  assert.equal(dollarsToCents("4.99"), 499);
  assert.equal(dollarsToCents("$12"), 1200);
  assert.equal(dollarsToCents("1,000"), 100000);
  assert.equal(dollarsToCents(""), 0);
  assert.equal(dollarsToCents("4.999"), null);
  assert.equal(dollarsToCents("free"), null);
  assert.equal(centsToDollarsInput(499), "4.99");
  assert.equal(centsToDollarsInput(500), "5");
  assert.equal(centsToDollarsInput(0), "");
});

test("plan table rows are checked", () => {
  const ok = parsePlanTableRow({ enabled: "on", max: "3", aiCopy: "20", aiImages: "", extraPrice: "4.99" });
  assert.deepEqual(ok, { ok: true, values: { enabled: true, max: 3, aiCopy: 20, aiImages: 0, extraPriceCents: 499 } });
  const noLimit = parsePlanTableRow({ enabled: "on", max: "0", aiCopy: "", aiImages: "", extraPrice: "" });
  assert.equal(noLimit.ok, false);
  const bad = parsePlanTableRow({ enabled: "", max: "2.5", aiCopy: "", aiImages: "", extraPrice: "" });
  assert.equal(bad.ok, false);
  const pricey = parsePlanTableRow({ enabled: "", max: "", aiCopy: "", aiImages: "", extraPrice: "20000" });
  assert.equal(pricey.ok, false);
});

test("the extra page price reads as dollars on plan pages", () => {
  const line = presentFeature("card.campaign_pages.extra_price_cents", { featureKey: "card.campaign_pages.extra_price_cents", enabled: true, limitInt: 499, valueText: null });
  assert.ok(line && /\$4\.99/.test(JSON.stringify(line)), JSON.stringify(line));
});
