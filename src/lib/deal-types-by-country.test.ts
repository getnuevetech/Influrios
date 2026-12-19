import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { dealTypeCells, feeRuleCovers } from "./deal-types-by-country";

describe("deal types by country (Pricing & policies)", () => {
  const rules = [
    { active: true, jurisdiction: "*", serviceLevel: "contracted" },
    { active: true, jurisdiction: "US", serviceLevel: "managed_intro" },
    { active: false, jurisdiction: "*", serviceLevel: "managed_campaign" },
  ];

  it("finds a fee rule for the country or for every country, active only", () => {
    assert.equal(feeRuleCovers(rules, "GB", "contracted"), true);
    assert.equal(feeRuleCovers(rules, "US", "managed_intro"), true);
    assert.equal(feeRuleCovers(rules, "GB", "managed_intro"), false);
    assert.equal(feeRuleCovers(rules, "US", "managed_campaign"), false, "inactive rule");
  });

  it("opens managed types only with the country switch and a fee rule", () => {
    const us = dealTypeCells({ code: "US", managedIntroductionEnabled: true, managedNegotiationEnabled: true, rules });
    const intro = us.find((cell) => cell.level === "managed_intro")!;
    const campaign = us.find((cell) => cell.level === "managed_campaign")!;
    assert.equal(intro.on, true);
    assert.equal(campaign.on, false);
    assert.match(campaign.note, /no fee rule/);
    const gb = dealTypeCells({ code: "GB", managedIntroductionEnabled: false, managedNegotiationEnabled: false, rules });
    assert.equal(gb.find((cell) => cell.level === "managed_intro")!.note, "Off");
    assert.ok(gb.filter((cell) => !cell.switchable).every((cell) => cell.on), "standard types are open in every Live country");
  });

  it("has one page for pricing rules and policies, and no Country deal rules", () => {
    const owner = readFileSync("src/app/admin/payment-settings/owner.ts", "utf8");
    assert.equal(owner.includes('id: "fees"'), false);
    const page = readFileSync("src/app/admin/payment-settings/page.tsx", "utf8");
    const pricing = page.slice(page.indexOf('section === "tax"'));
    for (const panel of ["PricingPanel", "TaxPoliciesPanel", "AdminFeesPanel", "DealTypesPanel", "PeerCollaborationPanel", "PaymentSwitchesPanel"]) {
      assert.match(pricing, new RegExp(`<${panel}`), panel);
    }
    const settings = readFileSync("src/app/admin/marketplace/deal-settings.tsx", "utf8");
    assert.equal(settings.includes("CountryDealRulesSection"), false);
    assert.match(settings, /Save deal rules/);
    assert.equal(settings.includes('name="financialReports"'), false);
    const rules = readFileSync("src/app/admin/payment-settings/deal-rules-panel.tsx", "utf8");
    for (const moved of ["DepositBandsSection", "AttributionSection", "ProviderSection"]) assert.equal(rules.includes(moved), false, moved);
    assert.match(readFileSync("src/app/admin/jobs/page.tsx", "utf8"), /action={actionRunSweepNow}/);
    assert.match(readFileSync("src/app/admin/matching/page.tsx", "utf8"), /<AttributionSection/);
    assert.match(readFileSync("src/app/admin/contract-ledger/page.tsx", "utf8"), /name="financial_reports"/);
    assert.match(readFileSync("src/app/admin/plans/page.tsx", "utf8"), /name="collab_os_v1"/);
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const jurisdiction = schema.slice(schema.indexOf("model CollaborationJurisdiction"), schema.indexOf("model CountryLegalReview"));
    assert.equal(jurisdiction.includes("reviewWindowHours"), false);
  });
});
