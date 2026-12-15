import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PLAN_ENTITLEMENTS,
  applyFeatureRows,
  cardChrome,
  contactDecision,
  cardShellClasses,
  decideCount,
  limitsToFeatureRows,
} from "./entitlements";

describe("entitlement catalog", () => {
  it("round-trips each launch plan through feature rows", () => {
    for (const code of ["STARTER", "PLUS", "PRO"] as const) {
      const restored = applyFeatureRows(
        PLAN_ENTITLEMENTS.STARTER,
        limitsToFeatureRows(PLAN_ENTITLEMENTS[code]),
      );
      assert.deepEqual(restored, PLAN_ENTITLEMENTS[code]);
    }
  });

  it("lets a stored social-link limit replace the launch default", () => {
    const starter = limitsToFeatureRows(PLAN_ENTITLEMENTS.STARTER);
    const patched = starter.map((row) =>
      row.featureKey === "card.social_links.max" ? { ...row, limitInt: 2 } : row,
    );
    const limits = applyFeatureRows(PLAN_ENTITLEMENTS.STARTER, patched);
    assert.equal(limits.socialLinksMax, 2);
    assert.equal(limits.standardQr, false);
  });

  it("applies a later override after the plan rows", () => {
    const plan = applyFeatureRows(
      PLAN_ENTITLEMENTS.STARTER,
      limitsToFeatureRows(PLAN_ENTITLEMENTS.STARTER),
    );
    const merged = applyFeatureRows(plan, [
      { featureKey: "card.qr.enabled", enabled: true, limitInt: null, valueText: null },
    ]);
    assert.equal(plan.standardQr, false);
    assert.equal(merged.standardQr, true);
  });

  it("ignores invalid enum values", () => {
    const limits = applyFeatureRows(PLAN_ENTITLEMENTS.PLUS, [
      { featureKey: "card.custom_theme.level", enabled: true, valueText: "gold-everywhere" },
    ]);
    assert.equal(limits.themes, "limited");
  });
});

describe("entitlement decisions", () => {
  it("allows a starter specialty count inside the limit", () => {
    assert.deepEqual(decideCount(PLAN_ENTITLEMENTS.STARTER, "specialtiesMax", 1, "STARTER"), {
      ok: true,
    });
  });

  it("denies a second starter specialty and points at Plus", () => {
    assert.deepEqual(decideCount(PLAN_ENTITLEMENTS.STARTER, "specialtiesMax", 2, "STARTER"), {
      ok: false,
      feature: "card.specialties.max",
      limit: 1,
      upgradePlanCode: "PLUS",
      upgradePlanLabel: "Plus",
    });
  });

  it("points at the saved plan that fits, not the launch values", () => {
    const ladder = [
      { code: "STARTER", label: "Starter", limits: PLAN_ENTITLEMENTS.STARTER },
      { code: "PLUS", label: "Plus", limits: { ...PLAN_ENTITLEMENTS.PLUS, specialtiesMax: 1 } },
      { code: "GOLD", label: "Gold", limits: { ...PLAN_ENTITLEMENTS.PRO, specialtiesMax: 4 } },
    ];
    const decision = decideCount(PLAN_ENTITLEMENTS.STARTER, "specialtiesMax", 2, "STARTER", ladder);
    assert.equal(decision.ok, false);
    if (!decision.ok) assert.equal(decision.upgradePlanLabel, "Gold");
  });
});

describe("card chrome", () => {
  it("hides QR and gold on starter limits", () => {
    const chrome = cardChrome(PLAN_ENTITLEMENTS.STARTER);
    assert.equal(chrome.tier, "starter");
    assert.equal(chrome.elevated, false);
    assert.equal(chrome.showQr, false);
    assert.equal(chrome.gold, false);
    assert.equal(chrome.showShortlink, false);
    assert.equal(chrome.ctaLabel, "Contact →");
    const shell = cardShellClasses(chrome);
    assert.match(shell.root, /bg-white/);
    assert.doesNotMatch(shell.root, /bg-pro|bg-plus|ring-gold/);
  });

  it("shows a standard QR on plus limits without gold and with distinct elevated chrome", () => {
    const chrome = cardChrome(PLAN_ENTITLEMENTS.PLUS);
    assert.equal(chrome.tier, "plus");
    assert.equal(chrome.premium, false);
    assert.equal(chrome.elevated, true);
    assert.equal(chrome.showQr, true);
    assert.equal(chrome.dynamicQr, false);
    assert.equal(chrome.gold, false);
    assert.equal(chrome.showShortlink, true);
    assert.equal(chrome.ctaLabel, "Work With Me →");
    assert.equal(chrome.ctaInvite, true);
    const shell = cardShellClasses(chrome);
    assert.match(shell.root, /bg-plus/);
    assert.doesNotMatch(shell.root, /ring-gold|bg-pro|bg-white /);
    const starterShell = cardShellClasses(cardChrome(PLAN_ENTITLEMENTS.STARTER));
    assert.notEqual(shell.root, starterShell.root);
  });

  it("follows Collaboration CTA, Contact and Platform branding rows, not the theme", () => {
    const off = cardChrome({ ...PLAN_ENTITLEMENTS.PRO, collabCta: false });
    assert.equal(off.ctaLabel, "Contact →");
    assert.equal(off.ctaInvite, false);
    const closed = cardChrome({ ...PLAN_ENTITLEMENTS.PRO, contactInquiry: "none" });
    assert.equal(closed.ctaLabel, "View profile →");
    assert.equal(closed.ctaInvite, false);
    assert.equal(cardChrome(PLAN_ENTITLEMENTS.STARTER).branding, "visible");
    assert.equal(cardChrome(PLAN_ENTITLEMENTS.PRO).branding, "minimal");
  });

  it("decides contact from the Contact row", () => {
    assert.equal(contactDecision("none", "invitation").ok, false);
    assert.equal(contactDecision("limited", "invitation").ok, true);
    assert.equal(contactDecision("limited", "inquiry").ok, false);
    assert.equal(contactDecision("full", "inquiry").ok, true);
  });

  it("uses gold only when the theme entitlement is full", () => {
    const chrome = cardChrome(PLAN_ENTITLEMENTS.PRO);
    assert.equal(chrome.tier, "pro");
    assert.equal(chrome.premium, true);
    assert.equal(chrome.elevated, true);
    assert.equal(chrome.gold, true);
    assert.equal(chrome.dynamicQr, true);
    assert.equal(chrome.ctaLabel, "Work With Me →");
    const shell = cardShellClasses(chrome);
    assert.match(shell.root, /bg-pro/);
    assert.match(shell.root, /ring-gold/);
  });
});
