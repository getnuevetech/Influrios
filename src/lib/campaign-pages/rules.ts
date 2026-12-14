/**
 * Campaign Pages rules that need no database: admin settings, plan values and the plans-and-prices table.
 * The store (settings.ts) reads and writes; these functions decide.
 */

export type ApprovalMode = "ai" | "manual";

export type CampaignPageSettingsValues = {
  enabled: boolean;
  approvalMode: ApprovalMode;
  reviewTargetMinutes: number;
  extraMaxRunDays: number;
  extraAiCopy: number;
  extraAiImages: number;
  /** Price of one extra page in cents, the same for every plan. 0 means extra pages are not for sale. */
  extraPriceCents: number;
  imageRetentionDays: number;
  blockedHosts: string[];
};

export const CAMPAIGN_PAGE_DEFAULTS: CampaignPageSettingsValues = {
  enabled: false,
  approvalMode: "ai",
  reviewTargetMinutes: 15,
  extraMaxRunDays: 30,
  extraAiCopy: 10,
  extraAiImages: 5,
  extraPriceCents: 0,
  imageRetentionDays: 30,
  blockedHosts: [],
};

export const CAMPAIGN_SETTING_LIMITS = {
  reviewTargetMinutes: { min: 1, max: 1440, label: "Target review time (minutes)" },
  extraMaxRunDays: { min: 1, max: 365, label: "Longest run of an extra page (days)" },
  extraAiCopy: { min: 0, max: 1000, label: "AI drafts with each extra page" },
  extraAiImages: { min: 0, max: 1000, label: "AI images with each extra page" },
  imageRetentionDays: { min: 1, max: 365, label: "Keep unused images (days)" },
} as const;

type NumberKey = keyof typeof CAMPAIGN_SETTING_LIMITS;

function whole(value: unknown, key: NumberKey): number {
  const { min, max } = CAMPAIGN_SETTING_LIMITS[key];
  const text = typeof value === "number" ? String(value) : String(value ?? "").trim();
  const n = Number(text);
  if (!text || !Number.isFinite(n)) return CAMPAIGN_PAGE_DEFAULTS[key];
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** The highest extra page price, in cents ($10,000). */
export const EXTRA_PRICE_CENTS_MAX = 1_000_000;

function storedCents(value: unknown): number {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(EXTRA_PRICE_CENTS_MAX, Math.round(n));
}

/** The extra page price as typed by an admin, in dollars. Blank is 0 (not for sale). */
export function parseExtraPrice(value: unknown): { ok: true; cents: number } | { ok: false; error: string } {
  const cents = dollarsToCents(value);
  if (cents === null) return { ok: false, error: "Enter the extra page price in dollars, for example 5 or 4.99." };
  if (cents > EXTRA_PRICE_CENTS_MAX) return { ok: false, error: "The extra page price must be $10,000 or less." };
  return { ok: true, cents };
}

/** A host as typed by an admin: "https://Bad.Example/path" becomes "bad.example". Junk is dropped. */
export function cleanHost(value: string): string {
  let text = value.trim().toLowerCase();
  if (!text) return "";
  text = text.replace(/^[a-z]+:\/\//, "").replace(/^\*\./, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/\.$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(text)) return "";
  return text;
}

export function cleanHostList(value: unknown): string[] {
  const parts = Array.isArray(value) ? value.map(String) : String(value ?? "").split(/[\s,]+/);
  return [...new Set(parts.map(cleanHost).filter(Boolean))].sort().slice(0, 500);
}

/** Read a stored row, or form input, into safe values. Anything missing or out of range falls back. */
export function parseCampaignSettings(input: Record<string, unknown> | null | undefined): CampaignPageSettingsValues {
  const raw = input ?? {};
  return {
    enabled: raw.enabled === true || raw.enabled === "1" || raw.enabled === "on",
    approvalMode: raw.approvalMode === "manual" ? "manual" : "ai",
    reviewTargetMinutes: whole(raw.reviewTargetMinutes, "reviewTargetMinutes"),
    extraMaxRunDays: whole(raw.extraMaxRunDays, "extraMaxRunDays"),
    extraAiCopy: whole(raw.extraAiCopy, "extraAiCopy"),
    extraAiImages: whole(raw.extraAiImages, "extraAiImages"),
    extraPriceCents: storedCents(raw.extraPriceCents),
    imageRetentionDays: whole(raw.imageRetentionDays, "imageRetentionDays"),
    blockedHosts: cleanHostList(raw.blockedHosts),
  };
}

/** True when a link's host is the blocked host or one of its subdomains. */
export function hostIsBlocked(host: string, blocked: readonly string[]): boolean {
  const clean = cleanHost(host);
  if (!clean) return true;
  return blocked.some((entry) => clean === entry || clean.endsWith(`.${entry}`));
}

/** The plan keys of one audience, by meaning. */
export function campaignPlanKeys(audience: "creator" | "business") {
  const prefix = audience === "business" ? "business" : "card";
  return {
    enabled: `${prefix}.campaign_pages.enabled`,
    max: `${prefix}.campaign_pages.max`,
    aiCopy: `${prefix}.campaign_pages.ai_copy.monthly`,
    aiImages: `${prefix}.campaign_pages.ai_image.monthly`,
  } as const;
}

export function isCampaignPlanKey(key: string) {
  return key.includes(".campaign_pages.");
}

export type CampaignPlanValues = {
  enabled: boolean;
  max: number;
  aiCopy: number;
  aiImages: number;
};

/**
 * What a plan actually allows. Pages need the switch on and a limit above 0; AI and extra pages need pages.
 * So an AI count left on a plan without pages never gives AI, and nothing needs two saves to stay consistent.
 * The extra page price is one admin setting for every plan; it applies only where the plan has pages.
 */
export function effectiveCampaignPlan(
  values: CampaignPlanValues,
  extraPriceCents = 0,
): CampaignPlanValues & { available: boolean; extraPriceCents: number } {
  const available = values.enabled && values.max > 0;
  return {
    enabled: values.enabled,
    max: available ? values.max : 0,
    aiCopy: available ? values.aiCopy : 0,
    aiImages: available ? values.aiImages : 0,
    extraPriceCents: available ? Math.max(0, extraPriceCents) : 0,
    available,
  };
}

/** A dollar amount typed by an admin ("5", "4.99", "$12") as cents. Blank is 0. Bad input is null. */
export function dollarsToCents(value: unknown): number | null {
  const text = String(value ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
  if (!text) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Number.isFinite(cents) ? cents : null;
}

export function centsToDollarsInput(cents: number): string {
  if (!cents) return "";
  return (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
}

export type PlanTableInput = {
  enabled: unknown;
  max: unknown;
  aiCopy: unknown;
  aiImages: unknown;
};

/** One row of the plans-and-prices table, checked. Returns an error the admin can fix, or the values. */
export function parsePlanTableRow(input: PlanTableInput): { ok: true; values: CampaignPlanValues } | { ok: false; error: string } {
  const count = (value: unknown, label: string, max: number) => {
    const text = String(value ?? "").trim();
    if (!text) return 0;
    if (!/^\d+$/.test(text)) return `${label} must be a whole number.`;
    const n = Number(text);
    if (n > max) return `${label} must be ${max} or less.`;
    return n;
  };
  const max = count(input.max, "Pages live or scheduled", 10_000);
  const aiCopy = count(input.aiCopy, "AI drafts per month", 10_000);
  const aiImages = count(input.aiImages, "AI images per month", 10_000);
  for (const value of [max, aiCopy, aiImages]) if (typeof value === "string") return { ok: false, error: value };
  const enabled = input.enabled === true || input.enabled === "1" || input.enabled === "on";
  if (enabled && max === 0) return { ok: false, error: "A plan with Campaign Pages on needs a page limit of 1 or more." };
  return {
    ok: true,
    values: { enabled, max: max as number, aiCopy: aiCopy as number, aiImages: aiImages as number },
  };
}
