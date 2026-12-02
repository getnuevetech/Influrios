import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { formatListingBudget } from "./marketplace-listings";
import { looksLikeTestData, SAMPLE_SHORT_SLUGS } from "./test-data-cleanup";

describe("test data clean-up (X2)", () => {
  it("spots test and sample names without catching ordinary words", () => {
    assert.equal(looksLikeTestData("Test Invites again - ensure claude fix works"), true);
    assert.equal(looksLikeTestData("E2E test public request 1122-0725"), true);
    assert.equal(looksLikeTestData("IPS19 Auth Coverage"), true);
    assert.equal(looksLikeTestData("Fashion to Tech Campaign and Onboarding"), false);
    assert.equal(looksLikeTestData("Latest skincare drop"), false);
    assert.equal(looksLikeTestData("Ag Olomola"), false);
    assert.deepEqual(SAMPLE_SHORT_SLUGS, ["daniel", "jordan", "sofia", "marcus", "priya"]);
  });

  it("only changes ticked items that are still candidates and never deletes agreements", () => {
    const src = readFileSync("src/lib/test-data-cleanup.ts", "utf8");
    assert.match(src, /chosen\.filter\(\(id\) => allowed\.has\(id\)\)/);
    assert.equal(/contractDocument\.(delete|update)/.test(src), false);
    assert.equal(/collaborationFunding\.(delete|update)/.test(src), false);
  });
});

describe("listings (ML1)", () => {
  it("shows a bare budget number in dollars and leaves text as typed", () => {
    assert.equal(formatListingBudget("1200"), "$1,200");
    assert.equal(formatListingBudget("five hundred"), "five hundred");
    assert.equal(formatListingBudget(""), "");
  });
});

describe("admin content pages", () => {
  it("regroups the sidebar and hides Agency", () => {
    const layout = readFileSync("src/app/admin/layout.tsx", "utf8");
    assert.equal(layout.includes('href: "/admin/agency"'), false);
    assert.match(layout, /href: "\/admin\/cleanup"/);
    assert.match(layout, /name: "Money"/);
    assert.equal(layout.includes("Search (Meilisearch)"), false);
  });

  it("drops the dead plan fields, folds FAQ answers and flags duplicate legal versions", () => {
    assert.equal(readFileSync("src/app/admin/business-landing/page.tsx", "utf8").includes('name="planCode"'), false);
    assert.match(readFileSync("src/app/admin/faq/page.tsx", "utf8"), /<details key=\{entry\.id\}/);
    assert.match(readFileSync("src/app/admin/legal/page.tsx", "utf8"), /duplicates\.length/);
  });

  it("removes claims the product can't back yet and unpublishes agency FAQs", () => {
    const sql = readFileSync("prisma/migrations/20261202050000_claims_copy/migration.sql", "utf8");
    assert.match(sql, /leading global brands/);
    assert.match(sql, /"audience" = 'agency'/);
    assert.equal(readFileSync("src/lib/landing-pages.ts", "utf8").includes("AI-powered"), false);
  });

  it("fills homepage match cards from pairs where both said yes", () => {
    assert.match(readFileSync("src/app/page.tsx", "utf8"), /connectedPairingsForHomepage/);
  });
});
