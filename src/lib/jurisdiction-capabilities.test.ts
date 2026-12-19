import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  allowedServiceLevels,
  asLegalReviewStatus,
  capabilitiesFromJurisdictionRow,
  enteredLegalReviewStatus,
  evaluatePrefundCapabilities,
  capabilityDateInputValue,
  parseCapabilityDate,
  scheduleKindAllowed,
  serviceLevelAllowedByJurisdiction,
  type JurisdictionCapabilities,
} from "./jurisdiction-capabilities";

function caps(overrides: Partial<JurisdictionCapabilities> = {}): JurisdictionCapabilities {
  return {
    protectedPaymentsEnabled: true,
    escrowTermAllowed: false,
    managedIntroductionEnabled: false,
    managedNegotiationEnabled: false,
    legalReviewStatus: "APPROVED",
    ...overrides,
  };
}

describe("jurisdiction capability parsing", () => {
  it("normalizes legal review and provider ids", () => {
    assert.equal(asLegalReviewStatus("approved"), "APPROVED");
    assert.equal(asLegalReviewStatus("nope"), "PENDING");
    assert.equal(asLegalReviewStatus(""), "PENDING");
    assert.equal(asLegalReviewStatus(null), "PENDING");
    const missing = enteredLegalReviewStatus("");
    assert.equal(missing.ok, false);
    const chosen = enteredLegalReviewStatus("blocked");
    assert.equal(chosen.ok, true);
    if (chosen.ok) assert.equal(chosen.status, "BLOCKED");
    const end = parseCapabilityDate("2026-11-08");
    assert.equal(end?.toISOString(), "2026-11-08T00:00:00.000Z");
    assert.equal(parseCapabilityDate(""), null);
    assert.throws(() => parseCapabilityDate("11/08/2026"), /YYYY-MM-DD/);
    assert.equal(capabilityDateInputValue(end), "2026-11-08");
    const actions = readFileSync("src/app/admin/marketplace/actions.ts", "utf8");
    assert.match(actions, /\/admin\/payment-settings\?section=deal-rules&mktSaved=jurisdiction/);
    assert.equal(actions.includes('redirect("/admin/marketplace?saved=jurisdiction")'), false);
  });

  it("maps a jurisdiction row with safe defaults", () => {
    const row = capabilitiesFromJurisdictionRow({
      protectedPaymentsEnabled: true,
      escrowTermAllowed: false,
    });
    assert.equal(row.legalReviewStatus, "PENDING");
    assert.equal(
      capabilitiesFromJurisdictionRow({
        protectedPaymentsEnabled: true,
        escrowTermAllowed: false,
        legalReviewStatus: "APPROVED",
      }).legalReviewStatus,
      "APPROVED",
    );

    const actions = readFileSync("src/app/admin/marketplace/actions.ts", "utf8");
    const page = readFileSync("src/app/admin/marketplace/page.tsx", "utf8");
    const capsSource = readFileSync("src/lib/jurisdiction-capabilities.ts", "utf8");
    assert.equal(actions.includes('?? "APPROVED"'), false);
    assert.equal(actions.includes('?? "USD"'), false);
    assert.equal(actions.includes('?? "primary"'), false);
    assert.equal(actions.includes("?? 2"), false);
    assert.equal(page.includes('defaultValue="PENDING"'), false);
    assert.equal(page.includes('defaultValue="USD"'), false);
    assert.equal(page.includes('defaultValue="primary"'), false);
    assert.equal(capsSource.includes('?? "APPROVED"'), false);
  });
});

describe("managed-mode gates (Dev §24)", () => {
  it("refuses managed intro even when a fee rule would exist", () => {
    const blocked = serviceLevelAllowedByJurisdiction(caps(), "managed_intro");
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.match(blocked.error, /not enabled/i);

    const pending = serviceLevelAllowedByJurisdiction(
      caps({ managedIntroductionEnabled: true, legalReviewStatus: "PENDING" }),
      "managed_intro",
    );
    assert.equal(pending.ok, false);

    const allowed = serviceLevelAllowedByJurisdiction(
      caps({ managedIntroductionEnabled: true }),
      "managed_intro",
    );
    assert.equal(allowed.ok, true);
  });

  it("gates managed campaign behind managedNegotiationEnabled", () => {
    const blocked = serviceLevelAllowedByJurisdiction(caps(), "managed_campaign");
    assert.equal(blocked.ok, false);
    const allowed = serviceLevelAllowedByJurisdiction(
      caps({ managedNegotiationEnabled: true }),
      "managed_campaign",
    );
    assert.equal(allowed.ok, true);
  });

  it("always allows contracted / discovery when legal review is not blocked", () => {
    assert.equal(serviceLevelAllowedByJurisdiction(caps(), "contracted").ok, true);
    assert.equal(serviceLevelAllowedByJurisdiction(caps({ legalReviewStatus: "PENDING" }), "discovery").ok, true);
    assert.equal(serviceLevelAllowedByJurisdiction(caps({ legalReviewStatus: "BLOCKED" }), "contracted").ok, false);
  });

  it("keeps standard service levels when the capability window is closed", () => {
    const closed = caps({
      capabilitiesEffectiveTo: "2020-01-01T00:00:00.000Z",
      managedIntroductionEnabled: true,
    });
    const asOf = new Date("2026-11-09T18:00:00.000Z");
    assert.equal(serviceLevelAllowedByJurisdiction(closed, "contracted", asOf).ok, true);
    assert.equal(serviceLevelAllowedByJurisdiction(closed, "discovery", asOf).ok, true);
    assert.equal(serviceLevelAllowedByJurisdiction(closed, "platform_match", asOf).ok, true);
    const managed = serviceLevelAllowedByJurisdiction(closed, "managed_intro", asOf);
    assert.equal(managed.ok, false);
    const choices = allowedServiceLevels(closed, ["discovery", "platform_match", "contracted", "managed_intro"], asOf);
    assert.deepEqual(choices, ["discovery", "platform_match", "contracted"]);
  });

  it("treats a date-only capability end as the end of that day", () => {
    const window = caps({ capabilitiesEffectiveTo: "2026-11-09T00:00:00.000Z" });
    const during = serviceLevelAllowedByJurisdiction(window, "managed_intro", new Date("2026-11-09T18:00:00.000Z"));
    assert.equal(during.ok, false);
    const sameDay = caps({
      capabilitiesEffectiveTo: "2026-11-09T00:00:00.000Z",
      managedIntroductionEnabled: true,
    });
    assert.equal(
      serviceLevelAllowedByJurisdiction(sameDay, "managed_intro", new Date("2026-11-09T18:00:00.000Z")).ok,
      true,
    );
    assert.equal(
      serviceLevelAllowedByJurisdiction(sameDay, "managed_intro", new Date("2026-11-10T00:00:00.000Z")).ok,
      false,
    );
  });
});

describe("funding schedule", () => {
  it("allows only full prefunding, with no per-country switch or provider list", () => {
    assert.equal(scheduleKindAllowed("once").ok, true);
    assert.equal(scheduleKindAllowed("staged").ok, false);
    assert.equal(scheduleKindAllowed("recurring").ok, false);
    const source = readFileSync("src/lib/jurisdiction-capabilities.ts", "utf8");
    assert.equal(source.includes("approvedProviderIds"), false);
    assert.equal(source.includes("fullPrefundingEnabled"), false);
  });
});

describe("evaluatePrefundCapabilities", () => {
  it("composes protected payments, legal review, service, schedule, and provider", () => {
    const ok = evaluatePrefundCapabilities({
      caps: caps({ managedIntroductionEnabled: true }),
      serviceLevel: "managed_intro",
      scheduleKind: "once",
      providerCode: "primary",
    });
    assert.equal(ok.ok, true);

    const noProtected = evaluatePrefundCapabilities({
      caps: caps({ protectedPaymentsEnabled: false }),
      serviceLevel: "contracted",
      scheduleKind: "once",
      providerCode: "primary",
    });
    assert.equal(noProtected.ok, false);

    const managedOff = evaluatePrefundCapabilities({
      caps: caps(),
      serviceLevel: "managed_intro",
      scheduleKind: "once",
      providerCode: "primary",
    });
    assert.equal(managedOff.ok, false);
    if (!managedOff.ok) assert.match(managedOff.error, /not enabled/i);
  });

  it("filters UI service levels", () => {
    const levels = allowedServiceLevels(caps({ managedIntroductionEnabled: true }), [
      "discovery",
      "contracted",
      "managed_intro",
      "managed_campaign",
    ]);
    assert.deepEqual(levels, ["discovery", "contracted", "managed_intro"]);
  });
});
