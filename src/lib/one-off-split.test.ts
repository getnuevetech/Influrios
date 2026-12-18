import assert from "node:assert/strict";
import test from "node:test";

import { splitPaidAmount } from "./one-off-split";

test("splits what was paid into base, extras, tax and the passed-on fee", () => {
  assert.deepEqual(splitPaidAmount({ amountCents: 1_333, taxCents: 132, extraCents: 100, feeCents: 101 }), { taxCents: 132, feeCents: 101, extraCents: 100, baseCents: 1_000 });
  assert.deepEqual(splitPaidAmount({ amountCents: 1_120, taxCents: 120 }), { taxCents: 120, feeCents: 0, extraCents: 0, baseCents: 1_000 });
});

test("parts never add up to more than was paid", () => {
  assert.deepEqual(splitPaidAmount({ amountCents: 100, taxCents: 80, extraCents: 50, feeCents: 50 }), { taxCents: 80, feeCents: 20, extraCents: 0, baseCents: 0 });
  assert.deepEqual(splitPaidAmount({ amountCents: -5, taxCents: 10 }), { taxCents: 0, feeCents: 0, extraCents: 0, baseCents: 0 });
});
