import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, describe, it } from "node:test";
import { prisma } from "./db";
import { countryLegalFor, countryLegalHistory, legalApprovedCodes, legalHoldReason, saveCountryLegalReview, withCountryLegal } from "./country-legal";
import { liveCountryOptions, notLiveCountryError, setLaunchStatusesForTests } from "./launch-countries";

const code = "AX";
const docKey = `legal-test-${Date.now().toString(36)}`;

describe("legal review per country (Legal -> Countries)", () => {
  after(async () => {
    await prisma.countryLegalReview.deleteMany({ where: { countryCode: code } });
    await prisma.legalDocument.deleteMany({ where: { documentKey: docKey } });
    setLaunchStatusesForTests(undefined);
  });

  it("holds a country back unless the review is Approved and in effect", () => {
    const now = new Date("2027-03-10T12:00:00Z");
    assert.equal(legalHoldReason({ status: "PENDING", effectiveFrom: null, effectiveTo: null }, now), "Legal review pending");
    assert.equal(legalHoldReason({ status: "BLOCKED", effectiveFrom: null, effectiveTo: null }, now), "Legal review blocked");
    assert.equal(legalHoldReason({ status: "APPROVED", effectiveFrom: null, effectiveTo: null }, now), null);
    assert.equal(legalHoldReason({ status: "APPROVED", effectiveFrom: new Date("2027-04-01T00:00:00Z"), effectiveTo: null }, now), "Legal approval not in effect yet");
    assert.equal(legalHoldReason({ status: "APPROVED", effectiveFrom: null, effectiveTo: new Date("2027-03-10T00:00:00Z") }, now), null, "the end day counts");
    assert.equal(legalHoldReason({ status: "APPROVED", effectiveFrom: null, effectiveTo: new Date("2027-03-09T00:00:00Z") }, now), "Legal approval expired");
  });

  it("treats a country with no review as Pending", async () => {
    await prisma.countryLegalReview.deleteMany({ where: { countryCode: code } });
    assert.equal((await countryLegalFor(code)).status, "PENDING");
    assert.equal((await legalApprovedCodes()).has(code), false);
  });

  it("needs a reason and the required documents published before Approving", async () => {
    const base = { countryCode: code, requiredDocumentKeys: [docKey], actor: "legal@test" };
    assert.equal((await saveCountryLegalReview({ ...base, status: "APPROVED", reason: "short" })).ok, false, "reason too short");
    assert.equal((await saveCountryLegalReview({ ...base, status: "MAYBE", reason: "Reviewed with counsel" })).ok, false);
    assert.equal((await saveCountryLegalReview({ ...base, status: "APPROVED", effectiveFrom: "2027-02-01", effectiveTo: "2027-01-01", reason: "Reviewed with counsel" })).ok, false);
    const missing = await saveCountryLegalReview({ ...base, status: "APPROVED", reason: "Reviewed with counsel" });
    assert.equal(missing.ok, false);
    assert.match(missing.ok ? "" : missing.error, new RegExp(docKey));
    // Pending can be saved with requirements still missing.
    assert.equal((await saveCountryLegalReview({ ...base, status: "PENDING", reason: "Waiting for local terms" })).ok, true);

    // A document published for another country does not count; one for this country does.
    await prisma.legalDocument.create({ data: { documentKey: docKey, title: "Local terms", version: "1", effectiveDate: new Date(), jurisdiction: "FI", featureTrigger: "public", category: "core", publishedStatus: "published", bodyText: "x", documentHash: "x" } });
    assert.equal((await saveCountryLegalReview({ ...base, status: "APPROVED", reason: "Reviewed with counsel" })).ok, false);
    await prisma.legalDocument.create({ data: { documentKey: docKey, title: "Local terms", version: "2", effectiveDate: new Date(), jurisdiction: code, featureTrigger: "public", category: "core", publishedStatus: "published", bodyText: "y", documentHash: "y" } });
    const approved = await saveCountryLegalReview({ ...base, status: "APPROVED", reason: "Reviewed with counsel", notes: "Local terms v2" });
    assert.equal(approved.ok, true);
    assert.equal((await legalApprovedCodes()).has(code), true);

    const history = await countryLegalHistory(code);
    assert.equal(history[0].from, "PENDING");
    assert.equal(history[0].to, "APPROVED");
    assert.equal(history[0].reason, "Reviewed with counsel");
    const [withLegal] = await withCountryLegal([{ code }]);
    assert.equal(withLegal.legalReviewStatus, "APPROVED");
    assert.equal(withLegal.capabilityNotes, "Local terms v2");
  });

  it("offers only Live countries on sign-up and profile forms", async () => {
    setLaunchStatusesForTests(new Map([["US", "live"], ["NG", "off"]]));
    const options = await liveCountryOptions();
    assert.deepEqual(options.map((row) => row.code), ["US"]);
    assert.equal(await notLiveCountryError("Nigeria"), "Influrios is not open in Nigeria yet. Choose a country from the list.");
    assert.equal(await notLiveCountryError("United States"), null);
    assert.equal(await notLiveCountryError(""), null);
    setLaunchStatusesForTests(undefined);
  });

  it("keeps legal on Legal: not on Country deal rules or Social, read only on Country routes", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const jurisdiction = schema.slice(schema.indexOf("model CollaborationJurisdiction"), schema.indexOf("model CountryLegalReview"));
    assert.equal(jurisdiction.includes("legalReviewStatus"), false);
    const dealRules = readFileSync("src/app/admin/marketplace/deal-settings.tsx", "utf8");
    assert.equal(dealRules.includes('name="legalReviewStatus"'), false);
    const social = readFileSync("src/app/admin/social/page.tsx", "utf8");
    assert.equal(social.includes("actionSaveSocialPolicy"), false);
    const legal = readFileSync("src/app/admin/legal/page.tsx", "utf8");
    assert.match(legal, /actionSaveCountryLegal/);
    assert.match(legal, /actionSaveSocialAgreement/);
    assert.match(legal, /name="saveAs" value="draft"/);
    const actions = readFileSync("src/app/admin/legal/actions.ts", "utf8");
    assert.match(actions, /verifyAdminStepUp\(session/);
    const routes = readFileSync("src/app/admin/payment-settings/country-routes-panel.tsx", "utf8");
    assert.match(routes, /legalApproved: legalHold === null/);
    for (const file of ["src/components/business-signup-form.tsx", "src/app/get-your-card/view.tsx", "src/components/settings-editors.tsx"]) {
      assert.match(readFileSync(file, "utf8"), /options=\{/, file);
    }
  });
});
