/**
 * The admin Pricing table: country rows × product columns, and the plan for saving one country.
 * Pure, so the page, the save action and tests share it.
 */
import { DEFAULT_COUNTRY, extraMethod, isPricePeriod, type PricePeriod, type PriceRow } from "@/lib/pricing/quote";

export type PricingProduct = {
  /** productKey|period, unique per column. */
  column: string;
  productKey: string;
  period: PricePeriod;
  label: string;
  group: "Subscriptions" | "Add-ons";
  /** The product's own price, used when no row sets one. Null when the product has none. */
  productPriceCents: number | null;
  /** The tax column this product is taxed under (country tax table). */
  chargeId: string;
  chargeKeys: string[];
};

export const PRICING_COPY = {
  title: "Pricing",
  defaultRow: "All other countries",
  base: "Base price",
  extraOff: "Off",
  extraPercent: "% of base",
  extraFixed: "Fixed",
  fee: "Transaction fee",
  tax: "Tax",
  show: "Show to customer",
  useDefault: "Uses default",
} as const;

export function priceColumn(productKey: string, period: string) {
  return `${productKey}|${period}`;
}

export function splitPriceColumn(column: string): { productKey: string; period: PricePeriod } | null {
  const at = column.lastIndexOf("|");
  if (at <= 0) return null;
  const productKey = column.slice(0, at);
  const period = column.slice(at + 1);
  if (!isPricePeriod(period)) return null;
  return { productKey, period };
}

export function pricingProducts(input: {
  plans: { id: string; code: string; name: string; amountCents: number; annualCents: number | null; keys: string[] }[];
  campaignPageCents: number | null;
  featured: { id: string; name: string; priceCents: number }[];
  mentorshipCents: number;
}): PricingProduct[] {
  const out: PricingProduct[] = [];
  for (const plan of input.plans) {
    if (!plan.code.trim()) continue;
    const key = `plan:${plan.code.trim().toUpperCase()}`;
    if (plan.amountCents > 0) out.push({ column: priceColumn(key, "month"), productKey: key, period: "month", label: `${plan.name} · monthly`, group: "Subscriptions", productPriceCents: plan.amountCents, chargeId: plan.id, chargeKeys: plan.keys });
    if (plan.annualCents && plan.annualCents > 0) out.push({ column: priceColumn(key, "year"), productKey: key, period: "year", label: `${plan.name} · yearly`, group: "Subscriptions", productPriceCents: plan.annualCents, chargeId: plan.id, chargeKeys: plan.keys });
  }
  out.push({ column: priceColumn("campaign_page", "once"), productKey: "campaign_page", period: "once", label: "Extra campaign page", group: "Add-ons", productPriceCents: input.campaignPageCents && input.campaignPageCents > 0 ? input.campaignPageCents : null, chargeId: "", chargeKeys: [] });
  for (const pkg of input.featured) {
    const key = `featured:${pkg.id}`;
    out.push({ column: priceColumn(key, "once"), productKey: key, period: "once", label: `Featured · ${pkg.name}`, group: "Add-ons", productPriceCents: pkg.priceCents, chargeId: "", chargeKeys: [] });
  }
  out.push({ column: priceColumn("mentorship", "once"), productKey: "mentorship", period: "once", label: "Paid mentorship", group: "Add-ons", productPriceCents: input.mentorshipCents, chargeId: "", chargeKeys: [] });
  return out;
}

/** Country rows: the default row first, then each country with a row of its own, by code. */
export function pricingRows(rows: PriceRow[]): { countryCode: string; cells: Record<string, PriceRow> }[] {
  const byCountry = new Map<string, Record<string, PriceRow>>();
  byCountry.set(DEFAULT_COUNTRY, {});
  for (const row of rows) {
    const cells = byCountry.get(row.countryCode) ?? {};
    cells[priceColumn(row.productKey, row.period)] = row;
    byCountry.set(row.countryCode, cells);
  }
  return [...byCountry.entries()]
    .sort(([a], [b]) => (a === DEFAULT_COUNTRY ? -1 : b === DEFAULT_COUNTRY ? 1 : a.localeCompare(b)))
    .map(([countryCode, cells]) => ({ countryCode, cells }));
}

/** What the admin types for one product in one country. Money in dollars, percent as %. */
export type PriceEntry = {
  column: string;
  base: string;
  extra1Method: string;
  extra1Value: string;
  extra2Method: string;
  extra2Value: string;
  showFee: boolean;
  showExtra1: boolean;
  showExtra2: boolean;
};

export type PriceSave = {
  productKey: string;
  period: PricePeriod;
  basePriceCents: number | null;
  extra1Method: string;
  extra1Value: number;
  extra2Method: string;
  extra2Value: number;
  showFee: boolean;
  showExtra1: boolean;
  showExtra2: boolean;
};

function money(text: string): number | null | "bad" {
  const t = text.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return "bad";
  const cents = Math.round(Number(t) * 100);
  return cents > 100_000_00 ? "bad" : cents;
}

function percentBps(text: string): number | "bad" {
  const t = text.trim().replace(/%$/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return "bad";
  const bps = Math.round(Number(t) * 100);
  return bps > 10000 ? "bad" : bps;
}

export function entryFromRow(column: string, row: PriceRow | undefined): PriceEntry {
  const extraText = (method: string, value: number) => (method === "percent" ? String(value / 100) : method === "fixed" ? (value / 100).toFixed(2) : "");
  return {
    column,
    base: row?.basePriceCents != null ? (row.basePriceCents / 100).toFixed(2) : "",
    extra1Method: row ? extraMethod(row.extra1Method) : "off",
    extra1Value: row ? extraText(row.extra1Method, row.extra1Value) : "",
    extra2Method: row ? extraMethod(row.extra2Method) : "off",
    extra2Value: row ? extraText(row.extra2Method, row.extra2Value) : "",
    showFee: row?.showFee ?? false,
    showExtra1: row?.showExtra1 ?? true,
    showExtra2: row?.showExtra2 ?? true,
  };
}

/** True when the entry sets nothing beyond the defaults, so no row is needed. */
function isBlank(save: PriceSave) {
  return save.basePriceCents == null && save.extra1Method === "off" && save.extra2Method === "off" && !save.showFee && save.showExtra1 && save.showExtra2;
}

/**
 * Plan the save of one country's prices. A blank entry removes that product's row; a country
 * (not the default row) with no entries left is removed entirely.
 */
export function planCountryPrices(input: {
  countryCode: string;
  entries: PriceEntry[];
  products: PricingProduct[];
  labels: Record<string, string>;
}): { ok: true; countryCode: string; saves: PriceSave[]; removes: { productKey: string; period: PricePeriod }[] } | { ok: false; error: string } {
  const countryCode = input.countryCode.trim().toUpperCase();
  if (countryCode !== DEFAULT_COUNTRY && !/^[A-Z]{2}$/.test(countryCode)) return { ok: false, error: "Choose a country." };
  const known = new Map(input.products.map((p) => [p.column, p]));
  const saves: PriceSave[] = [];
  const removes: { productKey: string; period: PricePeriod }[] = [];
  const seen = new Set<string>();
  for (const entry of input.entries) {
    const product = known.get(entry.column);
    if (!product || seen.has(entry.column)) continue;
    seen.add(entry.column);
    const name = input.labels[entry.column] ?? product.label;
    const base = money(entry.base);
    if (base === "bad") return { ok: false, error: `${name}: enter the base price in USD, like 19.99.` };
    const extras: { method: string; value: number }[] = [];
    for (const [method, value] of [[entry.extra1Method, entry.extra1Value], [entry.extra2Method, entry.extra2Value]] as const) {
      const m = extraMethod(method);
      if (m === "off") { extras.push({ method: "off", value: 0 }); continue; }
      const parsed = m === "percent" ? percentBps(value) : money(value);
      if (parsed === "bad" || parsed == null) return { ok: false, error: `${name}: enter the extra charge as ${m === "percent" ? "a percent from 0 to 100" : "an amount in USD"}.` };
      extras.push({ method: m, value: parsed });
    }
    const save: PriceSave = {
      productKey: product.productKey,
      period: product.period,
      basePriceCents: base,
      extra1Method: extras[0].method,
      extra1Value: extras[0].value,
      extra2Method: extras[1].method,
      extra2Value: extras[1].value,
      showFee: Boolean(entry.showFee),
      showExtra1: entry.showExtra1 !== false,
      showExtra2: entry.showExtra2 !== false,
    };
    if (isBlank(save)) removes.push({ productKey: product.productKey, period: product.period });
    else saves.push(save);
  }
  // Products left out of the entries are removed too, so the dialog is the whole truth for the country.
  for (const product of input.products) {
    if (!seen.has(product.column)) removes.push({ productKey: product.productKey, period: product.period });
  }
  return { ok: true, countryCode, saves, removes };
}

/** Gateway fee rate form: percent and fixed, as typed. */
export function parseFeeRate(input: { percent: string; fixed: string }): { ok: true; percentBps: number; fixedCents: number } | { ok: false; error: string } {
  const bps = input.percent.trim() ? percentBps(input.percent) : 0;
  if (bps === "bad") return { ok: false, error: "Enter the percent fee from 0 to 100, like 2.9." };
  const fixed = money(input.fixed);
  if (fixed === "bad") return { ok: false, error: "Enter the fixed fee in USD, like 0.30." };
  return { ok: true, percentBps: bps, fixedCents: fixed ?? 0 };
}
