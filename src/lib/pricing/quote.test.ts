import assert from "node:assert/strict";
import test from "node:test";

import { prisma } from "../db";
import { DEFAULT_COUNTRY, extraAmount, gatewayFeeCents, pickPriceRow, productKeyFor, quotePrice, taxFamilyFor, type PriceRow, type PriceSettings } from "./quote";

const row = (over: Partial<PriceRow>): PriceRow => ({
  id: "r",
  countryCode: DEFAULT_COUNTRY,
  productKey: "plan:PRO",
  period: "month",
  basePriceCents: 2000,
  extra1Method: "off",
  extra1Value: 0,
  extra2Method: "off",
  extra2Value: 0,
  showFee: false,
  showExtra1: true,
  showExtra2: true,
  version: 1,
  ...over,
});

const settings: PriceSettings = {
  extra1Enabled: true,
  extra1Name: "Insurance",
  extra1Account: "OPERATIONS",
  extra2Enabled: false,
  extra2Name: "",
  extra2Account: "OPERATIONS",
};

const stripe = { gateway: "stripe", percentBps: 300, fixedCents: 30, version: 2 };
const tax12 = (cents: number) => ({ ok: true as const, taxCents: Math.round(cents * 0.12), reason: "12%" });

test("country row wins, then the default row, then the product's own price", () => {
  const rows = [row({ id: "d", basePriceCents: 2000 }), row({ id: "ph", countryCode: "PH", basePriceCents: 1500 }), row({ id: "ke", countryCode: "KE", basePriceCents: null })];
  assert.equal(pickPriceRow(rows, { countryCode: "ph", productKey: "plan:PRO", period: "month" }).row?.id, "ph");
  const ke = pickPriceRow(rows, { countryCode: "KE", productKey: "plan:PRO", period: "month" });
  assert.equal(ke.source, "default");
  assert.equal(ke.baseCents, 2000);
  assert.equal(ke.row?.id, "ke"); // the country's own extras and switches still apply
  assert.equal(pickPriceRow(rows, { countryCode: "PH", productKey: "plan:PRO", period: "year" }).source, "product");
  const q = quotePrice({ rows: [], settings, countryCode: "US", productKey: "mentorship", period: "once", productPriceCents: 4900, feeRate: null, tax: () => ({ ok: true, taxCents: 0, reason: "" }), baseAccount: "OPERATIONS" });
  assert.equal(q.ok && q.baseSource, "product");
  assert.equal(q.ok && q.totalCents, 4900);
});

test("no price anywhere is refused", () => {
  const q = quotePrice({ rows: [], settings, countryCode: "US", productKey: "plan:X", period: "month", feeRate: null, tax: tax12, baseAccount: "SUBSCRIPTION" });
  assert.equal(q.ok, false);
});

test("PH example: base 20, insurance 5% taxed like the base, 12% tax, fee 3% of total incl tax + 0.30", () => {
  const rows = [row({ countryCode: "PH", extra1Method: "percent", extra1Value: 500, showFee: true })];
  const q = quotePrice({ rows, settings, countryCode: "PH", productKey: "plan:PRO", period: "month", feeRate: stripe, tax: tax12, baseAccount: "SUBSCRIPTION" });
  assert.ok(q.ok);
  assert.equal(q.extra1Cents, 100);
  assert.equal(q.taxableCents, 2100);
  assert.equal(q.taxCents, 252);
  assert.equal(q.feeCents, Math.round(2352 * 0.03) + 30); // 71 + 30
  assert.equal(q.totalCents, 2352 + 101);
  assert.deepEqual(q.lines.map((l) => [l.key, l.amountCents]), [["base", 2000], ["extra1", 100], ["tax", 252], ["fee", 101]]);
  assert.deepEqual(q.elements.map((e) => [e.key, e.account]), [["base", "SUBSCRIPTION"], ["extra1", "OPERATIONS"], ["tax", "TAX"], ["fee", "GATEWAY"]]);
});

test("hidden extra and hidden fee fold into the price line; tax always shown; total unchanged", () => {
  const rows = [row({ extra1Method: "fixed", extra1Value: 150, showExtra1: false, showFee: false })];
  const q = quotePrice({ rows, settings, countryCode: "FR", productKey: "plan:PRO", period: "month", feeRate: stripe, tax: tax12, baseAccount: "SUBSCRIPTION" });
  assert.ok(q.ok);
  assert.deepEqual(q.lines.map((l) => l.key), ["base", "tax"]);
  assert.equal(q.lines[0].amountCents, 2000 + 150 + q.feeCents);
  assert.equal(q.lines.reduce((s, l) => s + l.amountCents, 0), q.totalCents);
  assert.equal(q.baseSource, "default");
});

test("extras stay off until admin enables and names them; discount lowers the taxable amount", () => {
  const rows = [row({ extra1Method: "fixed", extra1Value: 150, extra2Method: "fixed", extra2Value: 99 })];
  const off = { ...settings, extra1Name: " " };
  const q = quotePrice({ rows, settings: off, countryCode: "US", productKey: "plan:PRO", period: "month", discountCents: 500, feeRate: null, tax: tax12, baseAccount: "SUBSCRIPTION" });
  assert.ok(q.ok);
  assert.equal(q.extra1Cents + q.extra2Cents, 0);
  assert.equal(q.taxableCents, 1500);
  assert.equal(q.feeCents, 0);
  assert.equal(q.lines.reduce((s, l) => s + l.amountCents, 0), q.totalCents);
});

test("a broken tax rule stops the quote", () => {
  const q = quotePrice({ rows: [row({})], settings, countryCode: "US", productKey: "plan:PRO", period: "month", feeRate: stripe, tax: () => ({ ok: false, reason: "Conflict." }), baseAccount: "SUBSCRIPTION" });
  assert.deepEqual(q, { ok: false, reason: "Conflict." });
});

test("helpers", () => {
  assert.equal(extraAmount("percent", 250, 4000), 100);
  assert.equal(extraAmount("bogus", 250, 4000), 0);
  assert.equal(gatewayFeeCents(null, 1000), 0);
  assert.equal(gatewayFeeCents(stripe, 0), 0);
  assert.equal(productKeyFor({ kind: "plan", code: "pro" }), "plan:PRO");
  assert.equal(productKeyFor({ kind: "featured", packageId: "pkg1" }), "featured:pkg1");
  assert.equal(taxFamilyFor("plan:PRO"), "subscription");
  assert.equal(taxFamilyFor("featured:x"), "featured_placement");
  assert.equal(taxFamilyFor("mentorship"), "mentorship");
  assert.equal(taxFamilyFor("something_new"), "others");
});

test("mentorship price reads the Pricing table default row, then the country row", { skip: !process.env.DATABASE_URL }, async () => {
  const { mentorshipSessionCents } = await import("../mentorship");
  const { primaryFeeRate } = await import("./store");
  await prisma.countryPrice.upsert({
    where: { countryCode_productKey_period: { countryCode: "*", productKey: "mentorship", period: "once" } },
    create: { countryCode: "*", productKey: "mentorship", period: "once", basePriceCents: 4900 },
    update: {},
  });
  const before = await prisma.countryPrice.findUniqueOrThrow({ where: { countryCode_productKey_period: { countryCode: "*", productKey: "mentorship", period: "once" } } });
  try {
    assert.equal(await mentorshipSessionCents("NR"), before.basePriceCents);
    await prisma.countryPrice.create({ data: { countryCode: "NR", productKey: "mentorship", period: "once", basePriceCents: 2500 } });
    assert.equal(await mentorshipSessionCents("NR"), 2500);
    assert.equal(await mentorshipSessionCents("TV"), before.basePriceCents);
    // No fee rate saved for an unknown gateway family means no fee.
    const rate = await primaryFeeRate("NR", []);
    assert.equal(rate, null);
  } finally {
    await prisma.countryPrice.deleteMany({ where: { countryCode: "NR", productKey: "mentorship" } });
  }
});
