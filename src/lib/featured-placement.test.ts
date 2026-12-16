import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe, it } from "node:test";

import { prisma } from "./db";
import { limitsToFeatureRows, PLAN_ENTITLEMENTS } from "./entitlements";
import { invalidateEntitlementCache } from "./entitlements-db";
import {
  confirmFeaturedPayment,
  endFeatured,
  featuredOfferFor,
  featuredSlugs,
  saveFeaturedSettings,
  startFeaturedPurchase,
  startFreePlanDays,
} from "./featured-placement";
import {
  addDays,
  checkPackageRows,
  featuredOrder,
  freeDaysLeft,
  nextStart,
  parsePackages,
  planCanBuy,
} from "./featured-placement/rules";
import { WORDING_SPECS } from "./wording/catalog";
import { renderWording } from "./wording/render";

const NOW = new Date("2027-01-10T12:00:00Z");
const run = (slug: string, start: string, days: number) => ({ creatorSlug: slug, startsAt: new Date(start), endsAt: addDays(new Date(start), days) });

describe("featured placement rules", () => {
  it("starts now when a spot is free", () => {
    assert.equal(nextStart({ now: NOW, days: 7, slots: 2, runs: [run("a", "2027-01-09T00:00:00Z", 7)], creatorSlug: "me" }).getTime(), NOW.getTime());
  });

  it("waits for the first spot that stays free for the whole run", () => {
    const runs = [run("a", "2027-01-09T00:00:00Z", 3), run("b", "2027-01-09T00:00:00Z", 10)];
    const start = nextStart({ now: NOW, days: 7, slots: 2, runs, creatorSlug: "me" });
    assert.equal(start.toISOString(), "2027-01-12T00:00:00.000Z");
  });

  it("skips a gap that a booked run fills before the new run would end", () => {
    // a ends on the 12th, but c is booked from the 14th, so a 7-day run from the 12th would make 3 at once.
    const runs = [run("a", "2027-01-09T00:00:00Z", 3), run("b", "2027-01-09T00:00:00Z", 30), run("c", "2027-01-14T00:00:00Z", 2)];
    const start = nextStart({ now: NOW, days: 7, slots: 2, runs, creatorSlug: "me" });
    assert.equal(start.toISOString(), "2027-01-16T00:00:00.000Z");
  });

  it("never gives one influencer two spots at once", () => {
    const start = nextStart({ now: NOW, days: 7, slots: 5, runs: [run("me", "2027-01-09T00:00:00Z", 5)], creatorSlug: "me" });
    assert.equal(start.toISOString(), "2027-01-14T00:00:00.000Z");
  });

  it("counts free plan days left this month", () => {
    assert.equal(freeDaysLeft(7, 3), 4);
    assert.equal(freeDaysLeft(7, 9), 0);
    assert.equal(freeDaysLeft(0, 0), 0);
  });

  it("lets every plan buy when no plan is chosen", () => {
    assert.equal(planCanBuy([], "STARTER"), true);
    assert.equal(planCanBuy(["PRO"], "STARTER"), false);
    assert.equal(planCanBuy(["PRO"], "PRO"), true);
  });

  it("rotates paid runs and keeps hand-picked ones after them, each once", () => {
    assert.deepEqual(featuredOrder({ running: ["a", "b", "c"], handPicked: ["x", "a"], seed: 1 }), ["b", "c", "a", "x"]);
    assert.deepEqual(featuredOrder({ running: [], handPicked: ["x"], seed: 5 }), ["x"]);
  });

  it("checks admin package rows and drops bad stored ones", () => {
    const ok = checkPackageRows([
      { name: "Week", days: "7", price: "19", active: true },
      { name: "", days: "", price: "", active: true },
      { id: "old", name: "Gone", days: "3", price: "1", active: true, remove: true },
    ]);
    assert.equal(ok.ok, true);
    if (ok.ok) assert.deepEqual(ok.packages.map((p) => [p.name, p.days, p.priceCents]), [["Week", 7, 1900]]);
    const bad = checkPackageRows([{ name: "Week", days: "0", price: "19", active: true }]);
    assert.equal(bad.ok, false);
    const noPrice = checkPackageRows([{ name: "Week", days: "7", price: "", active: true }]);
    assert.equal(noPrice.ok, false);
    assert.deepEqual(parsePackages([{ id: "w", name: "W", days: 7, priceCents: 100 }, { id: "w", name: "Dup", days: 1, priceCents: 1 }, { id: "x", name: "X", days: 0, priceCents: 1 }]).map((p) => p.id), ["w"]);
  });

  it("keeps every member sentence with a number in admin wording", () => {
    for (const key of ["featured.package", "featured.startsNow", "featured.startsLater", "featured.active", "featured.queued", "featured.freeDays", "featured.freeDaysButton", "featured.intro", "plan.card.featured_days.monthly"]) {
      assert.ok(WORDING_SPECS[key], key);
    }
    assert.equal(renderWording(WORDING_SPECS["featured.package"].default, { name: "Week", days: 7, price: "$19" }), "Week: 7 days for $19");
    const card = readFileSync("src/app/creator/featured-card.tsx", "utf8");
    assert.doesNotMatch(card, /\$\{?pkg\.days\}? day/);
  });
});

async function dbReady(t: { skip: (msg?: string) => void }) {
  if (!process.env.DATABASE_URL) {
    t.skip("DATABASE_URL not set");
    return false;
  }
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    t.skip("Postgres not reachable");
    return false;
  }
}

const stamp = Date.now().toString(36);

test("buy, confirm once, queue when full, free plan days and the Featured row", async (t) => {
  if (!(await dbReady(t))) return;
  const before = await prisma.featuredPlacementSettings.findUnique({ where: { id: "default" } });
  const code = `T_FEAT_${stamp}`.toUpperCase().slice(0, 32);
  await prisma.entitlementPlan.create({
    data: {
      code,
      name: "Test featured",
      audience: "creator",
      publicListing: false,
      limitsJson: {},
      featuresJson: {},
      features: {
        create: limitsToFeatureRows({ ...PLAN_ENTITLEMENTS.STARTER, featuredDaysMonthly: 3 }).map((row) => ({
          featureKey: row.featureKey,
          enabled: Boolean(row.enabled),
          limitInt: row.limitInt ?? null,
          valueText: row.valueText ?? null,
        })),
      },
    },
  });
  invalidateEntitlementCache();
  const users: string[] = [];
  const slugs: string[] = [];
  const make = async (name: string) => {
    const user = await prisma.user.create({ data: { email: `feat-${name}-${stamp}@example.com`, role: "CREATOR", planTier: code } });
    const slug = `feat-${name}-${stamp}`;
    await prisma.creator.create({ data: { userId: user.id, slug, displayName: `Feat ${name}`, planTier: code } });
    users.push(user.id);
    slugs.push(slug);
    return { userId: user.id, slug };
  };
  try {
    await saveFeaturedSettings(
      { enabled: true, maxSlots: 1, showOnDiscover: true, showOnHome: true, label: "Spotlight", buyerPlans: [], packages: [{ id: "week", name: "Week", days: 7, priceCents: 1900, active: true }] },
      "test",
    );
    const a = await make("a");
    const b = await make("b");

    const offer = await featuredOfferFor(a.userId);
    assert.ok(offer);
    assert.equal(offer.packages[0].startsNow, true);
    assert.equal(offer.freeLeft, 3);

    let opened: { id: string; amountCents: number } | null = null;
    const started = await startFeaturedPurchase({
      userId: a.userId,
      email: "a@example.com",
      packageId: "week",
      returnUrl: "https://example.com/creator",
      open: async (row) => {
        opened = row;
        return { ok: true, gateway: "stripe", ref: `cs_test_${stamp}`, url: "https://checkout.example/pay" };
      },
    });
    assert.deepEqual(started, { ok: true, url: "https://checkout.example/pay" });
    assert.ok(opened);
    const placementId = (opened as { id: string }).id;
    assert.equal((opened as { amountCents: number }).amountCents, 1900);
    assert.equal((await featuredSlugs("discover")).slugs.includes(a.slug), false, "nothing shows before payment");

    const short = await confirmFeaturedPayment({ placementId, gateway: "stripe", paymentRef: `cs_test_${stamp}`, amountCents: 100, currency: "usd" });
    assert.equal(short.ok, false, "an underpayment books nothing");
    const paid = await confirmFeaturedPayment({ placementId, gateway: "stripe", paymentRef: `cs_test_${stamp}`, amountCents: 1900, currency: "usd" });
    assert.deepEqual(paid, { ok: true, duplicate: false });
    const again = await confirmFeaturedPayment({ placementId, gateway: "stripe", paymentRef: `cs_test_${stamp}`, amountCents: 1900, currency: "usd" });
    assert.deepEqual(again, { ok: true, duplicate: true });
    const row = await prisma.featuredPlacement.findUniqueOrThrow({ where: { id: placementId } });
    assert.equal(row.status, "scheduled");
    assert.equal(row.endsAt!.getTime() - row.startsAt!.getTime(), 7 * 86_400_000);

    const row1 = await featuredSlugs("discover");
    assert.equal(row1.label, "Spotlight");
    assert.equal(row1.slugs[0], a.slug);

    // The only spot is taken: b's quote and free days start when a's run ends.
    const offerB = await featuredOfferFor(b.userId);
    assert.ok(offerB);
    assert.equal(offerB.packages[0].startsNow, false);
    assert.equal(offerB.packages[0].startsAt.getTime(), row.endsAt!.getTime());
    const free = await startFreePlanDays({ userId: b.userId });
    assert.equal(free.ok, true);
    const freeRow = await prisma.featuredPlacement.findFirstOrThrow({ where: { creatorSlug: b.slug, source: "plan" } });
    assert.equal(freeRow.days, 3);
    assert.equal(freeRow.startsAt!.getTime(), row.endsAt!.getTime());
    assert.equal((await startFreePlanDays({ userId: b.userId })).ok, false, "free days are used once a month");
    assert.equal((await featuredSlugs("discover")).slugs.includes(b.slug), false, "a queued run does not show yet");

    // Ending a's run frees nothing retroactively but takes it off the row.
    await endFeatured({ id: placementId, actor: "test", refunded: true });
    assert.equal((await featuredSlugs("discover")).slugs.includes(a.slug), false);
    assert.equal((await prisma.featuredPlacement.findUniqueOrThrow({ where: { id: placementId } })).status, "refunded");

    // A plan that may not buy sees no packages.
    await saveFeaturedSettings({ enabled: true, maxSlots: 1, showOnDiscover: true, showOnHome: true, label: "Spotlight", buyerPlans: ["PRO"], packages: [{ id: "week", name: "Week", days: 7, priceCents: 1900, active: true }] }, "test");
    assert.equal((await featuredOfferFor(a.userId))?.packages.length, 0);
    // Off: no offer and no paid runs on the row.
    await saveFeaturedSettings({ enabled: false, maxSlots: 1, showOnDiscover: true, showOnHome: true, label: "Spotlight", buyerPlans: [], packages: [] }, "test");
    assert.equal(await featuredOfferFor(a.userId), null);
  } finally {
    await prisma.featuredPlacement.deleteMany({ where: { creatorSlug: { in: slugs } } });
    await prisma.creator.deleteMany({ where: { slug: { in: slugs } } });
    await prisma.accountNotice.deleteMany({ where: { userId: { in: users } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.entitlementPlan.delete({ where: { code } });
    if (before) {
      const { id: _id, updatedAt: _u, ...rest } = before;
      void _id;
      void _u;
      await prisma.featuredPlacementSettings.update({ where: { id: "default" }, data: { ...rest, packages: rest.packages ?? [] } as never });
    } else await prisma.featuredPlacementSettings.deleteMany({});
    invalidateEntitlementCache();
  }
});

test("payments are wired to both gateways and the hourly sweep", () => {
  const stripe = readFileSync("src/app/api/billing/webhook/route.ts", "utf8");
  const airwallex = readFileSync("src/app/api/marketplace/webhook/route.ts", "utf8");
  const jobs = readFileSync("src/lib/jobs.ts", "utf8");
  const lib = readFileSync("src/lib/featured-placement/index.ts", "utf8");
  assert.match(stripe, /purpose === "featured_placement"/);
  assert.match(airwallex, /applyGatewayFeaturedEvent/);
  assert.match(jobs, /sweepFeaturedPayments/);
  assert.match(lib, /resolveGatewayFor\(\{[^}]*flow: "ONE_OFF"/);
  assert.match(lib, /moveOneOffFee\(/);
  assert.match(lib, /openOrderCheckout\(/);
});
