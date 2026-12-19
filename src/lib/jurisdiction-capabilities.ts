/**
 * W3.3 — Jurisdiction payment capability depth (Dev Addendum §6 / §24; PA007).
 * Capability flags override feature availability even when fee rules / adapters exist.
 */

export const LEGAL_REVIEW_STATUSES = ["APPROVED", "PENDING", "BLOCKED"] as const;
export type LegalReviewStatus = (typeof LEGAL_REVIEW_STATUSES)[number];

export type JurisdictionCapabilities = {
  protectedPaymentsEnabled: boolean;
  escrowTermAllowed: boolean;
  managedIntroductionEnabled: boolean;
  managedNegotiationEnabled: boolean;
  legalReviewStatus: LegalReviewStatus;
  capabilityNotes?: string;
  capabilitiesEffectiveFrom?: Date | string | null;
  capabilitiesEffectiveTo?: Date | string | null;
};

export type ScheduleKindCapability = "once";

export function asLegalReviewStatus(value: string | null | undefined): LegalReviewStatus {
  const raw = String(value ?? "").trim().toUpperCase();
  if ((LEGAL_REVIEW_STATUSES as readonly string[]).includes(raw)) return raw as LegalReviewStatus;
  return "PENDING";
}

/** A jurisdiction legal review is stored only when it was entered. */
export function enteredLegalReviewStatus(value: string | null | undefined):
  | { ok: true; status: LegalReviewStatus }
  | { ok: false; error: string } {
  const raw = (value ?? "").trim().toUpperCase();
  if (!(LEGAL_REVIEW_STATUSES as readonly string[]).includes(raw)) {
    return { ok: false, error: "Choose a legal review status." };
  }
  return { ok: true, status: raw as LegalReviewStatus };
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A capability date from the admin form is a calendar day, stored at UTC midnight. */
export function parseCapabilityDate(raw: string | null | undefined): Date | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) throw new Error("Use a valid capability date (YYYY-MM-DD).");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error("Use a valid capability date (YYYY-MM-DD).");
  }
  return date;
}

/** Value for an input type="date", using the stored UTC calendar day. */
export function capabilityDateInputValue(value: Date | string | null | undefined): string {
  const date = toDate(value);
  if (!date) return "";
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

/** A date-only value is stored at UTC midnight. The end date includes that calendar day. */
function inclusiveEnd(date: Date): Date {
  if (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  ) {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
  }
  return date;
}

const STANDARD_SERVICE_LEVELS = ["discovery", "platform_match", "contracted"] as const;

/** Effective-window + legal_review_status for the capability matrix. */
export function jurisdictionCapabilitiesActive(
  caps: Pick<
    JurisdictionCapabilities,
    "legalReviewStatus" | "capabilitiesEffectiveFrom" | "capabilitiesEffectiveTo"
  >,
  asOf: Date = new Date(),
): { ok: true } | { ok: false; error: string } {
  const status = asLegalReviewStatus(caps.legalReviewStatus);
  if (status === "BLOCKED") {
    return { ok: false, error: "This jurisdiction is blocked pending legal review." };
  }
  const from = toDate(caps.capabilitiesEffectiveFrom);
  const to = toDate(caps.capabilitiesEffectiveTo);
  if (from && asOf < from) {
    return { ok: false, error: "Jurisdiction capabilities are not yet effective." };
  }
  if (to && asOf > inclusiveEnd(to)) {
    return { ok: false, error: "Jurisdiction capabilities have expired." };
  }
  return { ok: true };
}

/**
 * Managed modes require both an APPROVED legal review and the feature flag.
 * Fee rules alone never authorize managed introduction / negotiation (§24).
 */
export function serviceLevelAllowedByJurisdiction(
  caps: Pick<
    JurisdictionCapabilities,
    | "managedIntroductionEnabled"
    | "managedNegotiationEnabled"
    | "legalReviewStatus"
    | "capabilitiesEffectiveFrom"
    | "capabilitiesEffectiveTo"
  >,
  serviceLevel: string,
  asOf: Date = new Date(),
): { ok: true } | { ok: false; error: string } {
  const level = serviceLevel.trim().toLowerCase();
  // Discovery, platform match, and contracted stay on the contract form unless legal review blocks the jurisdiction.
  // An effective-date window must not wipe the required dropdown.
  if ((STANDARD_SERVICE_LEVELS as readonly string[]).includes(level)) {
    if (asLegalReviewStatus(caps.legalReviewStatus) === "BLOCKED") {
      return { ok: false, error: "This jurisdiction is blocked pending legal review." };
    }
    return { ok: true };
  }
  const active = jurisdictionCapabilitiesActive(caps, asOf);
  if (!active.ok) return active;

  if (level === "managed_intro") {
    if (asLegalReviewStatus(caps.legalReviewStatus) !== "APPROVED") {
      return {
        ok: false,
        error: "Managed introduction requires APPROVED legal review for this jurisdiction.",
      };
    }
    if (!caps.managedIntroductionEnabled) {
      return {
        ok: false,
        error: "Managed introduction is not enabled for this jurisdiction.",
      };
    }
    return { ok: true };
  }

  if (level === "managed_campaign") {
    if (asLegalReviewStatus(caps.legalReviewStatus) !== "APPROVED") {
      return {
        ok: false,
        error: "Managed campaign requires APPROVED legal review for this jurisdiction.",
      };
    }
    if (!caps.managedNegotiationEnabled) {
      return {
        ok: false,
        error: "Managed negotiation / campaign is not enabled for this jurisdiction.",
      };
    }
    return { ok: true };
  }

  return { ok: true };
}

/**
 * Deals are funded in full up front: the only funding schedule. A country's gateway is chosen on Country routes,
 * so nothing here checks which gateway holds the deal.
 */
export function scheduleKindAllowed(kind: string): { ok: true } | { ok: false; error: string } {
  const schedule = (kind || "once").trim().toLowerCase();
  if (schedule === "once" || schedule === "full") return { ok: true };
  return { ok: false, error: "Collaborations are funded in full up front. Staged and recurring funding are not offered." };
}

/** UI helper — which service levels the jurisdiction currently offers. */
export function allowedServiceLevels(
  caps: Pick<
    JurisdictionCapabilities,
    | "managedIntroductionEnabled"
    | "managedNegotiationEnabled"
    | "legalReviewStatus"
    | "capabilitiesEffectiveFrom"
    | "capabilitiesEffectiveTo"
  >,
  allLevels: readonly string[],
  asOf: Date = new Date(),
): string[] {
  return allLevels.filter((level) => serviceLevelAllowedByJurisdiction(caps, level, asOf).ok);
}

export function evaluatePrefundCapabilities(input: {
  caps: JurisdictionCapabilities | null | undefined;
  serviceLevel: string;
  scheduleKind: string;
  providerCode: string;
  asOf?: Date;
}): { ok: true } | { ok: false; error: string } {
  if (!input.caps) {
    return { ok: false, error: "Unknown jurisdiction. Nothing was funded." };
  }
  const asOf = input.asOf ?? new Date();
  const active = jurisdictionCapabilitiesActive(input.caps, asOf);
  if (!active.ok) return active;
  if (!input.caps.protectedPaymentsEnabled) {
    return { ok: false, error: "Protected payments are off for this jurisdiction." };
  }
  const service = serviceLevelAllowedByJurisdiction(input.caps, input.serviceLevel, asOf);
  if (!service.ok) return service;
  const schedule = scheduleKindAllowed(input.scheduleKind);
  if (!schedule.ok) return schedule;
  return { ok: true };
}

export function capabilitiesFromJurisdictionRow(row: {
  protectedPaymentsEnabled: boolean;
  escrowTermAllowed: boolean;
  managedIntroductionEnabled?: boolean | null;
  managedNegotiationEnabled?: boolean | null;
  legalReviewStatus?: string | null;
  capabilityNotes?: string | null;
  capabilitiesEffectiveFrom?: Date | null;
  capabilitiesEffectiveTo?: Date | null;
}): JurisdictionCapabilities {
  return {
    protectedPaymentsEnabled: Boolean(row.protectedPaymentsEnabled),
    escrowTermAllowed: Boolean(row.escrowTermAllowed),
    managedIntroductionEnabled: Boolean(row.managedIntroductionEnabled),
    managedNegotiationEnabled: Boolean(row.managedNegotiationEnabled),
    legalReviewStatus: asLegalReviewStatus(row.legalReviewStatus),
    capabilityNotes: row.capabilityNotes ?? "",
    capabilitiesEffectiveFrom: row.capabilitiesEffectiveFrom ?? null,
    capabilitiesEffectiveTo: row.capabilitiesEffectiveTo ?? null,
  };
}
