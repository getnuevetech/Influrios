import assert from "node:assert/strict";
import test from "node:test";

import { entryFromRow, parseFeeRate, planCountryPrices, pricingProducts, pricingRows, splitPriceColumn, type PriceEntry } from "./table";
import type { PriceRow } from "./quote";

const products = pricingProducts({
  plans: [
    { id: "p1", code: "pro", name: "Pro", amountCents: 2000, annualCents: 20000, keys: ["p1", "PRO"] },
    { id: "p0", code: "FREE", name: "Free", amountCents: 0, annualCents: null, keys: [] },
  ],
  campaignPageCents: 900,
  featured: [{ id: "wk", name: "One week", priceCents: 1500 }],
  mentorshipCents: 4900,
});

const blank = (column: string): PriceEntry => ({ column, base: "", extra1Method: "off", extra1Value: "", extra2Method: "off", extra2Value: "", showFee: false, showExtra1: true, showExtra2: true });

test("products: paid plan periods, add-ons, free plans left out", () => {
  assert.deepEqual(products.map((p) => p.column), ["plan:PRO|month", "plan:PRO|year", "campaign_page|once", "featured:wk|once", "mentorship|once"]);
  assert.equal(products[0].group, "Subscriptions");
  assert.equal(products[4].productPriceCents, 4900);
  assert.deepEqual(splitPriceColumn("featured:wk|once"), { productKey: "featured:wk", period: "once" });
  assert.equal(splitPriceColumn("x|weekly"), null);
});

test("save plan: parses money and percent, blank entries and missing products are removed", () => {
  const entries = [
    { ...blank("plan:PRO|month"), base: "$15.50", extra1Method: "percent", extra1Value: "2.5", showFee: true },
    { ...blank("mentorship|once"), extra2Method: "fixed", extra2Value: "1" },
    blank("campaign_page|once"),
    { ...blank("not-a-product|once"), base: "1" },
  ];
  const planned = planCountryPrices({ countryCode: "ph", entries, products, labels: {} });
  assert.ok(planned.ok);
  assert.equal(planned.countryCode, "PH");
  assert.deepEqual(planned.saves.map((s) => [s.productKey, s.basePriceCents, s.extra1Method, s.extra1Value, s.extra2Value, s.showFee]), [
    ["plan:PRO", 1550, "percent", 250, 0, true],
    ["mentorship", null, "off", 0, 100, false],
  ]);
  assert.deepEqual(planned.removes.map((r) => `${r.productKey}|${r.period}`).sort(), ["campaign_page|once", "featured:wk|once", "plan:PRO|year"]);
});

test("save plan: refuses bad input and unknown countries; empty list removes everything", () => {
  assert.equal(planCountryPrices({ countryCode: "PHL", entries: [], products, labels: {} }).ok, false);
  const bad = planCountryPrices({ countryCode: "PH", entries: [{ ...blank("plan:PRO|month"), base: "abc" }], products, labels: {} });
  assert.equal(bad.ok, false);
  const pct = planCountryPrices({ countryCode: "PH", entries: [{ ...blank("plan:PRO|month"), extra1Method: "percent", extra1Value: "101" }], products, labels: {} });
  assert.equal(pct.ok, false);
  const none = planCountryPrices({ countryCode: "*", entries: [], products, labels: {} });
  assert.ok(none.ok);
  assert.equal(none.removes.length, products.length);
});

test("rows: default row first; entry round-trips a saved row", () => {
  const row: PriceRow = { id: "a", countryCode: "PH", productKey: "plan:PRO", period: "month", basePriceCents: 1550, extra1Method: "percent", extra1Value: 250, extra2Method: "fixed", extra2Value: 100, showFee: true, showExtra1: false, showExtra2: true, version: 1 };
  const table = pricingRows([row, { ...row, id: "b", countryCode: "CA" }]);
  assert.deepEqual(table.map((r) => r.countryCode), ["*", "CA", "PH"]);
  const entry = entryFromRow("plan:PRO|month", row);
  assert.deepEqual([entry.base, entry.extra1Value, entry.extra2Value, entry.showExtra1], ["15.50", "2.5", "1.00", false]);
  const again = planCountryPrices({ countryCode: "PH", entries: [entry], products, labels: {} });
  assert.ok(again.ok);
  assert.deepEqual([again.saves[0].basePriceCents, again.saves[0].extra1Value, again.saves[0].extra2Value], [1550, 250, 100]);
});

test("fee rate form", () => {
  assert.deepEqual(parseFeeRate({ percent: "2.9", fixed: "0.30" }), { ok: true, percentBps: 290, fixedCents: 30 });
  assert.deepEqual(parseFeeRate({ percent: "", fixed: "" }), { ok: true, percentBps: 0, fixedCents: 0 });
  assert.equal(parseFeeRate({ percent: "x", fixed: "" }).ok, false);
});

test("each gateway's transaction fee is set inside that gateway's settings, not a separate section", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const gateways = readFileSync("src/app/admin/gateways/gateways-panel.tsx", "utf8");
  assert.match(gateways, /<GatewayFeeEditor/);
  assert.equal(existsSync("src/app/admin/payment-settings/gateway-fees-panel.tsx"), false);
  assert.equal(readFileSync("src/app/admin/payment-settings/page.tsx", "utf8").includes("GatewayFees"), false);
});
