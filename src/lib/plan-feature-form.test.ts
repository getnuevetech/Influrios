import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { BUSINESS_FEATURE_KEYS } from "@/lib/business-entitlements";
import { EDITABLE_FEATURE_KEYS, PLAN_LIMIT_MAX, PRICE_CENTS_MAX } from "@/lib/entitlements";
import {
  changedPlanFeatures,
  featureLimitMax,
  parsePlanFeatureForm,
  planFeatureField,
  planFeatureGroup,
} from "@/lib/plan-feature-form";

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(planFeatureField(key), value);
  return data;
}

describe("plan feature form", () => {
  it("reads checkboxes, numbers and levels the way the old per-feature saves wrote them", () => {
    const parsed = parsePlanFeatureForm(
      form({ "card.qr.enabled": "1", "card.social_links.max": "5", "card.contact.level": "full" }),
      ["card.qr.enabled", "card.qr.dynamic", "card.social_links.max", "card.contact.level"],
    );
    assert.deepEqual(parsed.errors, {});
    assert.deepEqual(parsed.values, [
      { featureKey: "card.qr.enabled", enabled: true, limitInt: null, valueText: null },
      { featureKey: "card.qr.dynamic", enabled: false, limitInt: null, valueText: null },
      { featureKey: "card.social_links.max", enabled: true, limitInt: 5, valueText: null },
      { featureKey: "card.contact.level", enabled: true, limitInt: null, valueText: "full" },
    ]);
  });

  it("reports every bad field at once, keyed by field name", () => {
    const parsed = parsePlanFeatureForm(
      form({
        "card.social_links.max": "",
        "card.specialties.max": "-1",
        "card.portfolio_items.max": "2.5",
        "card.shortlink.max": String(PLAN_LIMIT_MAX + 1),
        "card.contact.level": "everything",
      }),
      ["card.social_links.max", "card.specialties.max", "card.portfolio_items.max", "card.shortlink.max", "card.contact.level"],
    );
    assert.deepEqual(Object.keys(parsed.errors).sort(), [
      planFeatureField("card.contact.level"),
      planFeatureField("card.portfolio_items.max"),
      planFeatureField("card.shortlink.max"),
      planFeatureField("card.social_links.max"),
      planFeatureField("card.specialties.max"),
    ].sort());
    assert.match(parsed.errors[planFeatureField("card.shortlink.max")]!, /0 to 10,000/);
  });

  it("lets price keys go up to the price cap", () => {
    assert.equal(featureLimitMax("card.campaign_pages.extra_price_cents"), PRICE_CENTS_MAX);
    const parsed = parsePlanFeatureForm(form({ "card.campaign_pages.extra_price_cents": "50000" }), ["card.campaign_pages.extra_price_cents"]);
    assert.deepEqual(parsed.errors, {});
    assert.equal(parsed.values[0]?.limitInt, 50000);
  });

  it("writes only rows whose value changed, and nothing for an untouched missing row", () => {
    const keys = ["card.qr.enabled", "card.social_links.max", "card.portfolio_items.max", "card.contact.level", "card.analytics.level"];
    const parsed = parsePlanFeatureForm(
      form({ "card.qr.enabled": "1", "card.social_links.max": "3", "card.portfolio_items.max": "0", "card.contact.level": "limited", "card.analytics.level": "views" }),
      keys,
    );
    const saved = [
      { featureKey: "card.qr.enabled", enabled: true, limitInt: null, valueText: null },
      { featureKey: "card.social_links.max", enabled: true, limitInt: 1, valueText: null },
      { featureKey: "card.contact.level", enabled: true, limitInt: null, valueText: "limited" },
    ];
    // portfolio_items and analytics have no row and are left as shown (0 and the first option).
    assert.deepEqual(changedPlanFeatures(parsed.values, saved).map((item) => item.featureKey), ["card.social_links.max"]);
  });

  it("covers every influencer and business key, with Campaign Pages in its own group", () => {
    const all = [...EDITABLE_FEATURE_KEYS, ...BUSINESS_FEATURE_KEYS];
    const parsed = parsePlanFeatureForm(new FormData(), all);
    for (const key of all) {
      const known = parsed.values.some((item) => item.featureKey === key) || planFeatureField(key) in parsed.errors;
      assert.ok(known, key);
    }
    assert.equal(planFeatureGroup("card.campaign_pages.max"), "campaign_pages");
    assert.equal(planFeatureGroup("business.campaign_pages.enabled"), "campaign_pages");
    assert.equal(planFeatureGroup("card.qr.enabled"), "features");
  });

  it("names each table cell by plan and feature, and validates per plan", () => {
    assert.equal(planFeatureField("card.qr.enabled", "PLUS"), "plan:PLUS:feature:card.qr.enabled");
    const data = new FormData();
    data.set(planFeatureField("card.social_links.max", "PLUS"), "4");
    data.set(planFeatureField("card.social_links.max", "PRO"), "x");
    data.set(planFeatureField("card.qr.enabled", "PRO"), "1");
    const plus = parsePlanFeatureForm(data, ["card.social_links.max", "card.qr.enabled"], "PLUS");
    const pro = parsePlanFeatureForm(data, ["card.social_links.max", "card.qr.enabled"], "PRO");
    assert.deepEqual(plus.errors, {});
    assert.equal(plus.values.find((item) => item.featureKey === "card.qr.enabled")?.enabled, false);
    assert.deepEqual(Object.keys(pro.errors), [planFeatureField("card.social_links.max", "PRO")]);
    assert.equal(pro.values.find((item) => item.featureKey === "card.qr.enabled")?.enabled, true);
  });

  it("edits features for every plan in one table with one Save, and keeps the plan dialog to details", () => {
    const dialog = readFileSync("src/app/admin/plans/plans-features.tsx", "utf8");
    const table = readFileSync("src/app/admin/plans/plan-feature-table.tsx", "utf8");
    const actions = readFileSync("src/app/admin/plans/actions.ts", "utf8");
    for (const source of [dialog, table, actions]) assert.equal(source.includes("actionUpdatePlanFeature"), false);
    assert.equal((dialog.match(/Save plan/g) ?? []).length, 1);
    assert.equal(dialog.includes("planFeatureField"), false);
    assert.match(dialog, /<PlanFeatureTable /);
    assert.equal((table.match(/Save features/g) ?? []).length, 1);
    assert.match(table, /type="checkbox"\s+name=\{name\}/);
    assert.match(table, /planFeatureField\(feature\.key, plan\.code\)/);
    assert.match(actions, /export async function actionSavePlanFeatures/);
    assert.match(actions, /changedPlanFeatures/);
  });
});
