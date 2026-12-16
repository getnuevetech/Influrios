/**
 * How a public plan is drawn. Prices and limits come from the saved plan.
 * The approved layouts are the structure; they are not a second price list.
 */

import { renderWording } from "@/lib/wording/render";

export type FeatureKind = "int" | "bool" | "text";

export const PLAN_FEATURE_META: Record<
  string,
  { label: string; kind: FeatureKind; options?: string[]; hint?: string }
> = {
  "card.social_links.max": { label: "Social links", kind: "int" },
  "card.specialties.max": { label: "Specialties", kind: "int" },
  "card.portfolio_items.max": { label: "Portfolio items", kind: "int" },
  "card.qr.enabled": { label: "QR code", kind: "bool" },
  "card.qr.dynamic": { label: "Dynamic destination", kind: "bool" },
  "card.nfc.enabled": {
    label: "NFC tag URL",
    kind: "bool",
    hint: "The creator writes their card link, inflr.me/{name}, onto a physical tag.",
  },
  "card.shortlink.enabled": { label: "inflr.me short link", kind: "bool" },
  "card.shortlink.max": {
    label: "inflr.me links (when the short link is on)",
    kind: "int",
    hint: "The inflr.me/{name} link. This is not the campaign-link count.",
  },
  "card.campaign_links.max": {
    label: "Campaign links",
    kind: "int",
    hint: "The number you save is the only campaign-link limit for this plan. A new plan starts at 0. Nothing else adds a count.",
  },
  "card.custom_slug.enabled": { label: "Custom slug", kind: "bool" },
  "card.collaboration.enabled": { label: "Collaboration CTA", kind: "bool" },
  "collaboration.proposals.max": { label: "Proposals per window", kind: "int" },
  "collaboration.applications.monthly": { label: "Applications per month", kind: "int", hint: "Applications to business requests and openings each calendar month. 0 turns applying off." },
  "collaboration.pairings.max": { label: "Suggested collabs open at once", kind: "int", hint: "Influencer-to-influencer suggestions with an opportunity report. 0 leaves the influencer out of suggestions." },
  "collaboration.peer.max": { label: "Paired collaborations at once", kind: "int", hint: "Collaborations between 2 or 3 influencers with no business paying, set up or under way at once." },
  "card.wallet_pass.enabled": { label: "Apple and Google Wallet pass", kind: "bool" },
  "card.featured_days.monthly": {
    label: "Featured days per month",
    kind: "int",
    hint: "Free days on the Featured row of Discover and the homepage each calendar month. 0 = none; members can still buy featured packages.",
  },
  "card.media_kit.enabled": { label: "Media kit", kind: "bool" },
  "card.lead_tracking.enabled": { label: "Lead tracking", kind: "bool" },
  "card.contact.level": { label: "Contact", kind: "text", options: ["none", "limited", "full"] },
  "card.analytics.level": { label: "Analytics", kind: "text", options: ["views", "standard", "advanced"] },
  "card.custom_theme.level": { label: "Theme", kind: "text", options: ["default", "limited", "full"] },
  "card.platform_branding": {
    label: "Platform branding",
    kind: "text",
    options: ["visible", "reduced", "minimal"],
  },
  "card.campaign_pages.enabled": { label: "Campaign Pages", kind: "bool", hint: "Public campaign pages with AI drafting and tracked links." },
  "card.campaign_pages.max": {
    label: "Campaign Pages live or scheduled",
    kind: "int",
    hint: "Pages in review, scheduled or live at once. 0 allows none.",
  },
  "card.campaign_pages.ai_copy.monthly": { label: "AI campaign drafts per month", kind: "int", hint: "0 turns AI copy off for this plan." },
  "card.campaign_pages.ai_image.monthly": { label: "AI campaign images per month", kind: "int", hint: "0 turns AI images off for this plan." },
  "business.shortlist.max": { label: "Shortlist size", kind: "int" },
  "business.inquiry.max": { label: "Inquiries per month", kind: "int" },
  "business.team_seats.max": { label: "Team seats", kind: "int" },
  "business.briefs.max": { label: "Campaign briefs at once", kind: "int", hint: "Briefs in draft or active at once. Closed and cancelled briefs do not count." },
  "business.openings.monthly": { label: "Requests published per month", kind: "int", hint: "Requests published to the marketplace each calendar month. 0 turns publishing off." },
  "business.advanced_filters": { label: "Advanced filters", kind: "bool" },
  "business.fit_insights": { label: "Fit insights", kind: "bool" },
  "business.exports": { label: "Exports", kind: "bool" },
  "business.saved_alerts": { label: "Saved alerts", kind: "bool" },
  "business.managed_matching": { label: "Managed matching", kind: "bool" },
  "business.intelligence": { label: "Intelligence", kind: "bool" },
  "business.agency_workspace": { label: "Agency workspace", kind: "bool" },
  "business.custom_milestones": { label: "Custom milestones", kind: "bool" },
  "business.campaign_pages.enabled": { label: "Campaign Pages", kind: "bool", hint: "Public campaign pages with AI drafting and tracked links." },
  "business.campaign_pages.max": {
    label: "Campaign Pages live or scheduled",
    kind: "int",
    hint: "Pages in review, scheduled or live at once, shared by the workspace. 0 allows none.",
  },
  "business.campaign_pages.ai_copy.monthly": { label: "AI campaign drafts per month", kind: "int", hint: "0 turns AI copy off for this plan." },
  "business.campaign_pages.ai_image.monthly": { label: "AI campaign images per month", kind: "int", hint: "0 turns AI images off for this plan." },
};

export type PlanFeatureValue = {
  featureKey: string;
  enabled: boolean;
  limitInt: number | null;
  valueText: string | null;
};

export type PresentedFeature = {
  included: boolean;
  /** Empty when the plan does not include the feature. A number or level when it does. */
  text: string;
};

const PLAN_RETURNS = ["/pricing", "/billing", "/business/plans", "/business/billing"] as const;
export type PlanReturnPath = (typeof PLAN_RETURNS)[number];

export function planPageReturn(value: unknown): PlanReturnPath {
  const text = String(value ?? "").trim();
  return (PLAN_RETURNS as readonly string[]).includes(text) ? (text as PlanReturnPath) : "/billing";
}

/** Center card when there are three or more. With a free plan and one paid plan, recommend the paid plan. */
export function recommendedPlanCode(plans: { code: string; amountCents: number }[]): string | null {
  if (plans.length >= 3) return plans[Math.floor(plans.length / 2)]?.code ?? null;
  if (plans.length === 2) {
    const paid = plans.filter((plan) => plan.amountCents > 0);
    const free = plans.filter((plan) => plan.amountCents <= 0);
    if (paid.length === 1 && free.length === 1) return paid[0].code;
  }
  return null;
}

/** "$5" or "$4.99" from cents. */
export function centsLabel(cents: number): string {
  const dollars = Math.max(0, Math.round(cents)) / 100;
  return `$${dollars.toFixed(Number.isInteger(dollars) ? 0 : 2)}`;
}

export function presentFeature(key: string, row: PlanFeatureValue | undefined): PresentedFeature {
  const meta = PLAN_FEATURE_META[key];
  if (!meta || !row) return { included: false, text: "" };
  if (meta.kind === "bool") return row.enabled ? { included: true, text: "Included" } : { included: false, text: "" };
  if (meta.kind === "int") {
    const limit = typeof row.limitInt === "number" && Number.isFinite(row.limitInt) ? Math.round(row.limitInt) : 0;
    if (limit <= 0) return { included: false, text: "" };
    return { included: true, text: String(limit) };
  }
  const value = (row.valueText ?? "").trim().toLowerCase();
  if (!value || value === "none") return { included: false, text: "" };
  return { included: true, text: value.charAt(0).toUpperCase() + value.slice(1) };
}

/**
 * Default wording of a plan card line for each count row. Admins change it in Admin > Plans > Wording; {count} is
 * the saved limit and {count|one|many} picks the singular or plural form.
 */
export const PLAN_COUNT_LINE_DEFAULTS: Record<string, string> = {
  "card.social_links.max": "{count|# social link|# social links}",
  "card.specialties.max": "{count|# specialty|# specialties}",
  "card.portfolio_items.max": "{count|# portfolio item|# portfolio items}",
  "card.shortlink.max": "{count|# profile short link|# profile short links}",
  "card.campaign_links.max": "{count|# campaign link|# campaign links}",
  "collaboration.proposals.max": "{count|# proposal|# proposals} per window",
  "card.featured_days.monthly": "{count|# featured day|# featured days} a month",
  "business.shortlist.max": "Shortlist of {count}",
  "business.inquiry.max": "{count|# inquiry|# inquiries} per month",
  "business.team_seats.max": "{count|# team seat|# team seats}",
  "card.campaign_pages.max": "Campaign Pages · {count} live or scheduled",
  "card.campaign_pages.ai_copy.monthly": "{count|# AI campaign draft|# AI campaign drafts} a month",
  "card.campaign_pages.ai_image.monthly": "{count|# AI campaign image|# AI campaign images} a month",
  "business.campaign_pages.max": "Campaign Pages · {count} live or scheduled",
  "business.campaign_pages.ai_copy.monthly": "{count|# AI campaign draft|# AI campaign drafts} a month",
  "business.campaign_pages.ai_image.monthly": "{count|# AI campaign image|# AI campaign images} a month",
};

/** The default plan card line for a count row: the template above, or "{count} label". */
export function planCountLineDefault(key: string): string | null {
  const meta = PLAN_FEATURE_META[key];
  if (!meta || meta.kind !== "int") return null;
  return PLAN_COUNT_LINE_DEFAULTS[key] ?? `{count} ${meta.label.toLowerCase()}`;
}

/** Admin wording for plan card lines, by feature key. Missing keys use the defaults. */
export type PlanLineWording = Record<string, string>;

export function highlightLine(key: string, row: PlanFeatureValue | undefined, lines?: PlanLineWording): string | null {
  const cell = presentFeature(key, row);
  if (!cell.included) return null;
  const label = PLAN_FEATURE_META[key]?.label;
  if (!label) return null;
  if (cell.text === "Included") return label;
  if (/^\d+$/.test(cell.text)) {
    const template = lines?.[key] || planCountLineDefault(key) || `{count} ${label.toLowerCase()}`;
    return renderWording(template, { count: Number(cell.text) });
  }
  return `${label}: ${cell.text}`;
}

export function highlightsFor(features: PlanFeatureValue[], keys: readonly string[], limit = 6, wording?: PlanLineWording): string[] {
  const byKey = new Map(features.map((feature) => [feature.featureKey, feature]));
  const lines: string[] = [];
  for (const key of keys) {
    const line = highlightLine(key, byKey.get(key), wording);
    if (!line) continue;
    lines.push(line);
    if (lines.length >= limit) break;
  }
  return lines.length ? lines : ["Features are set on this plan."];
}

/** Card copy leads with what this plan adds over the previous public plan. */
export function cardHighlights(
  plans: { name: string; features: PlanFeatureValue[] }[],
  index: number,
  keys: readonly string[],
  limit = 6,
  wording?: PlanLineWording,
): string[] {
  const lines = highlightsFor(plans[index]?.features ?? [], keys, 24, wording);
  if (index <= 0) return lines.slice(0, limit);
  const previous = highlightsFor(plans[index - 1]?.features ?? [], keys, 24, wording);
  const added = lines.filter((line) => !previous.includes(line));
  if (!added.length) return lines.slice(0, limit);
  const coversPrevious = previous.every((line) => lines.includes(line));
  const head = coversPrevious ? [`Everything in ${plans[index - 1].name}`] : [];
  const picked = [...head, ...added].slice(0, limit);
  return picked.length ? picked : lines.slice(0, limit);
}

export type ComparisonCell = PresentedFeature & { code: string };
export type ComparisonRow = { key: string; label: string; cells: ComparisonCell[] };

export function comparisonRows(
  plans: { code: string; features: PlanFeatureValue[] }[],
  keys: readonly string[],
): ComparisonRow[] {
  const rows: ComparisonRow[] = [];
  for (const key of keys) {
    const label = PLAN_FEATURE_META[key]?.label;
    if (!label) continue;
    const cells = plans.map((plan) => ({
      code: plan.code,
      ...presentFeature(key, plan.features.find((feature) => feature.featureKey === key)),
    }));
    if (!cells.some((cell) => cell.included)) continue;
    rows.push({ key, label, cells });
  }
  return rows;
}

export type ComparisonGroup = "Profile" | "Discovery" | "Collaboration" | "Campaigns" | "Analytics";

export function comparisonGroup(featureKey: string): ComparisonGroup {
  if (featureKey.includes(".campaign_pages.")) return "Campaigns";
  if (featureKey.startsWith("card.analytics") || featureKey === "business.intelligence" || featureKey === "business.exports") {
    return "Analytics";
  }
  if (
    featureKey.startsWith("collaboration.") ||
    featureKey.startsWith("business.inquiry") ||
    featureKey === "business.managed_matching" ||
    featureKey === "business.custom_milestones" ||
    featureKey === "card.collaboration.enabled"
  ) {
    return "Collaboration";
  }
  if (
    featureKey.startsWith("business.shortlist") ||
    featureKey === "business.advanced_filters" ||
    featureKey === "business.fit_insights" ||
    featureKey === "business.saved_alerts"
  ) {
    return "Discovery";
  }
  return "Profile";
}

export function planActionLabel(input: {
  name: string;
  amountCents: number;
  current: boolean;
  currentAmountCents: number | null;
  viewingInterval?: "month" | "year";
  currentInterval?: "month" | "year" | null;
  annualReady?: boolean;
}): string {
  const viewing = input.viewingInterval ?? "month";
  const currentInterval = input.currentInterval ?? (input.current ? "month" : null);
  if (input.current && viewing === currentInterval) return "Current plan";
  if (input.current && viewing === "year" && currentInterval === "month") {
    return input.annualReady ? `Switch ${input.name} to annual` : `${input.name} annual is not available yet`;
  }
  if (input.amountCents <= 0) {
    return input.currentAmountCents != null && input.currentAmountCents > 0 ? "Manage downgrade" : "Start free";
  }
  if (viewing === "year") {
    if (input.currentAmountCents != null && input.currentAmountCents > 0 && !input.current) return `Review ${input.name} annual`;
    return `Choose ${input.name} annual`;
  }
  if (input.currentAmountCents != null && input.amountCents > input.currentAmountCents) {
    return `Upgrade to ${input.name}`;
  }
  return `Choose ${input.name}`;
}

/** Stored cents are the price. The admin price label is not a second amount. */
export function displayPrice(amountCents: number, priceLabel: string): string {
  void priceLabel;
  if (amountCents <= 0) return "$0";
  const dollars = amountCents / 100;
  const digits = Number.isInteger(dollars) ? 0 : 2;
  return `$${dollars.toFixed(digits)}`;
}
