import assert from "node:assert/strict";
import test from "node:test";

import { campaignWindow, effectiveStatus, localMidnightUtc, nextDay, todayIn } from "./campaign-pages/dates";
import { parseShortPath } from "./short-link-phase4";

test("local midnight in a zone, across daylight saving", () => {
  assert.equal(localMidnightUtc("2027-01-15", "America/Chicago")?.toISOString(), "2027-01-15T06:00:00.000Z");
  assert.equal(localMidnightUtc("2027-07-15", "America/Chicago")?.toISOString(), "2027-07-15T05:00:00.000Z");
  // US clocks spring forward on 2027-03-14 at 02:00; midnight that day is still CST.
  assert.equal(localMidnightUtc("2027-03-14", "America/Chicago")?.toISOString(), "2027-03-14T06:00:00.000Z");
  assert.equal(localMidnightUtc("2027-03-15", "America/Chicago")?.toISOString(), "2027-03-15T05:00:00.000Z");
  assert.equal(localMidnightUtc("2027-06-01", "Africa/Lagos")?.toISOString(), "2027-05-31T23:00:00.000Z");
  assert.equal(localMidnightUtc("2027-06-01", "UTC")?.toISOString(), "2027-06-01T00:00:00.000Z");
  assert.equal(localMidnightUtc("2027-02-30", "UTC"), null);
  assert.equal(localMidnightUtc("2027-06-01", "Mars/Base"), null);
  assert.equal(nextDay("2027-12-31"), "2028-01-01");
});

test("a window runs from local midnight to the end of the end date", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  const w = campaignWindow({ startDate: "2027-03-10", endDate: "2027-03-20", timeZone: "America/Chicago", now });
  assert.ok(w.ok);
  if (w.ok) {
    assert.equal(w.startsAt.toISOString(), "2027-03-10T06:00:00.000Z");
    assert.equal(w.endsAt.toISOString(), "2027-03-21T05:00:00.000Z");
  }
  const sameDay = campaignWindow({ startDate: "2027-03-10", endDate: "2027-03-10", timeZone: "UTC", now });
  assert.ok(sameDay.ok && sameDay.endsAt.getTime() - sameDay.startsAt.getTime() === 86_400_000);
});

test("bad windows are refused with the field to fix", () => {
  const now = new Date("2027-04-01T12:00:00Z");
  const back = campaignWindow({ startDate: "2027-04-10", endDate: "2027-04-09", timeZone: "UTC", now });
  assert.equal(!back.ok && back.field, "endDate");
  const past = campaignWindow({ startDate: "2027-03-01", endDate: "2027-03-31", timeZone: "UTC", now });
  assert.equal(!past.ok && past.field, "endDate");
  const tooLong = campaignWindow({ startDate: "2027-04-01", endDate: "2027-06-01", timeZone: "UTC", now, maxRunDays: 30 });
  assert.equal(!tooLong.ok && tooLong.message, "An extra page can run for up to 30 days.");
  const fits = campaignWindow({ startDate: "2027-04-01", endDate: "2027-04-30", timeZone: "UTC", now, maxRunDays: 30 });
  assert.ok(fits.ok);
  // A page that started earlier but still has time left is fine.
  const started = campaignWindow({ startDate: "2027-03-25", endDate: "2027-04-02", timeZone: "UTC", now });
  assert.ok(started.ok);
  const noZone = campaignWindow({ startDate: "2027-04-10", endDate: "2027-04-11", timeZone: "Nowhere/City", now });
  assert.equal(!noZone.ok && noZone.field, "timeZone");
});

test("status follows the clock even if the sweep is late", () => {
  const startsAt = new Date("2027-03-10T06:00:00Z");
  const endsAt = new Date("2027-03-21T05:00:00Z");
  const before = new Date("2027-03-10T05:59:59Z");
  const during = new Date("2027-03-10T06:00:00Z");
  const after = new Date("2027-03-21T05:00:00Z");
  assert.equal(effectiveStatus({ status: "scheduled", startsAt, endsAt }, before), "scheduled");
  assert.equal(effectiveStatus({ status: "scheduled", startsAt, endsAt }, during), "live");
  assert.equal(effectiveStatus({ status: "live", startsAt, endsAt }, after), "ended");
  assert.equal(effectiveStatus({ status: "paused", startsAt, endsAt }, after), "ended");
  assert.equal(effectiveStatus({ status: "draft", startsAt, endsAt }, after), "draft");
  assert.equal(todayIn("Pacific/Auckland", new Date("2027-01-01T12:00:00Z")), "2027-01-02");
});

test("inflr.me/p/{code} is a campaign page path", () => {
  assert.deepEqual(parseShortPath("/p/salon-launch"), { kind: "page", code: "salon-launch" });
  assert.deepEqual(parseShortPath("/p/ab"), { kind: "unknown" });
  assert.deepEqual(parseShortPath("/p/bad--code"), { kind: "unknown" });
  assert.deepEqual(parseShortPath("/salon-launch"), { kind: "slug", slug: "salon-launch" });
});
