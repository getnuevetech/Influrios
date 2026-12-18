import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calculateCountryTax,
  countryTaxMatrix,
  inheritedCell,
  planCountryTaxBatch,
  type CountryTaxRule,
} from "@/lib/country-tax";

function rule(partial: Partial<CountryTaxRule> & Pick<CountryTaxRule, "countryCode" | "family" | "method">): CountryTaxRule & { linkedIds: string[] } {
  return {
    id: partial.id ?? `${partial.countryCode}-${partial.family}-${partial.chargeId ?? "all"}`,
    version: 1,
    countryCode: partial.countryCode,
    family: partial.family,
    chargeId: partial.chargeId ?? "",
    chargeLabel: partial.chargeLabel ?? partial.family,
    method: partial.method,
    ratePercent: partial.ratePercent ?? null,
    inclusive: partial.inclusive ?? false,
    effective: partial.effective ?? true,
    conflict: false,
    linkedIds: partial.chargeId ? [partial.chargeId] : [],
  };
}

const plans = [
  { id: "plan_starter", name: "Starter", keys: ["plan_starter", "STARTER"] },
  { id: "plan_pro", name: "Pro", keys: ["plan_pro", "PRO"] },
];
const fees = [{ id: "fee_setup", label: "Setup fee", purpose: "other" }];

const usRules = [
  rule({ id: "us_all", countryCode: "US", family: "subscription", method: "percentage", ratePercent: 5 }),
  rule({ id: "us_pro", countryCode: "US", family: "subscription", chargeId: "plan_pro", method: "percentage", ratePercent: 7.25 }),
  rule({ id: "us_svc", countryCode: "US", family: "influencer_service", method: "percentage", ratePercent: 5 }),
  rule({ id: "us_biz", countryCode: "US", family: "business_fee", method: "percentage", ratePercent: 5 }),
];
const gbRules = [rule({ id: "gb_all", countryCode: "GB", family: "subscription", method: "location" })];

describe("country tax table", () => {
  it("puts each country on a row and each product in its own column", () => {
    const matrix = countryTaxMatrix({ rules: [...usRules, ...gbRules], plans, fees });
    assert.deepEqual(matrix.columns.map((column) => column.label), [
      "All subscription plans", "Starter", "Pro", "Influencer service", "Business collaboration fee", "Influencer collaboration fee",
      "Extra campaign page", "Featured placement", "Paid mentorship", "Setup fee", "Others (any other product)",
    ]);
    assert.deepEqual(matrix.rows.map((row) => row.countryCode), ["GB", "US"]);
    const us = matrix.rows.find((row) => row.countryCode === "US");
    assert.equal(us?.cells["family:subscription"]?.ratePercent, 5);
    assert.equal(us?.cells["subscription:plan_pro"]?.ratePercent, 7.25);
    assert.equal(us?.cells["subscription:plan_starter"], undefined);
    assert.equal(inheritedCell(us, "subscription:plan_starter")?.ratePercent, 5);
    assert.equal(inheritedCell(us, "subscription:plan_pro"), null);
    assert.equal(inheritedCell(us, "family:influencer_fee"), null);
  });

  it("maps a plan rule saved by plan code to that plan's column", () => {
    const byCode = { ...rule({ id: "old", countryCode: "US", family: "subscription", chargeId: "STARTER", method: "percentage", ratePercent: 3 }), linkedIds: ["STARTER"] };
    const matrix = countryTaxMatrix({ rules: [byCode], plans, fees });
    assert.equal(matrix.rows[0].cells["subscription:plan_starter"]?.id, "old");
  });

  it("marks two rules in one cell and removes the extra when the country is saved", () => {
    const twin = rule({ id: "us_all_2", countryCode: "US", family: "subscription", method: "percentage", ratePercent: 6 });
    const matrix = countryTaxMatrix({ rules: [...usRules, twin], plans, fees });
    const us = matrix.rows.find((row) => row.countryCode === "US");
    assert.equal(us?.cells["family:subscription"]?.conflict, true);
    const planned = planCountryTaxBatch({
      countryCode: "US",
      row: us,
      plans,
      fees,
      entries: [
        { column: "family:subscription", method: "percentage", ratePercent: "5" },
        { column: "subscription:plan_pro", method: "percentage", ratePercent: "7.25" },
        { column: "family:influencer_service", method: "percentage", ratePercent: "5" },
        { column: "family:business_fee", method: "percentage", ratePercent: "5" },
      ],
    });
    assert.equal(planned.ok, true);
    if (!planned.ok) return;
    assert.deepEqual(planned.removes, ["us_all_2"]);
    assert.deepEqual(planned.saves.map((save) => save.policyId), ["us_all"]);
  });

  it("adds a country with several products, each with its own rate", () => {
    const planned = planCountryTaxBatch({
      countryCode: "PH",
      row: undefined,
      plans,
      fees,
      entries: [
        { column: "family:subscription", method: "percentage", ratePercent: "12" },
        { column: "subscription:plan_pro", method: "percentage", ratePercent: "10" },
        { column: "family:business_fee", method: "percentage", ratePercent: "0" },
        { column: "family:influencer_fee", method: "location", ratePercent: "" },
        { column: "other:fee_setup", method: "percentage", ratePercent: "12" },
      ],
    });
    assert.equal(planned.ok, true);
    if (!planned.ok) return;
    assert.equal(planned.saves.length, 5);
    assert.deepEqual(planned.removes, []);
    assert.deepEqual(planned.saves.map((save) => [save.family, save.chargeId, save.method, save.ratePercent]), [
      ["subscription", "", "percentage", "12"],
      ["subscription", "plan_pro", "percentage", "10"],
      ["business_fee", "", "percentage", "0"],
      ["influencer_fee", "", "location", ""],
      ["other", "fee_setup", "percentage", "12"],
    ]);
    assert.ok(planned.saves.every((save) => save.policyId === ""));
  });

  it("edits one rate, deletes one product, and leaves the rest untouched", () => {
    const matrix = countryTaxMatrix({ rules: usRules, plans, fees });
    const us = matrix.rows.find((row) => row.countryCode === "US");
    const planned = planCountryTaxBatch({
      countryCode: "US",
      row: us,
      plans,
      fees,
      entries: [
        { column: "family:subscription", method: "percentage", ratePercent: "5" },
        { column: "subscription:plan_pro", method: "percentage", ratePercent: "8" },
        { column: "family:influencer_service", method: "percentage", ratePercent: "5" },
      ],
    });
    assert.equal(planned.ok, true);
    if (!planned.ok) return;
    assert.deepEqual(planned.saves.map((save) => [save.policyId, save.ratePercent]), [["us_pro", "8"]]);
    assert.deepEqual(planned.removes, ["us_biz"]);
    assert.equal(planned.unchanged, 2);
  });

  it("deletes the whole country when nothing is ticked", () => {
    const matrix = countryTaxMatrix({ rules: usRules, plans, fees });
    const us = matrix.rows.find((row) => row.countryCode === "US");
    const planned = planCountryTaxBatch({ countryCode: "US", row: us, plans, fees, entries: [] });
    assert.equal(planned.ok, true);
    if (planned.ok) assert.deepEqual([...planned.removes].sort(), ["us_all", "us_biz", "us_pro", "us_svc"]);
    const empty = planCountryTaxBatch({ countryCode: "FR", row: undefined, plans, fees, entries: [] });
    assert.equal(empty.ok, false);
  });

  it("checks every rate before anything is saved", () => {
    const planned = planCountryTaxBatch({
      countryCode: "PH",
      row: undefined,
      plans,
      fees,
      entries: [
        { column: "family:subscription", method: "percentage", ratePercent: "12" },
        { column: "family:business_fee", method: "percentage", ratePercent: "" },
      ],
    });
    assert.equal(planned.ok, false);
    if (!planned.ok) assert.match(planned.error, /^Business collaboration fee: /);
    assert.equal(planCountryTaxBatch({ countryCode: "", row: undefined, plans, fees, entries: [{ column: "family:subscription", method: "location", ratePercent: "" }] }).ok, false);
  });

  it("keeps checkout tax the same: a plan cell beats All plans, other plans use All plans", () => {
    const pro = calculateCountryTax({ rules: usRules, chargeId: "plan_pro", family: "subscription", countryCode: "US", baseCents: 10_000, currency: "USD", at: "2026-12-16T00:00:00.000Z" });
    const starter = calculateCountryTax({ rules: usRules, chargeId: "plan_starter", family: "subscription", countryCode: "US", baseCents: 10_000, currency: "USD", at: "2026-12-16T00:00:00.000Z" });
    assert.equal(pro.taxCents, 725);
    assert.equal(starter.taxCents, 500);
  });
});

describe("Others fallback and one-off products", () => {
  const at = "2026-12-16T00:00:00.000Z";
  const others = rule({ id: "ph_others", countryCode: "PH", family: "others", method: "percentage", ratePercent: 12 });
  const featured = rule({ id: "ph_feat", countryCode: "PH", family: "featured_placement", method: "percentage", ratePercent: 5 });

  it("a product with its own rate uses it; one without uses the country's Others rate", () => {
    const own = calculateCountryTax({ rules: [others, featured], chargeId: "", family: "featured_placement", countryCode: "PH", baseCents: 10_000, currency: "USD", at });
    const fallback = calculateCountryTax({ rules: [others, featured], chargeId: "", family: "campaign_page", countryCode: "PH", baseCents: 10_000, currency: "USD", at });
    const subscription = calculateCountryTax({ rules: [others], chargeId: "plan_pro", family: "subscription", countryCode: "PH", baseCents: 10_000, currency: "USD", at });
    assert.equal(own.taxCents, 500);
    assert.equal(fallback.taxCents, 1_200);
    assert.equal(fallback.ruleId, "ph_others");
    assert.equal(subscription.taxCents, 1_200);
  });

  it("a country with neither a product rate nor Others has no rule", () => {
    const none = calculateCountryTax({ rules: [others], chargeId: "", family: "mentorship", countryCode: "US", baseCents: 10_000, currency: "USD", at });
    assert.equal(none.ok, false);
    assert.equal(none.status, "missing_rule");
  });

  it("one-off charges add no tax when the country has no rate, and stop on a broken rule", async () => {
    const { oneOffTaxFrom } = await import("@/lib/one-off-payments");
    const none = calculateCountryTax({ rules: [], chargeId: "", family: "mentorship", countryCode: "US", baseCents: 4_900, currency: "USD", at });
    assert.deepEqual(oneOffTaxFrom(none, "US"), { ok: true, taxCents: 0, reason: "No tax rate for this country.", countryCode: "US" });
    const taxed = calculateCountryTax({ rules: [others], chargeId: "", family: "mentorship", countryCode: "PH", baseCents: 4_900, currency: "USD", at });
    const result = oneOffTaxFrom(taxed, "PH");
    assert.equal(result.ok && result.taxCents, 588);
    const twin = rule({ id: "ph_others_2", countryCode: "PH", family: "others", method: "percentage", ratePercent: 10 });
    const conflict = calculateCountryTax({ rules: [others, twin], chargeId: "", family: "mentorship", countryCode: "PH", baseCents: 4_900, currency: "USD", at });
    assert.equal(oneOffTaxFrom(conflict, "PH").ok, false);
  });

  it("shows the add-on and Others columns in the table", () => {
    const matrix = countryTaxMatrix({ rules: [others, featured], plans, fees });
    const ph = matrix.rows.find((row) => row.countryCode === "PH");
    assert.equal(ph?.cells["family:others"]?.ratePercent, 12);
    assert.equal(ph?.cells["family:featured_placement"]?.ratePercent, 5);
    assert.equal(matrix.columns.at(-1)?.key, "family:others");
  });
});
