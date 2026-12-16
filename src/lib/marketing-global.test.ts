import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { CHALLENGE_PURPOSES } from "./marketing/codes";
import { conceptPartnerIds, conceptPlan, conceptVisitor, parseConceptInput, type ConceptInput } from "./marketing/concept";
import { demoSeedSet, type DemoProfile } from "./marketing/demo";
import { resolveCountry } from "./countries";

const demos: DemoProfile[] = demoSeedSet().map((row, index) => ({ ...row, id: `d${index}`, status: "active" }));
const base = { homeCountry: "United States", specialty: "food", language: "English", format: "short_video" };
const two: ConceptInput = { homeCountry: "US", targetCountries: ["NG", "GH"], specialty: "food", language: "English", format: "short_video" };

describe("global page input", () => {
  it("takes a home country with one or two target countries", () => {
    const one = parseConceptInput({ ...base, target1: "NG" });
    assert.ok(one.ok && one.value.targetCountries.join() === "NG" && one.value.homeCountry === "US");
    const both = parseConceptInput({ ...base, target1: "Nigeria", target2: "GH" });
    assert.ok(both.ok && both.value.targetCountries.join() === "NG,GH");
  });
  it("rejects a target that repeats the home country or the other target", () => {
    const home = parseConceptInput({ ...base, target1: "US" });
    assert.ok(!home.ok && /different from your home country/.test(home.message));
    const dup = parseConceptInput({ ...base, target1: "NG", target2: "Nigeria" });
    assert.ok(!dup.ok && /two different/.test(dup.message));
  });
  it("needs a target, a known specialty, language and format", () => {
    assert.equal(parseConceptInput({ ...base }).ok, false);
    assert.equal(parseConceptInput({ ...base, target1: "Atlantis" }).ok, false);
    assert.equal(parseConceptInput({ ...base, target1: "NG", specialty: "nope" }).ok, false);
    assert.equal(parseConceptInput({ ...base, target1: "NG", language: "Klingon" }).ok, false);
    assert.equal(parseConceptInput({ ...base, target1: "NG", format: "hologram" }).ok, false);
  });
});

describe("concept plan", () => {
  const visitor = conceptVisitor("v", two, "@amara");
  it("has one partner per target country, each in that country, through the main engine", () => {
    const plan = conceptPlan(visitor, two, demos);
    assert.equal(plan.roles.length, 2);
    for (const role of plan.roles) {
      assert.ok(role.partner, `no partner in ${role.country}`);
      const demo = demos.find((row) => row.id === role.partner!.id)!;
      assert.equal(resolveCountry(demo.country)?.code, role.country);
      assert.equal(demo.kind, "influencer");
    }
    assert.notEqual(plan.roles[0]!.partner!.id, plan.roles[1]!.partner!.id);
    assert.equal(plan.title, "One dish, three cities");
    assert.ok(plan.deliverables.length >= 3);
  });
  it("works for two countries in total", () => {
    const single = { ...two, targetCountries: ["NG"] };
    const plan = conceptPlan(conceptVisitor("v", single), single, demos);
    assert.equal(plan.roles.length, 1);
    assert.equal(plan.title, "One dish, two cities");
  });
  it("leaves a role open where no partner fits", () => {
    const plan = conceptPlan(visitor, { ...two, targetCountries: ["NG", "FR"] }, demos);
    assert.ok(plan.roles[0]!.partner);
    assert.equal(plan.roles[1]!.partner, null);
    assert.equal(conceptPlan(visitor, two, []).roles.every((role) => role.partner === null), true);
  });
  it("keeps the first-shown partners on reload", () => {
    const plan = conceptPlan(visitor, two, demos);
    const ids = conceptPartnerIds(plan);
    const again = conceptPlan(visitor, two, demos, ids);
    assert.deepEqual(conceptPartnerIds(again), ids);
  });
});

describe("global page wiring", () => {
  const page = (readFileSync("src/app/global-collab/view.tsx", "utf8") + readFileSync("src/app/global-collab/page.tsx", "utf8"));
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  it("is behind its own switch, off by default", () => {
    assert.match(page, /if \(!settings\.globalIntakeEnabled\) notFound\(\)/);
    assert.match(schema, /globalIntakeEnabled Boolean @default\(false\)/);
  });
  it("uses the agreed labels and saves by email code", () => {
    assert.match(page, /POSSIBLE_COLLABORATIONS_TITLE/);
    assert.match(page, /Save my concept/);
    assert.match(page, /Email me a verification code/);
    assert.match(page, /Verify email/);
    assert.match(page, /Finish signup/);
    assert.doesNotMatch(page, />[^<]*\b(Demo|verified)\b/i);
    assert.ok(CHALLENGE_PURPOSES.includes("concept_save") && CHALLENGE_PURPOSES.includes("concept_return"));
  });
  it("keeps concepts in the marketing store", () => {
    const block = schema.slice(schema.indexOf("model MarketingGlobalConcept"), schema.indexOf("model MarketingBusinessDraft"));
    assert.match(block, /account\s+MarketingAccount\?/);
    assert.doesNotMatch(block, /\sUser\s/);
  });
});
