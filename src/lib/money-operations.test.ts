import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(path, "utf8");

describe("Money operations joins Payouts & releases and Finance", () => {
  it("one page with Releases, Exceptions and Refunds tabs", () => {
    const page = read("src/app/admin/marketplace/page.tsx");
    assert.match(page, /Money operations/);
    for (const id of ["releases", "exceptions", "refunds"]) assert.match(page, new RegExp(`id: "${id}"`));
    assert.match(page, /requireAnyAdminModule\(\["marketplace", "payouts", "collab_finance"\]\)/);
    assert.match(page, /<MoneyExceptions/);
    assert.match(page, /<MoneyRefunds/);
  });

  it("old Finance URL forwards to the right tab and the sidebar has one entry", () => {
    const finance = read("src/app/admin/finance/page.tsx");
    assert.match(finance, /query\.settlement \|\| query\.queued \? "refunds" : "exceptions"/);
    const layout = read("src/app/admin/layout.tsx");
    assert.equal(layout.includes('href: "/admin/finance"'), false);
    assert.match(layout, /label: "Money operations"/);
  });

  it("money actions return to Money operations, not Finance", () => {
    for (const file of ["src/app/admin/marketplace/actions.ts", "src/app/payments/standard-actions.ts"]) {
      assert.equal(read(file).includes("/admin/finance"), false, file);
    }
  });

  it("revenue-share wording is gone", () => {
    assert.equal(read("src/app/admin/marketplace/page.tsx").includes("Revenue-share"), false);
  });
});

describe("Billing settings dialog removed", () => {
  it("Stripe pieces live on Providers, paid mentorship on the Mentorship rules", () => {
    const activity = read("src/app/admin/billing/billing-activity.tsx");
    assert.equal(activity.includes("Billing settings"), false);
    assert.equal(activity.includes("paid_mentoring"), false);
    assert.match(read("src/app/admin/payment-settings/page.tsx"), /<StripeBillingPanel/);
    const panel = read("src/app/admin/payment-settings/stripe-billing-panel.tsx");
    // Webhook status reads the saved secret too, not only the environment.
    assert.match(panel, /stripeWebhookSecret\(\)/);
    assert.match(read("src/app/admin/collaboration-ops/actions.ts"), /setProductSwitch\("paid_mentoring"/);
    assert.equal(read("src/app/admin/billing/actions.ts").includes('"paid_mentoring"'), false);
  });
});

describe("KYC page tabs", () => {
  it("has Review queue, Businesses, Country setup (with Smile ID) and Sanctions", () => {
    const page = read("src/app/admin/kyc/page.tsx");
    for (const label of ["Review queue", "Businesses", "Country setup", "Sanctions"]) assert.match(page, new RegExp(`label: "${label}"`));
    const countries = page.slice(page.indexOf('{tab === "countries"'), page.indexOf('{tab === "sanctions"'));
    assert.match(countries, /<KycVendorsPanel/);
    assert.match(page, /influencerPayoutReady/);
  });

  it("each KYC action returns to its own tab", () => {
    const actions = read("src/app/admin/kyc/actions.ts");
    assert.equal(/\/admin\/kyc\?(?!tab=)/.test(actions), false);
    assert.match(actions, /\/admin\/kyc\?tab=countries&saved=smile-id/);
    assert.match(actions, /\/admin\/kyc\?tab=businesses&saved=business-/);
  });
});

describe("Managed matching absorbs Intelligence", () => {
  it("tabs Queue, Intros, Opt-ins, Insights; Intelligence URL forwards", () => {
    const page = read("src/app/admin/matching/page.tsx");
    for (const label of ["Queue", "Intros", "Opt-ins", "Insights"]) assert.match(page, new RegExp(`label: "${label}"`));
    assert.match(page, /<IntelligenceInsights/);
    assert.match(read("src/app/admin/intelligence/page.tsx"), /redirect\(`\/admin\/matching\?tab=insights/);
    assert.equal(read("src/app/admin/layout.tsx").includes('href: "/admin/intelligence"'), false);
  });
});

describe("Trust & Disputes tabs", () => {
  it("Open, Resolved, Attribution claims, Settings with paging; no file clean-up on page load", () => {
    const page = read("src/app/admin/trust/page.tsx");
    for (const id of ["open", "resolved", "claims", "settings"]) assert.match(page, new RegExp(`id: "${id}"`));
    assert.match(page, /PAGE_SIZE = 20/);
    assert.equal(page.includes("purgeLegacyDemoJsonFiles"), false);
    assert.match(read("src/lib/jobs.ts"), /purgeLegacyDemoJsonFiles\(\)/);
  });
});

describe("One Email page", () => {
  it("Connection, Templates and Health tabs; no channel switch, older drafts or SMS fields; support address on Support", () => {
    for (const file of ["src/app/admin/mail/page.tsx", "src/app/admin/mail/templates/page.tsx", "src/app/admin/mail/health/page.tsx"]) {
      assert.match(read(file), /<MailTabs active=/);
    }
    const connection = read("src/app/admin/mail/page.tsx");
    for (const gone of ["Communication channels", "Older message drafts", "bodySms", "supportEmail"]) assert.equal(connection.includes(gone), false, gone);
    const layout = read("src/app/admin/layout.tsx");
    assert.equal(layout.includes('"/admin/mail/templates"'), false);
    assert.equal(layout.includes('"/admin/mail/health"'), false);
    assert.match(read("src/app/admin/support/page.tsx"), /name="supportEmail"/);
    assert.equal(read("src/app/admin/mail/templates/page.tsx").includes("79 messages"), false);
  });
});

describe("Taxonomy & search", () => {
  it("tabs Specialties, Synonyms, Discover filters, Search index; Search URL forwards; env host warning", () => {
    const page = read("src/app/admin/taxonomy/page.tsx");
    for (const label of ["Specialties", "Synonyms", "Discover filters", "Search index"]) assert.match(page, new RegExp(`label: "${label}"`));
    assert.match(read("src/app/admin/search/page.tsx"), /redirect\(`\/admin\/taxonomy\?/);
    assert.match(read("src/app/admin/search/search-panel.tsx"), /MEILI_HOST is set/);
    assert.equal(read("src/app/admin/layout.tsx").includes('href: "/admin/search"'), false);
  });
});
