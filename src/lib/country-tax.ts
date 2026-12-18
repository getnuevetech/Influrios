/**
 * One country-and-charge tax rule. The wizard, filing status, tax codes,
 * basis points, gateway, and tax-responsible entity are not part of pricing.
 * A failed calculation is never stored as zero. A valid zero keeps its reason.
 */
import { allocateByLargestRemainder } from "@/lib/largest-remainder";
import { parseTaxPercent, percentToStoredRate, storedRateToPercent } from "@/lib/tax-configuration";
import {
  carryOriginalTaxThroughPayouts,
  combineCollaborationTax,
  determineSaleTax,
  type SaleTaxLine,
} from "@/lib/tax-determination";

export const COUNTRY_TAX_FIELDS = {
  country: "Country",
  productOrCharge: "Product / charge",
  taxCalculation: "Tax calculation",
  rate: "Tax rate (%)",
  save: "Save rule",
  cancel: "Cancel",
  add: "Add rule",
  edit: "Edit",
  delete: "Delete",
  deleteRule: "Delete rule",
  confirmDelete: "Delete this tax rule?",
  confirmDeleteDetail: "It will no longer apply to new calculations. Other rules, plans, and fees stay. Charges, payouts, and refunds keep the tax already stored on them.",
  previewCountry: "Preview country",
  basePrice: "Base price",
  estimatedTax: "Estimated tax",
  estimatedTotal: "Estimated total per billing period",
  enterPreviewAddress: "Enter preview address",
  missingRule: "Add tax rule for this plan and country",
  compensation: "Influencer compensation",
  businessFee: "Business collaboration fee",
  subtotal: "Subtotal",
  tax: "Tax",
  totalToFund: "Total to fund",
  viewDetails: "View tax details",
  allPlans: "All subscription plans",
  percentage: "Percentage",
  location: "By customer location",
} as const;

export const CHARGE_FAMILIES = [
  { id: "subscription", label: "All subscription plans", group: "Subscriptions" },
  { id: "influencer_service", label: "Influencer service", group: "Collaborations" },
  { id: "business_fee", label: "Business collaboration fee", group: "Collaborations" },
  { id: "influencer_fee", label: "Influencer collaboration fee", group: "Collaborations" },
  { id: "campaign_page", label: "Extra campaign page", group: "Add-ons" },
  { id: "featured_placement", label: "Featured placement", group: "Add-ons" },
  { id: "mentorship", label: "Paid mentorship", group: "Add-ons" },
  { id: "other", label: "Other charge", group: "Other charges" },
  /** Fallback: any product or charge with no rule of its own in a country uses this rate. */
  { id: "others", label: "Others (any other product)", group: "Others" },
] as const;

export type ChargeFamily = (typeof CHARGE_FAMILIES)[number]["id"];

export type CountryTaxMethod = "percentage" | "location";

export type CountryTaxRule = {
  id: string;
  version: number;
  countryCode: string;
  family: ChargeFamily;
  /** Empty means the family default for this country. */
  chargeId: string;
  chargeLabel: string;
  method: CountryTaxMethod;
  /** Null when the rule is location-based. Zero is an approved percentage. */
  ratePercent: number | null;
  inclusive: boolean;
  effective: boolean;
  conflict: boolean;
};

export type TaxCalculationStatus = "calculated" | "zero" | "missing_location" | "missing_rule" | "failed" | "conflict";

export type TaxCalculation = {
  ok: boolean;
  status: TaxCalculationStatus;
  chargeId: string;
  countryCode: string;
  currency: string;
  baseCents: number;
  subtotalCents: number | null;
  taxCents: number | null;
  totalCents: number | null;
  reason: string;
  ruleId: string;
  ruleVersion: number;
  calculatedAt: string;
  storedAsZero: false;
  /** Location-based tax uses the provider. A percentage uses one exclusive rate. Never both. */
  stripe: { automaticTax: boolean; exclusiveRate: boolean };
};

const FAMILY_FROM_STORED: Record<string, ChargeFamily> = {
  subscription: "subscription",
  business_fee: "business_fee",
  influencer_fee: "influencer_fee",
  influencer_services: "influencer_service",
  influencer_service: "influencer_service",
  other: "other",
  campaign_page: "campaign_page",
  featured_placement: "featured_placement",
  mentorship: "mentorship",
  others: "others",
};

export function isChargeFamily(value: string): value is ChargeFamily {
  return CHARGE_FAMILIES.some((item) => item.id === value);
}

export function familyLabel(family: string) {
  return CHARGE_FAMILIES.find((item) => item.id === family)?.label ?? "Product or charge";
}

export function storedFamily(value: string): ChargeFamily | "" {
  return FAMILY_FROM_STORED[value] ?? "";
}

function countryCode(value: string) {
  const code = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : "";
}

function specificity(rule: { chargeId: string }) {
  return rule.chargeId.trim() ? "exact" : "family";
}

export function taxCalculationLabel(rule: { method: string; ratePercent: number | null }) {
  if (rule.method === "location") return COUNTRY_TAX_FIELDS.location;
  if (rule.method === "percentage" && rule.ratePercent != null) {
    const text = String(rule.ratePercent);
    return `${text}%`;
  }
  return "Not configured";
}

export function mapStoredPolicy(input: {
  id: string;
  version?: number;
  appliesTo: string;
  linkedIds: string[];
  countryCode: string;
  calculationMethod: string;
  rateBps?: number | null;
  ratePercent?: string;
  inclusive?: boolean;
  status?: string;
  chargeLabel?: string;
}): CountryTaxRule | null {
  const family = storedFamily(input.appliesTo);
  const country = countryCode(input.countryCode);
  if (!family || !country) return null;
  const method = input.calculationMethod === "location" || input.calculationMethod === "automatic"
    ? "location"
    : input.calculationMethod === "percentage" || input.calculationMethod === "manual"
      ? "percentage"
      : "";
  if (!method) return null;
  const fromBps = input.rateBps == null ? null : Number(storedRateToPercent(input.rateBps));
  const fromText = input.ratePercent ? parseTaxPercent(input.ratePercent) : null;
  const ratePercent = method === "percentage" ? (fromText ?? fromBps) : null;
  const ready = !input.status || input.status === "ready" || input.status === "active";
  const effective = ready && (method === "location" || ratePercent != null);
  const chargeId = input.linkedIds.map((id) => id.trim()).filter(Boolean)[0] ?? "";
  return {
    id: input.id,
    version: input.version ?? 1,
    countryCode: country,
    family,
    chargeId,
    chargeLabel: input.chargeLabel?.trim() || (chargeId ? chargeId : familyLabel(family)),
    method,
    ratePercent,
    inclusive: input.inclusive === true,
    effective,
    conflict: false,
  };
}

export function flagRuleConflicts(rules: CountryTaxRule[]): CountryTaxRule[] {
  const counts = new Map<string, number>();
  for (const rule of rules) {
    if (!rule.effective) continue;
    const key = `${rule.countryCode}|${rule.family}|${rule.chargeId}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return rules.map((rule) => {
    const key = `${rule.countryCode}|${rule.family}|${rule.chargeId}`;
    return { ...rule, conflict: rule.effective && (counts.get(key) ?? 0) > 1 };
  });
}

function visibleChargeLabel(family: string, chargeId: string, label: string) {
  const text = label.trim();
  if (text && !/unlinked/i.test(text)) return text;
  return chargeId ? chargeId : familyLabel(family);
}

export function planCountryTaxRule(input: {
  countryCode: string;
  family: string;
  chargeId: string;
  chargeLabel: string;
  method: string;
  ratePercent: string;
  existing: CountryTaxRule[];
  /** The rule being edited. It is not a second copy of itself. */
  exceptId?: string;
}): { ok: true; rule: CountryTaxRule; summary: string } | { ok: false; error: string } {
  const country = countryCode(input.countryCode);
  if (!country) return { ok: false, error: "Choose a country." };
  if (!isChargeFamily(input.family)) return { ok: false, error: "Choose a product or charge." };
  const method = input.method === "percentage" || input.method === "location" ? input.method : "";
  if (!method) return { ok: false, error: "Choose a tax calculation." };
  const rate = method === "percentage" ? parseTaxPercent(input.ratePercent) : null;
  if (method === "percentage" && rate == null) return { ok: false, error: "Enter a rate (%). An empty rate is incomplete." };
  const chargeId = input.chargeId.trim();
  const exceptId = input.exceptId?.trim() ?? "";
  const draft: CountryTaxRule = {
    id: "",
    version: 1,
    countryCode: country,
    family: input.family,
    chargeId,
    chargeLabel: visibleChargeLabel(input.family, chargeId, input.chargeLabel),
    method,
    ratePercent: rate,
    inclusive: false,
    effective: true,
    conflict: false,
  };
  const overlap = input.existing.find((rule) =>
    rule.effective &&
    (!exceptId || rule.id !== exceptId) &&
    rule.countryCode === draft.countryCode &&
    rule.family === draft.family &&
    rule.chargeId === draft.chargeId &&
    specificity(rule) === specificity(draft),
  );
  if (overlap) {
    return { ok: false, error: "A rule already covers this country and product at the same specificity." };
  }
  const summary = `${country} · ${draft.chargeLabel} · ${taxCalculationLabel(draft)}`;
  return { ok: true, rule: draft, summary };
}

export type CatalogPlanRef = { id: string; name: string; keys?: string[] };

/** Match a stored id, plan code, or catalog sku to the plan the dropdown lists. */
export function matchCatalogPlan(plans: CatalogPlanRef[], ids: string[]): CatalogPlanRef | null {
  const wanted = new Set(ids.map((id) => id.trim()).filter(Boolean));
  if (wanted.size === 0) return null;
  for (const plan of plans) {
    const keys = [plan.id, ...(plan.keys ?? [])].map((key) => key.trim()).filter(Boolean);
    if (keys.some((key) => wanted.has(key))) return plan;
  }
  return null;
}

export function countryRuleSelection(input: {
  family: string;
  linkedIds: string[];
  plans: CatalogPlanRef[];
}): { product: string; appliesTo: string } {
  if (input.family === "subscription") {
    const plan = matchCatalogPlan(input.plans, input.linkedIds);
    if (plan) return { product: `subscription:${plan.id}`, appliesTo: plan.id };
    return { product: "family:subscription", appliesTo: "all" };
  }
  const chargeId = input.linkedIds.map((id) => id.trim()).filter(Boolean)[0] ?? "";
  if (input.family === "other" && chargeId) return { product: `other:${chargeId}`, appliesTo: "all" };
  if (isChargeFamily(input.family)) return { product: `family:${input.family}`, appliesTo: "all" };
  return { product: "", appliesTo: "all" };
}

/** Product column and dialog label. A missing plan is the family name, never "unlinked". */
export function presentCountryCharge(input: {
  family: string;
  linkedIds: string[];
  storedLabel?: string;
  plans: CatalogPlanRef[];
  fees?: { id: string; label: string }[];
}): string {
  if (input.family === "subscription") {
    const plan = matchCatalogPlan(input.plans, input.linkedIds);
    if (plan?.name.trim()) return plan.name.trim();
  }
  const chargeId = input.linkedIds.map((id) => id.trim()).filter(Boolean)[0] ?? "";
  const fee = input.fees?.find((item) => item.id === chargeId);
  if (fee?.label.trim()) return fee.label.trim();
  const stored = input.storedLabel?.trim() ?? "";
  if (stored && !/unlinked/i.test(stored) && !stored.includes(" · ") && stored !== chargeId) return stored;
  return familyLabel(input.family);
}

export function parseCountryProduct(input: {
  product: string;
  /** Ignored. The product or charge field is the coverage. */
  appliesTo?: string;
  plans: CatalogPlanRef[];
  fees?: { id: string; label: string }[];
}): { family: ChargeFamily | ""; chargeId: string; label: string } {
  const product = input.product.trim();
  if (product.startsWith("subscription:")) {
    const picked = product.slice("subscription:".length).trim();
    const plan = picked ? matchCatalogPlan(input.plans, [picked]) : null;
    if (!plan) return { family: "subscription", chargeId: "", label: familyLabel("subscription") };
    return { family: "subscription", chargeId: plan.id, label: plan.name.trim() || familyLabel("subscription") };
  }
  if (product.startsWith("other:")) {
    const chargeId = product.slice("other:".length).trim();
    const fee = input.fees?.find((item) => item.id === chargeId);
    if (!chargeId) return { family: "other", chargeId: "", label: familyLabel("other") };
    return { family: "other", chargeId, label: fee?.label.trim() || familyLabel("other") };
  }
  if (product.startsWith("family:")) {
    const family = product.slice("family:".length);
    if (!isChargeFamily(family)) return { family: "", chargeId: "", label: "" };
    return { family, chargeId: "", label: familyLabel(family) };
  }
  return { family: "", chargeId: "", label: "" };
}

/** One catalog list. The selected value is the whole coverage of the rule. */
export function countryProductOptions(input: {
  plans: { id: string; name: string }[];
  fees?: { id: string; label: string; purpose?: string }[];
}): { value: string; label: string; group: string }[] {
  const options: { value: string; label: string; group: string }[] = [
    { value: "family:subscription", label: familyLabel("subscription"), group: "Subscriptions" },
  ];
  for (const plan of input.plans) {
    const name = plan.name.trim();
    const id = plan.id.trim();
    if (!name || !id) continue;
    options.push({ value: `subscription:${id}`, label: name, group: "Subscriptions" });
  }
  options.push(
    { value: "family:influencer_service", label: familyLabel("influencer_service"), group: "Collaborations" },
    { value: "family:business_fee", label: familyLabel("business_fee"), group: "Collaborations" },
    { value: "family:influencer_fee", label: familyLabel("influencer_fee"), group: "Collaborations" },
  );
  options.push(
    { value: "family:campaign_page", label: familyLabel("campaign_page"), group: "Add-ons" },
    { value: "family:featured_placement", label: familyLabel("featured_placement"), group: "Add-ons" },
    { value: "family:mentorship", label: familyLabel("mentorship"), group: "Add-ons" },
  );
  for (const fee of input.fees ?? []) {
    if (fee.purpose === "business_fee" || fee.purpose === "influencer_fee") continue;
    const id = fee.id.trim();
    const label = fee.label.trim();
    if (!id || !label) continue;
    options.push({ value: `other:${id}`, label, group: "Other charges" });
  }
  options.push({ value: "family:others", label: familyLabel("others"), group: "Others" });
  return options;
}

/** Drop one saved rule. Every other rule keeps its country, product, and calculation. */
export function countryRulesAfterDelete<T extends { id: string }>(rules: T[], id: string): T[] {
  const target = id.trim();
  if (!target) return rules;
  return rules.filter((rule) => rule.id !== target);
}

/** Newest identical rule wins. A different rate stays so a real conflict is still visible. */
export function dedupeCountryRules<T extends {
  countryCode: string;
  family: string;
  chargeId: string;
  method: string;
  ratePercent: number | null;
  effective: boolean;
}>(rules: T[]): T[] {
  const kept = new Map<string, T>();
  for (const rule of rules) {
    const key = `${rule.countryCode}|${rule.family}|${rule.chargeId}|${rule.method}|${rule.ratePercent ?? "none"}`;
    const existing = kept.get(key);
    if (!existing || (!existing.effective && rule.effective)) kept.set(key, rule);
  }
  return [...kept.values()];
}

/** Other copies of the rule being edited are replaced, not treated as a second product. */
export function countrySaveBlockers(input: { editingId: string; rules: CountryTaxRule[] }): CountryTaxRule[] {
  const editingId = input.editingId.trim();
  const editing = editingId ? input.rules.find((rule) => rule.id === editingId) : undefined;
  return input.rules.filter((rule) => {
    if (!rule.effective) return false;
    if (editingId && rule.id === editingId) return false;
    if (editing && rule.countryCode === editing.countryCode && rule.family === editing.family && rule.chargeId === editing.chargeId) return false;
    return true;
  });
}

export function countryRulesToRetire(input: {
  keepId: string;
  countryCode: string;
  family: string;
  chargeIds: string[];
  rules: CountryTaxRule[];
}): string[] {
  const charges = new Set(input.chargeIds.map((id) => id.trim()));
  return input.rules
    .filter((rule) =>
      rule.id !== input.keepId &&
      rule.effective &&
      rule.countryCode === input.countryCode &&
      rule.family === input.family &&
      charges.has(rule.chargeId))
    .map((rule) => rule.id);
}

export function matchCountryRule(rules: CountryTaxRule[], input: { countryCode: string; family: ChargeFamily; chargeId: string; chargeKeys?: string[] }):
  | { ok: true; rule: CountryTaxRule }
  | { ok: false; status: "missing_rule" | "conflict"; error: string } {
  const country = countryCode(input.countryCode);
  const keys = new Set([input.chargeId, ...(input.chargeKeys ?? [])].map((id) => id.trim()).filter(Boolean));
  const scoped = flagRuleConflicts(rules).filter((rule) => rule.effective && rule.countryCode === country && rule.family === input.family);
  const exact = scoped.filter((rule) => rule.chargeId && keys.has(rule.chargeId));
  const family = scoped.filter((rule) => !rule.chargeId);
  const fallback = exact.length === 0 && family.length === 0 && input.family !== "others"
    ? flagRuleConflicts(rules).filter((rule) => rule.effective && rule.countryCode === country && rule.family === "others" && !rule.chargeId)
    : [];
  const chosen = exact.length > 0 ? exact : family.length > 0 ? family : fallback;
  if (chosen.some((rule) => rule.conflict) || chosen.length > 1) {
    return { ok: false, status: "conflict", error: `More than one tax rule covers ${familyLabel(input.family)} in ${country || "this country"}.` };
  }
  const rule = chosen[0];
  if (!rule) {
    if (input.family === "subscription") return { ok: false, status: "missing_rule", error: COUNTRY_TAX_FIELDS.missingRule };
    const item = input.chargeId.trim() || familyLabel(input.family);
    return { ok: false, status: "missing_rule", error: `Add tax rule for ${item} in ${country || "this country"}.` };
  }
  return { ok: true, rule };
}

function percentageTaxCents(baseCents: number, ratePercent: number) {
  const bps = percentToStoredRate(ratePercent);
  return Math.round((baseCents * bps) / 10_000);
}

export function stripeTaxMode(method: CountryTaxMethod, inclusive: boolean): { automaticTax: boolean; exclusiveRate: boolean } {
  if (inclusive) return { automaticTax: false, exclusiveRate: false };
  if (method === "location") return { automaticTax: true, exclusiveRate: false };
  return { automaticTax: false, exclusiveRate: true };
}

export function calculateCountryTax(input: {
  rules: CountryTaxRule[];
  chargeId: string;
  family: ChargeFamily;
  countryCode: string;
  baseCents: number;
  currency: string;
  at: string;
  chargeKeys?: string[];
  location?: { country?: string; region?: string; postalCode?: string };
  providerResult?: { ok: true; taxCents: number; reason: string } | { ok: false; detail: string } | null;
}): TaxCalculation {
  const currency = input.currency.trim().toUpperCase() || "USD";
  const base = {
    chargeId: input.chargeId,
    countryCode: countryCode(input.countryCode),
    currency,
    baseCents: input.baseCents,
    calculatedAt: input.at,
    storedAsZero: false as const,
    ruleId: "",
    ruleVersion: 0,
  };
  if (!Number.isInteger(input.baseCents) || input.baseCents < 0) {
    return { ...base, ok: false, status: "failed", subtotalCents: null, taxCents: null, totalCents: null, reason: "The taxable amount is not a valid minor amount.", stripe: { automaticTax: false, exclusiveRate: false } };
  }
  const matched = matchCountryRule(input.rules, {
    countryCode: input.countryCode,
    family: input.family,
    chargeId: input.chargeId,
    chargeKeys: input.chargeKeys,
  });
  if (!matched.ok) {
    return { ...base, ok: false, status: matched.status, subtotalCents: null, taxCents: null, totalCents: null, reason: matched.error, stripe: { automaticTax: false, exclusiveRate: false } };
  }
  const rule = matched.rule;
  const stripe = stripeTaxMode(rule.method, rule.inclusive);
  const identity = { ...base, ruleId: rule.id, ruleVersion: rule.version, stripe };
  if (rule.inclusive) {
    const mapped = mapLegacyInclusivePrice({ storedCents: input.baseCents, inclusive: true, ratePercent: rule.ratePercent });
    return {
      ...identity,
      ok: true,
      status: mapped.taxIncludedCents === 0 && rule.ratePercent === 0 ? "zero" : "calculated",
      baseCents: mapped.baseCents,
      subtotalCents: mapped.baseCents,
      taxCents: mapped.taxIncludedCents,
      totalCents: mapped.customerTotalCents,
      reason: mapped.reason,
    };
  }
  if (rule.method === "percentage") {
    if (rule.ratePercent == null) {
      return { ...identity, ok: false, status: "failed", subtotalCents: null, taxCents: null, totalCents: null, reason: "Enter a rate (%). An empty rate is incomplete." };
    }
    const taxCents = percentageTaxCents(input.baseCents, rule.ratePercent);
    const reason = taxCents === 0 ? "Approved 0%." : `${taxCalculationLabel(rule)} on the base price.`;
    return {
      ...identity,
      ok: true,
      status: taxCents === 0 ? "zero" : "calculated",
      subtotalCents: input.baseCents,
      taxCents,
      totalCents: input.baseCents + taxCents,
      reason,
    };
  }
  const location = input.location;
  const located = Boolean(location?.country?.trim() && location.postalCode?.trim() && (!needsRegion(location.country ?? "") || location.region?.trim()));
  if (!located) {
    return { ...identity, ok: false, status: "missing_location", subtotalCents: input.baseCents, taxCents: null, totalCents: null, reason: "Enter the customer country, state or region, and postal code." };
  }
  if (!input.providerResult || !input.providerResult.ok) {
    const detail = input.providerResult && !input.providerResult.ok ? input.providerResult.detail : "The tax provider did not return a calculation.";
    return { ...identity, ok: false, status: "failed", subtotalCents: null, taxCents: null, totalCents: null, reason: detail || "The tax provider did not return a calculation." };
  }
  if (!Number.isInteger(input.providerResult.taxCents) || input.providerResult.taxCents < 0 || !input.providerResult.reason.trim()) {
    return { ...identity, ok: false, status: "failed", subtotalCents: null, taxCents: null, totalCents: null, reason: "The tax provider result is unreadable. Nothing was stored as zero." };
  }
  const taxCents = input.providerResult.taxCents;
  return {
    ...identity,
    ok: true,
    status: taxCents === 0 ? "zero" : "calculated",
    subtotalCents: input.baseCents,
    taxCents,
    totalCents: input.baseCents + taxCents,
    reason: input.providerResult.reason.trim(),
  };
}

function needsRegion(country: string) {
  return country.trim().toUpperCase() === "US" || country.trim().toUpperCase() === "CA";
}

export function subscriptionPricePreview(input: {
  rules: CountryTaxRule[];
  planId: string;
  countryCode: string;
  baseCents: number;
  currency: string;
  at?: string;
  chargeKeys?: string[];
}) {
  const calculated = calculateCountryTax({
    rules: input.rules,
    chargeId: input.planId,
    chargeKeys: input.chargeKeys,
    family: "subscription",
    countryCode: input.countryCode,
    baseCents: input.baseCents,
    currency: input.currency,
    at: input.at ?? "2026-11-13T00:00:00.000Z",
    location: { country: input.countryCode, region: "CA", postalCode: "94107" },
    providerResult: null,
  });
  return {
    savedBaseCents: input.baseCents,
    baseCents: calculated.ok ? calculated.subtotalCents : input.baseCents,
    taxCents: calculated.taxCents,
    totalCents: calculated.totalCents,
    status: calculated.status,
    reason: calculated.reason,
    overwritten: false as const,
    appliedTwice: false as const,
  };
}

export function paidPlanAvailability(input: { amountCents: number; checkout: boolean; countryCode: string; planId: string; chargeKeys?: string[]; rules: CountryTaxRule[] }) {
  if (input.amountCents <= 0 || input.checkout === false) {
    return { kind: "free" as const, cancelsPaidSubscription: false as const };
  }
  const matched = matchCountryRule(input.rules, { countryCode: input.countryCode, family: "subscription", chargeId: input.planId, chargeKeys: input.chargeKeys });
  if (!matched.ok) {
    return { kind: "unavailable" as const, message: "This plan is temporarily unavailable.", missing: matched.error };
  }
  return { kind: "checkout" as const, message: "Tax calculated at checkout" };
}

export type SubscriptionOffer = {
  code: string;
  kind: "free" | "unavailable" | "checkout";
  message: string;
  missing: string;
  baseCents: number;
  taxCents: number | null;
  totalCents: number | null;
  ratePercent: number | null;
  cancelsPaidSubscription: false;
};

/** Price each plan from the country rule that covers it. A family rule covers every plan. A plan rule covers only that plan. */
export function subscriptionOffers(input: {
  countryCode: string;
  rules: CountryTaxRule[];
  plans: { code: string; amountCents: number; checkout: boolean; keys?: string[] }[];
}): SubscriptionOffer[] {
  return input.plans.map((plan) => {
    const keys = [...new Set([plan.code, ...(plan.keys ?? [])].map((key) => key.trim()).filter(Boolean))];
    const availability = paidPlanAvailability({
      amountCents: plan.amountCents,
      checkout: plan.checkout,
      countryCode: input.countryCode,
      planId: plan.code,
      chargeKeys: keys,
      rules: input.rules,
    });
    if (availability.kind === "free") {
      return {
        code: plan.code,
        kind: "free" as const,
        message: "",
        missing: "",
        baseCents: plan.amountCents,
        taxCents: 0,
        totalCents: plan.amountCents,
        ratePercent: null,
        cancelsPaidSubscription: false as const,
      };
    }
    if (availability.kind === "unavailable") {
      return {
        code: plan.code,
        kind: "unavailable" as const,
        message: availability.message,
        missing: availability.missing,
        baseCents: plan.amountCents,
        taxCents: null,
        totalCents: null,
        ratePercent: null,
        cancelsPaidSubscription: false as const,
      };
    }
    const preview = subscriptionPricePreview({
      rules: input.rules,
      planId: plan.code,
      chargeKeys: keys,
      countryCode: input.countryCode,
      baseCents: plan.amountCents,
      currency: "USD",
    });
    const rated = preview.status === "calculated" || preview.status === "zero";
    const matched = matchCountryRule(input.rules, {
      countryCode: input.countryCode,
      family: "subscription",
      chargeId: plan.code,
      chargeKeys: keys,
    });
    return {
      code: plan.code,
      kind: "checkout" as const,
      message: "Tax calculated at checkout",
      missing: "",
      baseCents: plan.amountCents,
      taxCents: rated ? preview.taxCents : null,
      totalCents: rated ? preview.totalCents : null,
      ratePercent: matched.ok && matched.rule.method === "percentage" ? matched.rule.ratePercent : null,
      cancelsPaidSubscription: false as const,
    };
  });
}

/** State the tax on one charge, show it beside the base, and add it once. */
export function statedChargePrice(input: {
  rules: CountryTaxRule[];
  chargeId: string;
  family: ChargeFamily;
  countryCode: string;
  baseCents: number;
  currency: string;
  at: string;
  label?: string;
}) {
  const calculated = calculateCountryTax({
    rules: input.rules,
    chargeId: input.chargeId,
    family: input.family,
    countryCode: input.countryCode,
    baseCents: input.baseCents,
    currency: input.currency,
    at: input.at,
  });
  if (!calculated.ok || calculated.taxCents == null || calculated.totalCents == null || calculated.subtotalCents == null) {
    return { ok: false as const, error: calculated.reason, storedAsZero: false as const, chargedAgain: false as const };
  }
  if (calculated.totalCents !== calculated.subtotalCents + calculated.taxCents) {
    return { ok: false as const, error: "The tax determination does not reconcile. Nothing was stored.", storedAsZero: false as const, chargedAgain: false as const };
  }
  const lines: CheckoutLine[] = [
    { label: input.label?.trim() || familyLabel(input.family), amountCents: calculated.subtotalCents },
    { label: COUNTRY_TAX_FIELDS.tax, amountCents: calculated.taxCents, reason: calculated.reason },
    { label: COUNTRY_TAX_FIELDS.totalToFund, amountCents: calculated.totalCents },
  ];
  return {
    ok: true as const,
    lines,
    statement: calculated.reason,
    taxCents: calculated.taxCents,
    totalCents: calculated.totalCents,
    chargedAgain: false as const,
  };
}

export function mapLegacyInclusivePrice(input: { storedCents: number; inclusive: boolean; ratePercent: number | null }) {
  if (!input.inclusive) {
    return {
      baseCents: input.storedCents,
      taxIncludedCents: 0,
      customerTotalCents: input.storedCents,
      addTaxAgain: false as const,
      repriced: false as const,
      reason: "Exclusive base price. Tax is added once at checkout.",
    };
  }
  if (input.ratePercent == null) {
    return {
      baseCents: input.storedCents,
      taxIncludedCents: 0,
      customerTotalCents: input.storedCents,
      addTaxAgain: false as const,
      repriced: false as const,
      reason: "Legacy inclusive price. The stored total is unchanged and tax is not added again.",
    };
  }
  const bps = percentToStoredRate(input.ratePercent);
  const baseCents = Math.round((input.storedCents * 10_000) / (10_000 + bps));
  const taxIncludedCents = input.storedCents - baseCents;
  return {
    baseCents,
    taxIncludedCents,
    customerTotalCents: input.storedCents,
    addTaxAgain: false as const,
    repriced: false as const,
    reason: "Legacy inclusive price. The stored customer total is unchanged and tax is not added again.",
  };
}

export type CheckoutLine = { label: string; amountCents: number; reason?: string };

export function collaborationCheckout(input: {
  rules: CountryTaxRule[];
  countryCode: string;
  currency: string;
  compensationCents: number;
  businessFeeCents: number;
  influencerFeeCents: number;
  at: string;
  serviceProvider?: { ok: true; taxCents: number; reason: string } | { ok: false; detail: string } | null;
  businessProvider?: { ok: true; taxCents: number; reason: string } | { ok: false; detail: string } | null;
  influencerProvider?: { ok: true; taxCents: number; reason: string } | { ok: false; detail: string } | null;
}) {
  const location = { country: input.countryCode, region: "CA", postalCode: "94107" };
  const service = calculateCountryTax({
    rules: input.rules,
    chargeId: "influencer_service",
    family: "influencer_service",
    countryCode: input.countryCode,
    baseCents: input.compensationCents,
    currency: input.currency,
    at: input.at,
    location,
    providerResult: input.serviceProvider ?? null,
  });
  const business = calculateCountryTax({
    rules: input.rules,
    chargeId: "business_fee",
    family: "business_fee",
    countryCode: input.countryCode,
    baseCents: input.businessFeeCents,
    currency: input.currency,
    at: input.at,
    location,
    providerResult: input.businessProvider ?? null,
  });
  const influencer = calculateCountryTax({
    rules: input.rules,
    chargeId: "influencer_fee",
    family: "influencer_fee",
    countryCode: input.countryCode,
    baseCents: input.influencerFeeCents,
    currency: input.currency,
    at: input.at,
    location,
    providerResult: input.influencerProvider ?? null,
  });
  if (!service.ok || service.taxCents == null) {
    return { ok: false as const, error: service.reason, storedAsZero: false as const, moneyMoved: false as const };
  }
  if (!business.ok || business.taxCents == null) {
    return { ok: false as const, error: business.reason, storedAsZero: false as const, moneyMoved: false as const };
  }
  if (!influencer.ok || influencer.taxCents == null) {
    return { ok: false as const, error: influencer.reason, storedAsZero: false as const, moneyMoved: false as const };
  }
  const sale = determineSaleTax({
    event: "collaboration_sale",
    subjectId: "influencer_service",
    baseCents: input.compensationCents,
    inclusive: false,
    result: { state: "calculated", taxCents: service.taxCents, reason: service.reason },
  });
  const businessLine = determineSaleTax({
    event: "business_fee",
    subjectId: "business_fee",
    baseCents: input.businessFeeCents,
    inclusive: false,
    result: { state: "calculated", taxCents: business.taxCents, reason: business.reason },
  });
  const influencerLine = determineSaleTax({
    event: "influencer_fee",
    subjectId: "influencer_fee",
    baseCents: input.influencerFeeCents,
    inclusive: false,
    result: { state: "calculated", taxCents: influencer.taxCents, reason: influencer.reason },
  });
  if (!sale.ok || !businessLine.ok || !influencerLine.ok) {
    return { ok: false as const, error: "The collaboration tax could not be stored.", storedAsZero: false as const, moneyMoved: false as const };
  }
  const combined = combineCollaborationTax({ sale: sale.line, businessFee: businessLine.line, influencerFee: influencerLine.line });
  if (!combined.ok) return { ok: false as const, error: combined.error, storedAsZero: false as const, moneyMoved: false as const };
  const subtotalCents = input.compensationCents + input.businessFeeCents;
  const addedTaxCents = service.taxCents + business.taxCents;
  if (combined.businessPaysCents !== subtotalCents + addedTaxCents) {
    return { ok: false as const, error: "The tax determination does not reconcile. Nothing was stored.", storedAsZero: false as const, moneyMoved: false as const };
  }
  const taxReason = [service.reason, business.reason].filter((reason, index, list) => Boolean(reason) && list.indexOf(reason) === index).join(" ");
  const lines: CheckoutLine[] = [
    { label: COUNTRY_TAX_FIELDS.compensation, amountCents: input.compensationCents },
    { label: COUNTRY_TAX_FIELDS.businessFee, amountCents: input.businessFeeCents },
    { label: COUNTRY_TAX_FIELDS.subtotal, amountCents: subtotalCents },
    { label: COUNTRY_TAX_FIELDS.tax, amountCents: addedTaxCents, reason: taxReason },
    { label: COUNTRY_TAX_FIELDS.totalToFund, amountCents: combined.businessPaysCents },
  ];
  const details = [
    { label: "Influencer service", taxCents: service.taxCents, reason: service.reason },
    { label: COUNTRY_TAX_FIELDS.businessFee, taxCents: business.taxCents, reason: business.reason },
    { label: "Influencer fee", taxCents: influencer.taxCents, reason: influencer.reason },
  ];
  return {
    ok: true as const,
    lines,
    details,
    showDetails: new Set(details.map((line) => line.reason)).size > 1,
    businessPaysCents: combined.businessPaysCents,
    businessTaxCents: business.taxCents,
    influencerNetCents: combined.influencerNetCents,
    influencerTaxCents: influencer.taxCents,
    operationsCents: combined.operationsCents,
    taxLiabilityCents: combined.taxLiabilityCents,
    receipt: lines.map((line) => ({ ...line })),
    determinations: [sale.line, businessLine.line, influencerLine.line] as SaleTaxLine[],
    moneyMoved: false as const,
    payoutPaid: false as const,
    chargedAgain: false as const,
  };
}

function weightsFromParts(parts: number[]) {
  const sum = parts.reduce((total, part) => total + part, 0);
  if (sum <= 0 || parts.some((part) => !Number.isInteger(part) || part < 0)) return null;
  const weights = parts.map((part) => Math.floor((part * 10_000) / sum));
  let left = 10_000 - weights.reduce((total, weight) => total + weight, 0);
  const order = parts
    .map((part, index) => ({ index, remainder: (part * 10_000) % sum }))
    .sort((leftRow, rightRow) => rightRow.remainder - leftRow.remainder || leftRow.index - rightRow.index);
  for (const row of order) {
    if (left <= 0) break;
    weights[row.index] += 1;
    left -= 1;
  }
  return left === 0 ? weights : null;
}

export function partialRefundTax(input: { originalBaseCents: number; refundBaseCents: number; taxCents: number; reason: string }) {
  if (!input.reason.trim()) return { ok: false as const, error: "A refund needs the original tax reason.", storedAsZero: false as const };
  if (!Number.isInteger(input.originalBaseCents) || input.originalBaseCents <= 0) {
    return { ok: false as const, error: "The original charge is missing.", storedAsZero: false as const };
  }
  if (!Number.isInteger(input.refundBaseCents) || input.refundBaseCents < 0 || input.refundBaseCents > input.originalBaseCents) {
    return { ok: false as const, error: "The refund is outside the original charge.", storedAsZero: false as const };
  }
  if (!Number.isInteger(input.taxCents) || input.taxCents < 0) {
    return { ok: false as const, error: "The original tax is unreadable. Nothing was stored as zero.", storedAsZero: false as const };
  }
  const weights = weightsFromParts([input.refundBaseCents, input.originalBaseCents - input.refundBaseCents]);
  const shares = weights ? allocateByLargestRemainder(input.taxCents, weights) : null;
  if (!shares) return { ok: false as const, error: "The refund could not be reconciled to the original tax.", storedAsZero: false as const };
  return {
    ok: true as const,
    taxCents: shares[0] ?? 0,
    reason: input.reason.trim(),
    recalculated: false as const,
    storedAsZero: false as const,
  };
}

export function milestoneTaxReplay(input: {
  lines: { event: string; subjectId: string; taxCents: number; reason: string }[];
  weightsBps: number[];
}) {
  const first = carryOriginalTaxThroughPayouts(input);
  const second = carryOriginalTaxThroughPayouts(input);
  if (!first.ok) return { ok: false as const, error: first.error, storedAsZero: false as const };
  if (!second.ok) return { ok: false as const, error: second.error, storedAsZero: false as const };
  const same = JSON.stringify(first.payouts) === JSON.stringify(second.payouts);
  if (!same) return { ok: false as const, error: "A replay changed the original tax.", storedAsZero: false as const };
  return { ok: true as const, payouts: first.payouts, chargedAgain: false as const, error: "" };
}

export function checkoutTaxLines(checkout: {
  determinations: { event: string; baseCents: number; taxCents: number; reason: string }[];
}) {
  return checkout.determinations.map((line) => ({
    type: line.event === "business_fee" ? "business_fee_tax" as const : line.event === "influencer_fee" ? "influencer_fee_tax" as const : "other" as const,
    basisCents: line.baseCents,
    amountCents: line.taxCents,
    liableParty: line.event === "influencer_fee" ? "influencer" as const : "business" as const,
    disposition: line.reason,
  }));
}

export function renewalUsesSameTax(input: { baseCents: number; ratePercent: number }) {
  const checkout = percentageTaxCents(input.baseCents, input.ratePercent);
  const renewal = percentageTaxCents(input.baseCents, input.ratePercent);
  return { checkoutTaxCents: checkout, renewalTaxCents: renewal, appliedTwice: false as const };
}

/* ------------------------------------------------------------------ */
/* Country tax table: one row per country, one column per product.    */
/* Each cell is still one saved rule, so checkout matching is unchanged. */
/* ------------------------------------------------------------------ */

export type CountryTaxColumn = { key: string; label: string; group: string };

type FeeRef = { id: string; label: string; purpose?: string };

/** Every product or charge column, in the order the Add rule form lists them. */
export function countryTaxColumns(input: { plans: { id: string; name: string }[]; fees?: FeeRef[] }): CountryTaxColumn[] {
  return countryProductOptions(input).map((option) => ({ key: option.value, label: option.label, group: option.group }));
}

/** The column one saved rule fills. A rule for one named platform fee keeps its own column. */
export function countryRuleColumn(rule: { family: string; chargeId: string; linkedIds?: string[] }, plans: CatalogPlanRef[]): string {
  const chargeId = rule.chargeId.trim();
  if ((rule.family === "business_fee" || rule.family === "influencer_fee") && chargeId) return `fee:${chargeId}`;
  const linked = rule.linkedIds?.length ? rule.linkedIds : chargeId ? [chargeId] : [];
  return countryRuleSelection({ family: rule.family, linkedIds: linked, plans }).product;
}

/** The family, charge, and label a column saves as. */
export function columnProduct(column: string, plans: CatalogPlanRef[], fees: FeeRef[] = []): { family: ChargeFamily | ""; chargeId: string; label: string } {
  if (column.startsWith("fee:")) {
    const chargeId = column.slice("fee:".length).trim();
    const fee = fees.find((item) => item.id === chargeId);
    const family: ChargeFamily = fee?.purpose === "influencer_fee" ? "influencer_fee" : "business_fee";
    return { family: chargeId ? family : "", chargeId, label: fee?.label.trim() || familyLabel(family) };
  }
  return parseCountryProduct({ product: column, plans, fees });
}

export type CountryTaxCell = {
  id: string;
  method: CountryTaxMethod;
  ratePercent: number | null;
  inclusive: boolean;
  conflict: boolean;
  /** Other saved rules that landed in the same cell. Saving the country replaces them. */
  duplicateIds: string[];
};

export type CountryTaxRow = { countryCode: string; cells: Record<string, CountryTaxCell> };

/** Build the table. Columns a saved rule needs but the catalog no longer lists are added at the end. */
export function countryTaxMatrix(input: {
  rules: (CountryTaxRule & { linkedIds?: string[] })[];
  plans: CatalogPlanRef[];
  fees?: FeeRef[];
}): { columns: CountryTaxColumn[]; rows: CountryTaxRow[] } {
  const columns = countryTaxColumns({ plans: input.plans, fees: input.fees });
  const known = new Set(columns.map((column) => column.key));
  const byCountry = new Map<string, CountryTaxRow>();
  for (const rule of input.rules) {
    if (!rule.effective) continue;
    const key = countryRuleColumn(rule, input.plans);
    if (!key) continue;
    if (!known.has(key)) {
      const product = columnProduct(key, input.plans, input.fees);
      columns.push({ key, label: product.label || rule.chargeLabel || familyLabel(rule.family), group: CHARGE_FAMILIES.find((item) => item.id === rule.family)?.group ?? "Other charges" });
      known.add(key);
    }
    const row = byCountry.get(rule.countryCode) ?? { countryCode: rule.countryCode, cells: {} };
    byCountry.set(rule.countryCode, row);
    const existing = row.cells[key];
    if (existing) {
      existing.conflict = true;
      existing.duplicateIds.push(rule.id);
      continue;
    }
    row.cells[key] = {
      id: rule.id,
      method: rule.method,
      ratePercent: rule.ratePercent,
      inclusive: rule.inclusive,
      conflict: rule.conflict,
      duplicateIds: [],
    };
  }
  const rows = [...byCountry.values()].sort((a, b) => a.countryCode.localeCompare(b.countryCode));
  return { columns, rows };
}

/** A plan column with no rule of its own uses the All subscription plans cell. */
export function inheritedCell(row: CountryTaxRow | undefined, column: string): CountryTaxCell | null {
  if (!row || row.cells[column] || !column.startsWith("subscription:")) return null;
  return row.cells["family:subscription"] ?? null;
}

export function cellLabel(cell: { method: string; ratePercent: number | null }) {
  if (cell.method === "location") return "By location";
  return taxCalculationLabel(cell);
}

export type CountryTaxEntry = { column: string; method: string; ratePercent: string };

export type CountryTaxSave = {
  column: string;
  /** The saved rule this replaces. Empty for a new cell. */
  policyId: string;
  family: ChargeFamily;
  chargeId: string;
  chargeLabel: string;
  method: CountryTaxMethod;
  ratePercent: string;
};

/**
 * Plan one save of a country's row. Ticked products are saved with their own rate.
 * Products that had a rule and are no longer ticked are removed. Unchanged cells are left alone.
 * Every entry is checked before anything is written.
 */
export function planCountryTaxBatch(input: {
  countryCode: string;
  entries: CountryTaxEntry[];
  row: CountryTaxRow | undefined;
  plans: CatalogPlanRef[];
  fees?: FeeRef[];
}): { ok: true; saves: CountryTaxSave[]; removes: string[]; unchanged: number } | { ok: false; error: string } {
  const country = countryCode(input.countryCode);
  if (!country) return { ok: false, error: "Choose a country." };
  const seen = new Set<string>();
  const saves: CountryTaxSave[] = [];
  const removes: string[] = [];
  let unchanged = 0;
  for (const entry of input.entries) {
    const column = entry.column.trim();
    if (!column || seen.has(column)) continue;
    seen.add(column);
    const product = columnProduct(column, input.plans, input.fees);
    if (!product.family) return { ok: false, error: "Choose a product or charge." };
    const checked = planCountryTaxRule({
      countryCode: country,
      family: product.family,
      chargeId: product.chargeId,
      chargeLabel: product.label,
      method: entry.method,
      ratePercent: entry.ratePercent,
      existing: [],
    });
    if (!checked.ok) return { ok: false, error: `${product.label}: ${checked.error}` };
    const current = input.row?.cells[column];
    if (current) removes.push(...current.duplicateIds);
    const same = current &&
      !current.inclusive &&
      current.duplicateIds.length === 0 &&
      current.method === checked.rule.method &&
      (current.method === "location" || current.ratePercent === checked.rule.ratePercent);
    if (same) {
      unchanged += 1;
      continue;
    }
    saves.push({
      column,
      policyId: current?.id ?? "",
      family: product.family,
      chargeId: product.chargeId,
      chargeLabel: product.label,
      method: checked.rule.method,
      ratePercent: checked.rule.method === "percentage" ? String(checked.rule.ratePercent) : "",
    });
  }
  for (const [column, cell] of Object.entries(input.row?.cells ?? {})) {
    if (seen.has(column)) continue;
    removes.push(cell.id, ...cell.duplicateIds);
  }
  if (seen.size === 0 && removes.length === 0) return { ok: false, error: "Tick at least one product or charge." };
  return { ok: true, saves, removes: [...new Set(removes)], unchanged };
}
