import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  feeRuleReview,
  normalizePaymentSettingsSection,
  paymentSettingsHref,
  visiblePaymentSettingsSections,
} from "@/app/admin/payment-settings/owner";
import type { AdminModule } from "@/lib/admin-auth";

describe("payment settings owner", () => {
  it("uses one Payment settings entry and the T12 sections", () => {
    const layout = readFileSync("src/app/admin/layout.tsx", "utf8");
    assert.match(layout, /label: "Payment settings"/);
    assert.equal(layout.includes('href: "/admin/fees"'), false);
    assert.equal(layout.includes('href: "/admin/corridors"'), false);
    assert.equal(layout.includes('href: "/admin/gateways"'), false);
    assert.equal(layout.includes('href: "/admin/payment-switches"'), false);
    const owner = readFileSync("src/app/admin/payment-settings/owner.ts", "utf8");
    assert.match(owner, /label: "Providers"/);
    assert.match(owner, /label: "Country routes"/);
    assert.match(owner, /label: "Pricing & policies"/);
    assert.equal(owner.includes('label: "Fees & policies"'), false, "one page for pricing rules and policies");
    const page = readFileSync("src/app/admin/payment-settings/page.tsx", "utf8");
    assert.match(page, /AdminGatewaysPanel/);
    assert.match(page, /CountryRoutesPanel/);
    assert.match(page, /AdminFeesPanel/);
    assert.match(page, /PaymentSwitchesPanel/);
    const routes = readFileSync("src/app/admin/payment-settings/country-routes-panel.tsx", "utf8");
    assert.match(routes, /Add country route/);
    assert.match(routes, /Country groups/);
    assert.equal(routes.includes("holdingProviderCode"), false);
    // Route versions drove no money and were retired from Country routes.
    assert.equal(page.includes("RouteVersionPanel"), false);
  });

  it("keeps old payment admin paths on the matching section", () => {
    assert.equal(normalizePaymentSettingsSection("gateways"), "providers");
    assert.equal(normalizePaymentSettingsSection("corridors"), "routes");
    assert.equal(normalizePaymentSettingsSection("switches"), "tax");
    assert.equal(normalizePaymentSettingsSection("fees"), "tax");
    assert.equal(normalizePaymentSettingsSection("billing"), undefined);
    assert.equal(
      paymentSettingsHref("tax", { saved: "rule", section: "routes" }, "payment-switches"),
      "/admin/payment-settings?section=tax&saved=rule#payment-switches",
    );
    const commerceOnly = (module: AdminModule) => module === "commerce";
    assert.deepEqual(visiblePaymentSettingsSections(commerceOnly), ["tax"]);
    assert.deepEqual(visiblePaymentSettingsSections((module) => module === "discounts"), ["discounts"]);
    assert.deepEqual(visiblePaymentSettingsSections((module) => module === "tax"), ["tax"]);
  });

  it("reviews the route and the fee rule before they are saved", () => {
    const fee = new FormData();
    fee.set("name", "Activation");
    fee.set("purpose", "business_platform_fee");
    fee.set("payer", "brand");
    fee.set("jurisdiction", "US");
    fee.set("method", "percent");
    const preview = feeRuleReview(fee);
    assert.equal(preview.title, "Fee rule and impact preview");
    assert.match(preview.note, /signed snapshots remain unchanged/);
    assert.equal(preview.lines.find((row) => row.label === "Country")?.value, "US");
  });
});
