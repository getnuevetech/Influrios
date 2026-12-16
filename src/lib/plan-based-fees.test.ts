import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { describe, it } from "node:test";

import { feeRuleDraft, planConditionMatches, ruleSpecificity, storedPlanCondition, type CollaborationFeeRule } from "./collaboration-fees";
import { prisma } from "./db";
import { quoteDualPlatformFees, quotePartyPlatformFee } from "./dual-platform-fees";
import { feePlansForTerms, planFeePercent, shownLine } from "./fee-plans";
import { WORDING_SPECS } from "./wording/catalog";
import { renderWording } from "./wording/render";

function rule(overrides: Partial<CollaborationFeeRule>): CollaborationFeeRule {
  return {
    id: "rule",
    name: "Rule",
    version: 1,
    active: true,
    priority: 100,
    jurisdiction: "*",
    serviceLevel: "contracted",
    feeType: "platform_service",
    fundingMode: "*",
    relationshipSource: "*",
    promotionChannel: "*",
    method: "percent",
    percentBps: 1000,
    fixedCents: 0,
    minFeeCents: 0,
    maxFeeCents: null,
    tierBands: [],
    payer: "brand",
    purpose: "business_platform_fee",
    effectiveFrom: "2026-01-01T00:00:00.000Z",
    notes: "",
    ...overrides,
  };
}

const business = rule({ id: "biz", name: "Business general", percentBps: 1000 });
const businessPro = rule({ id: "biz_pro", name: "Business Pro", percentBps: 800, payerPlan: "BUSINESS_PRO" });
const influencer = rule({ id: "inf", name: "Influencer general", payer: "creator", purpose: "influencer_platform_fee", percentBps: 500 });
const influencerPro = rule({ id: "inf_pro", name: "Influencer Pro", payer: "creator", purpose: "influencer_platform_fee", percentBps: 300, payerPlan: "PRO" });
const RULES = [business, businessPro, influencer, influencerPro];
const ctx = { jurisdiction: "US", serviceLevel: "contracted", grossValueCents: 100_000 };

describe("plan-based fee rules", () => {
  it("uses the plan rule for that plan's payers and the general rule for everyone else", () => {
    const pro = quotePartyPlatformFee(RULES, { ...ctx, businessPlan: "BUSINESS_PRO" }, "business");
    assert.ok(pro.ok);
    if (pro.ok) {
      assert.equal(pro.rule.id, "biz_pro");
      assert.equal(pro.feeCents, 8000);
    }
    const free = quotePartyPlatformFee(RULES, { ...ctx, businessPlan: "BUSINESS_FREE" }, "business");
    assert.ok(free.ok);
    if (free.ok) assert.equal(free.rule.id, "biz");
    const unknown = quotePartyPlatformFee(RULES, ctx, "business");
    assert.ok(unknown.ok);
    if (unknown.ok) assert.equal(unknown.rule.id, "biz", "an unknown plan falls back to the general rule");
  });

  it("matches each side against its own plan only", () => {
    const quote = quoteDualPlatformFees(RULES, { ...ctx, businessPlan: "BUSINESS_FREE", influencerPlan: "PRO" });
    assert.ok(quote.ok);
    if (quote.ok) {
      assert.equal(quote.business.rule.id, "biz");
      assert.equal(quote.influencer.rule.id, "inf_pro");
      assert.equal(quote.influencerPlatformFeeCents, 3000);
    }
    // A business plan code never unlocks an influencer plan rule, and the other way round.
    assert.equal(planConditionMatches(influencerPro, { businessPlan: "PRO" }), false);
    assert.equal(planConditionMatches(businessPro, { influencerPlan: "BUSINESS_PRO" }), false);
  });

  it("counts the plan condition as more specific, so the plan rule wins at the same priority", () => {
    assert.equal(ruleSpecificity(businessPro), ruleSpecificity(business) + 1);
  });

  it("keeps existing rules as any plan", () => {
    assert.equal(storedPlanCondition(undefined), "*");
    assert.equal(storedPlanCondition(""), "*");
    assert.equal(storedPlanCondition("pro"), "PRO");
    assert.equal(storedPlanCondition("bad code!"), "*");
  });

  it("refuses a plan condition on a split or activation fee", () => {
    const base = {
      name: "X",
      priority: "100",
      jurisdiction: "*",
      serviceLevel: "contracted",
      feeType: "platform_service",
      fundingMode: "*",
      relationshipSource: "*",
      promotionChannel: "*",
      method: "percent",
      percentBps: "500",
      active: true,
    };
    const split = feeRuleDraft({ ...base, payer: "split", purpose: "peer_collaboration_fee", payerPlan: "PRO" });
    assert.equal(split.ok, false);
    const ok = feeRuleDraft({ ...base, payer: "brand", purpose: "business_platform_fee", payerPlan: "BUSINESS_PRO" });
    assert.ok(ok.ok);
    if (ok.ok) assert.equal(ok.payerPlan, "BUSINESS_PRO");
    const any = feeRuleDraft({ ...base, payer: "brand", purpose: "business_platform_fee", payerPlan: "*" });
    assert.ok(any.ok);
    if (any.ok) assert.equal(any.payerPlan, "*");
  });

  it("shows a plan card line only for one plain percent", () => {
    assert.equal(planFeePercent(RULES, "BUSINESS_PRO", "business"), "8");
    assert.equal(planFeePercent(RULES, "PRO", "creator"), "3");
    assert.equal(planFeePercent(RULES, "BUSINESS_FREE", "business"), null);
    assert.equal(planFeePercent([...RULES, rule({ id: "x", payerPlan: "BUSINESS_PRO", percentBps: 750, serviceLevel: "managed_intro" })], "BUSINESS_PRO", "business"), null);
    assert.equal(planFeePercent([rule({ payerPlan: "P", percentBps: 750 })], "P", "business"), "7.5");
    assert.equal(renderWording(WORDING_SPECS["fees.planLine"].default, { percent: "8" }), "8% collaboration fee");
    assert.equal(shownLine("-"), "");
  });

  it("is wired into every place that quotes a new or unsigned fee", () => {
    for (const file of [
      "src/app/collaboration/contract/actions.ts",
      "src/app/collaboration/contract/page.tsx",
      "src/app/collaboration/discount-actions.ts",
      "src/app/collaboration/contracts/[id]/page.tsx",
      "src/lib/contract-document.ts",
      "src/lib/managed-matching.ts",
    ]) {
      assert.match(readFileSync(file, "utf8"), /fee-plans/, file);
    }
    assert.match(readFileSync("src/app/collaboration/contract/actions.ts", "utf8"), /feePlans: \{ businessPlan: feePlans\.businessPlan \}/);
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

test("a signed agreement keeps the business plan it was drafted with", async (t) => {
  if (!(await dbReady(t))) return;
  const stamp = Date.now().toString(36);
  const user = await prisma.user.create({ data: { email: `pbf-${stamp}@example.com`, role: "BUSINESS" } });
  const ws = await prisma.businessWorkspace.create({ data: { name: `PBF ${stamp}`, plan: "BUSINESS_PRO", industry: "Food", ownerUserId: user.id } });
  try {
    const live = await feePlansForTerms({ workspaceId: ws.id, creators: [] });
    assert.equal(live.businessPlan, "BUSINESS_PRO");
    await prisma.businessWorkspace.update({ where: { id: ws.id }, data: { plan: "BUSINESS_FREE" } });
    const kept = await feePlansForTerms({ workspaceId: ws.id, creators: [], feePlans: { businessPlan: "BUSINESS_PRO" } });
    assert.equal(kept.businessPlan, "BUSINESS_PRO", "the saved plan wins after a downgrade");
    const old = await feePlansForTerms({ workspaceId: ws.id, creators: [] });
    assert.equal(old.businessPlan, "BUSINESS_FREE", "an agreement saved before plan-based fees reads the plan now");
  } finally {
    await prisma.businessWorkspace.delete({ where: { id: ws.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
});
