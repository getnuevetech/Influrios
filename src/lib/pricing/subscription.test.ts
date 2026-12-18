import assert from "node:assert/strict";
import test from "node:test";

import { invoiceSplit } from "../stripe-subscription-money";
import { chargeTotalCents } from "../subscription-charges";
import { extrasCents, movedSubscriberTerms, operationsCents, pricingIsPlain, subscriptionFeeCents, subscriptionLines, subscriptionShares, type SubscriptionPricing } from "./subscription";

const pricing = (over: Partial<SubscriptionPricing> = {}): SubscriptionPricing => ({
  productKey: "plan:PRO",
  period: "month",
  countryCode: "PH",
  baseCents: 1_500,
  baseSource: "country",
  extras: [
    { key: "extra1", label: "Insurance", cents: 75, account: "OPERATIONS", shown: true },
    { key: "extra2", label: "Support", cents: 25, account: "SUBSCRIPTION", shown: false },
  ],
  feeRate: { gateway: "stripe", percentBps: 300, fixedCents: 30, version: 1 },
  showFee: true,
  ...over,
});

test("parts: extras, Operations share, fee on the amount with tax", () => {
  const p = pricing();
  assert.equal(extrasCents(p), 100);
  assert.equal(operationsCents(p), 75);
  assert.equal(subscriptionFeeCents(p, 1_792), Math.round(1_792 * 0.03) + 30);
  assert.equal(pricingIsPlain(p, 1_500), false);
  assert.equal(pricingIsPlain(pricing({ extras: [], feeRate: null }), 1_500), true);
  assert.equal(pricingIsPlain(pricing({ extras: [], feeRate: null }), 2_000), false, "a country price differs from the plan's own");
});

test("lines: hidden extra folds into the price; tax and a shown fee are their own lines; lines add up", () => {
  const p = pricing();
  const lines = subscriptionLines({ pricing: p, discountCents: 200, taxCents: 192, feeCents: 84 });
  assert.deepEqual(lines.map((l) => [l.key, l.amountCents]), [["base", 1_525], ["discount", -200], ["extra1", 75], ["tax", 192], ["fee", 84]]);
  assert.equal(lines.reduce((s, l) => s + l.amountCents, 0), 1_500 + 100 - 200 + 192 + 84);
  const hiddenFee = subscriptionLines({ pricing: pricing({ showFee: false }), discountCents: 0, taxCents: 0, feeCents: 84 });
  assert.equal(hiddenFee[0].amountCents, 1_525 + 84);
  assert.equal(hiddenFee.some((l) => l.key === "fee"), false);
});

test("shares: the fee stays, Operations extras move, the rest to Subscription; never more than paid", () => {
  assert.deepEqual(subscriptionShares({ netCents: 1_684, opsCents: 75, feeCents: 84 }), { subscriptionCents: 1_525, operationsCents: 75, feeCents: 84 });
  assert.deepEqual(subscriptionShares({ netCents: 50, opsCents: 75, feeCents: 30 }), { subscriptionCents: 0, operationsCents: 20, feeCents: 30 });
});

test("pay-link charges collect the fee on top of the price and tax", () => {
  assert.equal(chargeTotalCents({ amountCents: 1_600, taxCents: 192, feeCents: 84 }), 1_876);
  assert.equal(chargeTotalCents({ amountCents: 1_600, taxCents: 192 }), 1_792);
});

test("moving a subscriber keeps the tax rate and works out the new fee", () => {
  const next = movedSubscriberTerms({ amountCents: 2_000, taxCents: 240, pricing: pricing() });
  assert.deepEqual(next, { amountCents: 1_600, taxCents: 192, feeCents: Math.round(1_792 * 0.03) + 30, opsCents: 75 });
});

test("Stripe invoice split reads the Pricing parts kept on the subscription", () => {
  const invoice = {
    id: "in_1",
    status: "paid",
    amount_paid: 1_876,
    subscription: "sub_1",
    charge: "ch_1",
    total_tax_amounts: [{ amount: 192, tax_rate: "txr_1", inclusive: false, taxable_amount: 1_600 }],
    subscription_details: { metadata: { pricingFeeCents: "84", pricingOpsCents: "75" } },
  };
  const split = invoiceSplit(invoice);
  assert.ok(split);
  assert.deepEqual([split.taxCents, split.feeCents, split.operationsCents, split.netCents], [192, 84, 75, 1_525]);
  const plain = invoiceSplit({ ...invoice, amount_paid: 1_792, subscription_details: {} });
  assert.deepEqual([plain?.feeCents, plain?.operationsCents, plain?.netCents], [0, 0, 1_600]);
});
