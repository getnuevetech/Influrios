import assert from "node:assert/strict";
import test from "node:test";

import { prisma } from "./db";
import { discoverParamsForPlan } from "./discovery-access";
import { cardChrome, limitsToFeatureRows, PLAN_ENTITLEMENTS, type EntitlementLimits } from "./entitlements";
import {
  creatorEntitlementsForSlug,
  creatorEntitlementsForUser,
  creatorPlanLadder,
  ensureLaunchEntitlements,
  invalidateEntitlementCache,
} from "./entitlements-db";
import { sendInquiry } from "./business";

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

const stamp = Date.now().toString(36).toUpperCase();

/** A private test plan, so shared launch plans are never edited while other test files run. */
async function testPlan(suffix: string, limits: EntitlementLimits) {
  const code = `T_${suffix}_${stamp}`.slice(0, 32);
  await prisma.entitlementPlan.create({
    data: {
      code,
      name: `Test ${suffix}`,
      audience: "creator",
      publicListing: false,
      limitsJson: {},
      featuresJson: {},
      features: {
        create: limitsToFeatureRows(limits).map((row) => ({
          featureKey: row.featureKey,
          enabled: Boolean(row.enabled),
          limitInt: row.limitInt ?? null,
          valueText: row.valueText ?? null,
        })),
      },
    },
  });
  invalidateEntitlementCache();
  return code;
}

test("Discover drops advanced filters unless the plan includes them", () => {
  const params = { q: "food", specialty: "food", country: "US", platform: "TIKTOK", followersMin: "1000", verified: "1", language: "en", sort: "relevant" };
  const basic = discoverParamsForPlan(params, false);
  assert.deepEqual(basic, { q: "food", specialty: "food", country: "US", platform: "TIKTOK", sort: "relevant" });
  assert.deepEqual(discoverParamsForPlan(params, true), params);
});

test("Contact, branding and media kit rows follow the saved plan", async (t) => {
  if (!(await dbReady(t))) return;
  await ensureLaunchEntitlements();
  const closed = await testPlan("NONE", { ...PLAN_ENTITLEMENTS.PRO, contactInquiry: "none", mediaKit: false, platformBranding: "minimal" });
  const limited = await testPlan("LTD", { ...PLAN_ENTITLEMENTS.PRO, contactInquiry: "limited" });
  const full = await testPlan("FULL", { ...PLAN_ENTITLEMENTS.STARTER, contactInquiry: "full", mediaKit: true });
  const made: string[] = [];
  const users: string[] = [];
  try {
    const slugs: Record<string, string> = {};
    for (const [name, plan] of [["none", closed], ["ltd", limited], ["full", full]] as const) {
      const user = await prisma.user.create({ data: { email: `pe-${name}-${stamp}@example.com`.toLowerCase(), role: "CREATOR", planTier: plan } });
      users.push(user.id);
      const slug = `pe-${name}-${stamp}`.toLowerCase();
      await prisma.creator.create({ data: { userId: user.id, slug, displayName: `PE ${name}`, planTier: plan } });
      made.push(slug);
      slugs[name] = slug;
    }

    const none = await creatorEntitlementsForSlug(slugs.none);
    assert.equal(none?.contactInquiry, "none");
    assert.equal(none && cardChrome(none).ctaLabel, "View profile →");
    assert.equal(none && cardChrome(none).branding, "minimal");
    const owner = await prisma.creator.findUnique({ where: { slug: slugs.none }, select: { userId: true } });
    assert.equal((await creatorEntitlementsForUser(owner!.userId!))?.limits.mediaKit, false);
    const fullOwner = await prisma.creator.findUnique({ where: { slug: slugs.full }, select: { userId: true } });
    assert.equal((await creatorEntitlementsForUser(fullOwner!.userId!))?.limits.mediaKit, true, "Media kit follows the row, not the plan name");

    const bizUser = await prisma.user.create({ data: { email: `pe-biz-${stamp}@example.com`.toLowerCase(), role: "BUSINESS" } });
    users.push(bizUser.id);
    const ws = await prisma.businessWorkspace.create({ data: { name: `PE ${stamp}`, plan: "BUSINESS_PRO", industry: "Beauty", ownerUserId: bizUser.id } });
    try {
      const refused = await sendInquiry({ creatorSlug: slugs.none, message: "Hello" }, ws.id);
      assert.equal(refused.ok, false);
      const invitationsOnly = await sendInquiry({ creatorSlug: slugs.ltd, message: "Hello" }, ws.id);
      assert.equal(invitationsOnly.ok, false);
      if (!invitationsOnly.ok) assert.match(invitationsOnly.error, /invitations/);
      const sent = await sendInquiry({ creatorSlug: slugs.full, message: "Hello" }, ws.id);
      assert.equal(sent.ok, true);
    } finally {
      await prisma.businessInquiry.deleteMany({ where: { workspaceId: ws.id } });
      await prisma.businessWorkspace.delete({ where: { id: ws.id } });
    }

    const ladder = await creatorPlanLadder();
    assert.ok(!ladder.some((step) => step.code === closed), "plans off the public list are never suggested");
  } finally {
    await prisma.creator.deleteMany({ where: { slug: { in: made } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.entitlementPlan.deleteMany({ where: { code: { in: [closed, limited, full] } } });
    invalidateEntitlementCache();
  }
});

test("rows for features that are not built are not offered on any plan", async () => {
  const { EDITABLE_FEATURE_KEYS, UNOFFERED_FEATURE_KEYS, isEditableFeatureKey } = await import("./entitlements");
  const { BUSINESS_FEATURE_KEYS, UNOFFERED_BUSINESS_FEATURE_KEYS, isBusinessFeatureKey } = await import("./business-entitlements");
  for (const key of UNOFFERED_FEATURE_KEYS) {
    assert.ok(!(EDITABLE_FEATURE_KEYS as readonly string[]).includes(key), key);
    assert.equal(isEditableFeatureKey(key), false, key);
  }
  for (const key of UNOFFERED_BUSINESS_FEATURE_KEYS) {
    assert.ok(!(BUSINESS_FEATURE_KEYS as readonly string[]).includes(key), key);
    assert.equal(isBusinessFeatureKey(key), false, key);
  }
});

test("Wallet pass, applications and paired collaboration rows follow the saved plan", async (t) => {
  if (!(await dbReady(t))) return;
  await ensureLaunchEntitlements();
  const { assertApplicationAllowance, applicationAllowanceFor } = await import("./marketplace-listings");
  const { peerAllowanceFor } = await import("./peer-collaboration");
  const { walletPassAllowed } = await import("./wallet");
  const { selectGroups } = await import("./pairing-groups");
  const one = await testPlan("APP1", { ...PLAN_ENTITLEMENTS.PRO, applicationsMonthly: 1, walletPass: false, peerCollabsMax: 0 });
  const user = await prisma.user.create({ data: { email: `pe-app-${stamp}@example.com`.toLowerCase(), role: "CREATOR", planTier: one } });
  const slug = `pe-app-${stamp}`.toLowerCase();
  try {
    await prisma.creator.create({ data: { userId: user.id, slug, displayName: "PE app", planTier: one } });
    await assertApplicationAllowance(slug);
    await prisma.marketplaceApplication.create({ data: { kind: "creator_opportunity", fromSlug: slug, fromUserId: user.id } });
    await assert.rejects(() => assertApplicationAllowance(slug), /1 of 1 applications/);
    assert.deepEqual(await applicationAllowanceFor(slug), { used: 1, limit: 1 });
    assert.equal(await walletPassAllowed(slug), false);
    assert.deepEqual(await peerAllowanceFor(slug), { used: 0, limit: 0 });

    const member = (s: string) => ({ slug: s }) as never;
    const groups = [
      { members: [member(slug), member("x")], score: 90 },
      { members: [member(slug), member("y")], score: 80 },
    ] as never[];
    const picked = selectGroups(groups, { maxPerInfluencer: 3, openCounts: new Map(), known: new Set(), planMax: new Map([[slug, 1]]) });
    assert.equal(picked.length, 1, "the plan row caps open suggestions below the admin setting");
  } finally {
    await prisma.marketplaceApplication.deleteMany({ where: { fromSlug: slug } });
    await prisma.creator.deleteMany({ where: { slug } });
    await prisma.user.deleteMany({ where: { id: user.id } });
    await prisma.entitlementPlan.deleteMany({ where: { code: one } });
    invalidateEntitlementCache();
  }
});

test("Campaign briefs and published requests follow the business plan", async (t) => {
  if (!(await dbReady(t))) return;
  await ensureLaunchEntitlements();
  const { briefAllowance, createBrief } = await import("./business");
  const { assertOpeningAllowance, openingAllowanceFor, upsertBusinessRequest } = await import("./marketplace-listings");
  const { businessLimitsToFeatureRows, BUSINESS_ENTITLEMENTS } = await import("./business-entitlements");
  const code = `TB_${stamp}`.slice(0, 32);
  await prisma.entitlementPlan.create({
    data: {
      code,
      name: "Test business",
      audience: "business",
      limitsJson: {},
      featuresJson: {},
      features: {
        create: businessLimitsToFeatureRows({ ...BUSINESS_ENTITLEMENTS.BUSINESS_PRO, briefsMax: 1, openingsMonthly: 1 }).map((row) => ({
          featureKey: row.featureKey,
          enabled: Boolean(row.enabled),
          limitInt: row.limitInt ?? null,
          valueText: row.valueText ?? null,
        })),
      },
    },
  });
  invalidateEntitlementCache();
  const bizUser = await prisma.user.create({ data: { email: `pe-brief-${stamp}@example.com`.toLowerCase(), role: "BUSINESS" } });
  const ws = await prisma.businessWorkspace.create({ data: { name: `PE brief ${stamp}`, plan: code, industry: "Food", ownerUserId: bizUser.id } });
  try {
    const fields = { title: "Launch", goal: "awareness", specialty: "food", budget: "500", budgetCurrency: "USD", location: "Remote", platform: "TIKTOK", summary: "Taste test" };
    await createBrief(fields as never, ws.id);
    assert.equal((await briefAllowance(ws.id)).error !== null, true, "one open brief uses the plan's one");
    await assert.rejects(() => createBrief(fields as never, ws.id), /1 open campaign brief/);

    const request = { brand: "PE", category: "food", budget: "500", location: "Remote", tags: [], summary: "s", lookingFor: "food influencers", status: "published" as const, sortOrder: 0, workspaceId: ws.id };
    const first = await upsertBusinessRequest(request as never);
    await upsertBusinessRequest({ ...request, id: first.id } as never);
    assert.deepEqual(await openingAllowanceFor(ws.id), { used: 1, limit: 1 }, "editing a published request does not use another");
    await assert.rejects(() => assertOpeningAllowance(ws.id), /1 published request a month/);
    await assert.rejects(() => upsertBusinessRequest(request as never), /1 published request a month/);
  } finally {
    await prisma.marketplaceBusinessRequest.deleteMany({ where: { workspaceId: ws.id } });
    await prisma.businessBrief.deleteMany({ where: { workspaceId: ws.id } });
    await prisma.businessWorkspace.delete({ where: { id: ws.id } });
    await prisma.user.delete({ where: { id: bizUser.id } });
    await prisma.entitlementPlan.deleteMany({ where: { code } });
    invalidateEntitlementCache();
  }
});

test("Feature overrides reach one account, one country or one plan", async (t) => {
  if (!(await dbReady(t))) return;
  await ensureLaunchEntitlements();
  const { createFeatureOverride, changeFeatureOverride, parseOverrideValue } = await import("./feature-overrides");
  const { businessEntitlementsForWorkspace } = await import("./entitlements-db");
  assert.equal(parseOverrideValue("card.media_kit.enabled", "maybe").ok, false);
  assert.equal(parseOverrideValue("card.contact.level", "full").ok, true);
  assert.equal(parseOverrideValue("card.portfolio_items.max", "3").ok, false, "unoffered rows cannot be overridden");

  const plan = await testPlan("OVR", { ...PLAN_ENTITLEMENTS.STARTER, mediaKit: false, applicationsMonthly: 2 });
  const users: string[] = [];
  const slugs: string[] = [];
  const ids: string[] = [];
  try {
    for (const name of ["a", "b"]) {
      const user = await prisma.user.create({ data: { email: `pe-ovr-${name}-${stamp}@example.com`.toLowerCase(), role: "CREATOR", planTier: plan } });
      users.push(user.id);
      const slug = `pe-ovr-${name}-${stamp}`.toLowerCase();
      await prisma.creator.create({ data: { userId: user.id, slug, displayName: `Ovr ${name}`, planTier: plan, locationCountry: name === "a" ? "Nigeria" : "Kenya" } });
      slugs.push(slug);
    }
    const account = await createFeatureOverride({ actor: "test", scope: "account", target: `pe-ovr-a-${stamp}@example.com`.toLowerCase(), featureKey: "card.media_kit.enabled", value: "On" });
    assert.ok(account.ok);
    if (account.ok) ids.push(account.id);
    assert.equal((await creatorEntitlementsForSlug(slugs[0]))?.mediaKit, true, "the named account gets the feature");
    assert.equal((await creatorEntitlementsForSlug(slugs[1]))?.mediaKit, false, "other accounts on the plan do not");

    const country = await createFeatureOverride({ actor: "test", scope: "country", target: "ke", featureKey: "collaboration.applications.monthly", value: "9", planCode: plan });
    assert.ok(country.ok);
    if (country.ok) ids.push(country.id);
    assert.equal((await creatorEntitlementsForSlug(slugs[1]))?.applicationsMonthly, 9);
    assert.equal((await creatorEntitlementsForSlug(slugs[0]))?.applicationsMonthly, 2);

    const narrower = await createFeatureOverride({ actor: "test", scope: "account", target: `pe-ovr-b-${stamp}@example.com`.toLowerCase(), featureKey: "collaboration.applications.monthly", value: "4" });
    assert.ok(narrower.ok);
    if (narrower.ok) ids.push(narrower.id);
    assert.equal((await creatorEntitlementsForSlug(slugs[1]))?.applicationsMonthly, 4, "an account override beats a country override");

    if (account.ok) await changeFeatureOverride({ actor: "test", id: account.id, action: "pause" });
    assert.equal((await creatorEntitlementsForSlug(slugs[0]))?.mediaKit, false, "a paused override stops applying");

    const bizUser = await prisma.user.create({ data: { email: `pe-ovr-biz-${stamp}@example.com`.toLowerCase(), role: "BUSINESS" } });
    users.push(bizUser.id);
    const biz = await createFeatureOverride({ actor: "test", scope: "account", target: bizUser.email, featureKey: "business.advanced_filters", value: "on" });
    assert.ok(biz.ok);
    if (biz.ok) ids.push(biz.id);
    assert.equal((await businessEntitlementsForWorkspace({ plan: "BUSINESS_FREE", ownerUserId: bizUser.id })).advancedFilters, true);
    assert.equal((await businessEntitlementsForWorkspace({ plan: "BUSINESS_FREE", ownerUserId: null })).advancedFilters, false);
  } finally {
    await prisma.entitlementOverride.deleteMany({ where: { id: { in: ids } } });
    await prisma.creator.deleteMany({ where: { slug: { in: slugs } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.entitlementPlan.deleteMany({ where: { code: plan } });
    invalidateEntitlementCache();
  }
});
