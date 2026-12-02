import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { activityTitle, healthState, humanizeKey } from "./admin-dashboard";
import { isBusinessPlanCode } from "./admin-accounts";
import { timeAgo } from "./provider-health";
import { cleanAllowedHosts, isIpHost } from "./short-link";

describe("admin dashboard health", () => {
  it("shows ready collaboration payments as operational (was always Attention)", () => {
    assert.equal(
      healthState({ key: "marketplace", title: "", label: "Ready: Stripe collection and milestone payouts." }),
      "ok",
    );
    assert.equal(healthState({ key: "marketplace", title: "", label: "Not ready: connect Stripe." }), "attention");
  });

  it("marks Stripe test keys as test mode, not operational", () => {
    assert.equal(healthState({ key: "payment", title: "", label: "Stripe is in test mode: no real money is taken (sandbox)." }), "test");
    assert.equal(healthState({ key: "payment", title: "", label: "Stripe live secret is set." }), "ok");
    assert.equal(healthState({ key: "payment", title: "", label: "Stripe secret is not set." }), "attention");
  });

  it("checks the signing channel for real and hides internal ids in activity", () => {
    const src = readFileSync("src/lib/admin-dashboard.ts", "utf8");
    assert.equal(src.includes("signingCount >= 0"), false);
    assert.match(src, /kind: "signing", enabled: true/);
    assert.match(src, /contains: "login"/);
    assert.equal(activityTitle("tax.rule_saved"), "Tax rule saved");
    assert.equal(humanizeKey("PlanFeatureEntitlement"), "Plan Feature Entitlement");
  });

  it("prints webhook times as relative time", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    assert.equal(timeAgo("2026-11-28T12:00:00Z", now), "4 days ago");
    assert.equal(timeAgo("2026-12-02T11:30:00Z", now), "30 min ago");
  });
});

describe("admin accounts", () => {
  it("treats business and agency codes as workspace plans", () => {
    assert.equal(isBusinessPlanCode("BUSINESS_FREE"), true);
    assert.equal(isBusinessPlanCode("AGENCY"), true);
    assert.equal(isBusinessPlanCode("STARTER"), false);
    const src = readFileSync("src/lib/admin-accounts.ts", "utf8");
    assert.match(src, /workspacePlans\.get\(user\.id\)/);
    assert.match(src, /verifiedKyc \/ influencers/);
    assert.equal(readFileSync("src/components/admin-accounts-ui.tsx", "utf8").includes("Handle on the account record"), false);
  });
});

describe("short link hosts", () => {
  it("drops raw IP addresses from the redirect allow list", () => {
    assert.equal(isIpHost("52.4.214.82"), true);
    assert.equal(isIpHost("influrios.com"), false);
    assert.deepEqual(cleanAllowedHosts("influrios.com\n52.4.214.82, www.influrios.com"), ["influrios.com", "www.influrios.com"]);
  });
});
