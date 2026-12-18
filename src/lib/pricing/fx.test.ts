import assert from "node:assert/strict";
import test from "node:test";

import { prisma } from "../db";
import { localAmountLabel, localEstimate, parseFxFeed, usdRates } from "./fx";

const feed = { result: "success", base_code: "USD", time_last_update_utc: "Fri, 18 Dec 2026 00:00:01 +0000", rates: { USD: 1, NGN: 1560, XAF: 600.5, bad: 3, EUR: -1 } };

test("reads the USD feed and drops bad rows", () => {
  const parsed = parseFxFeed(feed);
  assert.deepEqual(parsed?.rates, { USD: 1, NGN: 1560, XAF: 600.5 });
  assert.equal(parseFxFeed({ ...feed, result: "error" }), null);
  assert.equal(parseFxFeed({ ...feed, base_code: "EUR" }), null);
});

test("formats the local amount; nothing for USD or an unknown currency", () => {
  assert.match(localAmountLabel(1_000, "NGN", { NGN: 1560 }) ?? "", /15,600/);
  assert.equal(localAmountLabel(1_000, "USD", { USD: 1 }), null);
  assert.equal(localAmountLabel(1_000, "ZZZ", { NGN: 1560 }), null);
  assert.equal(localAmountLabel(0, "NGN", { NGN: 1560 }), null);
});

test("rates are fetched once, kept 12 hours, and stale ones are used up to a week", { skip: !process.env.DATABASE_URL }, async () => {
  const before = await prisma.platformSetting.findUnique({ where: { key: "pricing.fxRates" } });
  await prisma.platformSetting.deleteMany({ where: { key: "pricing.fxRates" } });
  let calls = 0;
  const ok = async () => { calls += 1; return new Response(JSON.stringify(feed), { status: 200 }); };
  const down = async () => { calls += 1; throw new Error("offline"); };
  try {
    const t0 = new Date("2026-12-18T00:00:00Z");
    assert.equal((await usdRates({ now: t0, fetcher: ok }))?.rates.NGN, 1560);
    assert.equal((await usdRates({ now: new Date(t0.getTime() + 60_000), fetcher: ok }))?.rates.NGN, 1560);
    assert.equal(calls, 1, "fresh rates are not fetched again");
    assert.equal((await usdRates({ now: new Date(t0.getTime() + 2 * 86_400_000), fetcher: down }))?.rates.NGN, 1560, "stale rates still help");
    assert.equal(await usdRates({ now: new Date(t0.getTime() + 8 * 86_400_000), fetcher: down }), null, "too old: no estimate");
    const rates = { rates: { NGN: 1560 }, asOf: "", fetchedAt: t0.toISOString() };
    assert.match((await localEstimate(1_000, "NG", rates)) ?? "", /15,600/);
    assert.equal(await localEstimate(1_000, "US", rates), null);
    assert.equal(await localEstimate(1_000, "", rates), null);
  } finally {
    await prisma.platformSetting.deleteMany({ where: { key: "pricing.fxRates" } });
    if (before) await prisma.platformSetting.create({ data: { key: before.key, value: before.value as never } });
  }
});
