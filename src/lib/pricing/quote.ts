/**
 * The pricing quote: one place that turns a country's price row into what the customer pays.
 *
 * Order: base price → discount → extras (taxed like the base) → tax → gateway transaction fee.
 * The fee is always passed to the customer. It is worked out on the total including tax and is
 * not taxed. Tax is always its own line. A hidden extra or a hidden fee folds into the price line
 * above it; nothing is ever dropped from the total.
 *
 * Everything here is pure so the admin preview, checkout and receipts all read the same numbers.
 */

export const PRICE_PERIODS = ["month", "year", "once"] as const;
export type PricePeriod = (typeof PRICE_PERIODS)[number];

export const EXTRA_METHODS = ["off", "percent", "fixed"] as const;
export type ExtraMethod = (typeof EXTRA_METHODS)[number];

/** Accounts a priced element can move to after payment. The fee stays with the gateway. */
export type PriceAccount = "COLLABORATION" | "SUBSCRIPTION" | "OPERATIONS" | "TAX" | "GATEWAY";

/** Row id "*" is the default row, used by every country without its own row. */
export const DEFAULT_COUNTRY = "*";

export type PriceSettings = {
  extra1Enabled: boolean;
  extra1Name: string;
  extra1Account: string;
  extra2Enabled: boolean;
  extra2Name: string;
  extra2Account: string;
};

export const EMPTY_PRICE_SETTINGS: PriceSettings = {
  extra1Enabled: false,
  extra1Name: "",
  extra1Account: "OPERATIONS",
  extra2Enabled: false,
  extra2Name: "",
  extra2Account: "OPERATIONS",
};

export type FeeRate = { gateway: string; percentBps: number; fixedCents: number; version: number };

export type PriceRow = {
  id: string;
  countryCode: string;
  productKey: string;
  period: string;
  basePriceCents: number | null;
  extra1Method: string;
  extra1Value: number;
  extra2Method: string;
  extra2Value: number;
  showFee: boolean;
  showExtra1: boolean;
  showExtra2: boolean;
  version: number;
};

export type TaxResult = { ok: true; taxCents: number; reason: string } | { ok: false; reason: string };

export type QuoteLine = {
  key: "base" | "discount" | "extra1" | "extra2" | "tax" | "fee";
  label: string;
  amountCents: number;
};

export type QuoteElement = {
  key: "base" | "extra1" | "extra2" | "tax" | "fee";
  label: string;
  amountCents: number;
  shown: boolean;
  account: PriceAccount;
};

export type PriceQuote = {
  ok: true;
  countryCode: string;
  productKey: string;
  period: PricePeriod;
  currency: "USD";
  /** Where the base price came from: the country's row, the default row, or the product itself. */
  baseSource: "country" | "default" | "product";
  rowId: string;
  rowVersion: number;
  baseCents: number;
  discountCents: number;
  extra1Cents: number;
  extra2Cents: number;
  /** Base − discount + extras: what tax is charged on. */
  taxableCents: number;
  taxCents: number;
  taxReason: string;
  feeCents: number;
  feeGateway: string;
  feeRateVersion: number;
  totalCents: number;
  /** Each element at full value, for the admin view and for moving money to its account. */
  elements: QuoteElement[];
  /** What the customer sees: hidden extras and a hidden fee are folded into the price line. */
  lines: QuoteLine[];
};

export type QuoteFailure = { ok: false; reason: string };

export function isPricePeriod(value: string): value is PricePeriod {
  return (PRICE_PERIODS as readonly string[]).includes(value);
}

export function extraMethod(value: string): ExtraMethod {
  return (EXTRA_METHODS as readonly string[]).includes(value) ? (value as ExtraMethod) : "off";
}

function account(value: string, fallback: PriceAccount): PriceAccount {
  const v = value.trim().toUpperCase();
  return v === "OPERATIONS" || v === "SUBSCRIPTION" || v === "COLLABORATION" ? v : fallback;
}

/** Basis points of an amount, rounded half up to a whole cent. */
export function bpsOf(amountCents: number, bps: number): number {
  if (amountCents <= 0 || bps <= 0) return 0;
  return Math.round((amountCents * bps) / 10000);
}

/** The amount of one extra: off, a percent of the base price (bps), or a fixed amount. */
export function extraAmount(method: string, value: number, baseCents: number): number {
  const m = extraMethod(method);
  if (m === "off" || !Number.isFinite(value) || value <= 0) return 0;
  return m === "percent" ? bpsOf(baseCents, Math.round(value)) : Math.round(value);
}

/** The fee the gateway charges on what it collects: percent of the amount plus a fixed part. */
export function gatewayFeeCents(rate: FeeRate | null, amountCents: number): number {
  if (!rate || amountCents <= 0) return 0;
  return bpsOf(amountCents, Math.max(0, rate.percentBps)) + Math.max(0, rate.fixedCents);
}

/**
 * The row that prices this product in this country. The country's own row sets the extras and
 * show switches; its base price, when empty, comes from the default row, then the product itself.
 */
export function pickPriceRow(rows: PriceRow[], input: { countryCode: string; productKey: string; period: string }) {
  const country = input.countryCode.trim().toUpperCase();
  const find = (code: string) => rows.find((r) => r.countryCode === code && r.productKey === input.productKey && r.period === input.period) ?? null;
  const own = country && country !== DEFAULT_COUNTRY ? find(country) : null;
  const fallback = find(DEFAULT_COUNTRY);
  const row = own ?? fallback;
  if (own?.basePriceCents != null) return { row, source: "country" as const, baseCents: own.basePriceCents };
  if (fallback?.basePriceCents != null) return { row, source: "default" as const, baseCents: fallback.basePriceCents };
  return { row, source: "product" as const, baseCents: null };
}

export function quotePrice(input: {
  rows: PriceRow[];
  settings: PriceSettings;
  countryCode: string;
  productKey: string;
  period: PricePeriod;
  /** The product's own price, used only when neither the country nor the default row sets one. */
  productPriceCents?: number | null;
  discountCents?: number;
  /** The country's primary gateway rate. Null charges no fee (no rate saved yet). */
  feeRate: FeeRate | null;
  /** Tax on the taxable amount (base − discount + extras), from the country tax rules. */
  tax: (taxableCents: number) => TaxResult;
  /** The account the base price moves to. */
  baseAccount: PriceAccount;
  labels?: { base?: string; discount?: string; tax?: string; fee?: string };
}): PriceQuote | QuoteFailure {
  const picked = pickPriceRow(input.rows, input);
  const baseCents = picked.baseCents ?? input.productPriceCents ?? null;
  if (baseCents == null || !Number.isInteger(baseCents) || baseCents < 0) {
    return { ok: false, reason: "No price is set for this product." };
  }
  const row = picked.row;
  const discountCents = Math.min(baseCents, Math.max(0, Math.round(input.discountCents ?? 0)));
  const s = input.settings;
  const extra1On = Boolean(row && s.extra1Enabled && s.extra1Name.trim());
  const extra2On = Boolean(row && s.extra2Enabled && s.extra2Name.trim());
  const extra1Cents = extra1On && row ? extraAmount(row.extra1Method, row.extra1Value, baseCents) : 0;
  const extra2Cents = extra2On && row ? extraAmount(row.extra2Method, row.extra2Value, baseCents) : 0;
  const taxableCents = baseCents - discountCents + extra1Cents + extra2Cents;
  const tax = input.tax(taxableCents);
  if (!tax.ok) return { ok: false, reason: tax.reason };
  const taxCents = tax.taxCents;
  const feeCents = gatewayFeeCents(input.feeRate, taxableCents + taxCents);
  const totalCents = taxableCents + taxCents + feeCents;

  const showExtra1 = row?.showExtra1 ?? true;
  const showExtra2 = row?.showExtra2 ?? true;
  const showFee = row?.showFee ?? false;
  const labels = {
    base: input.labels?.base ?? "Price",
    discount: input.labels?.discount ?? "Discount",
    tax: input.labels?.tax ?? "Tax",
    fee: input.labels?.fee ?? "Transaction fee",
  };

  const elements: QuoteElement[] = [
    { key: "base", label: labels.base, amountCents: baseCents - discountCents, shown: true, account: input.baseAccount },
  ];
  if (extra1Cents > 0) elements.push({ key: "extra1", label: s.extra1Name.trim(), amountCents: extra1Cents, shown: showExtra1, account: account(s.extra1Account, "OPERATIONS") });
  if (extra2Cents > 0) elements.push({ key: "extra2", label: s.extra2Name.trim(), amountCents: extra2Cents, shown: showExtra2, account: account(s.extra2Account, "OPERATIONS") });
  elements.push({ key: "tax", label: labels.tax, amountCents: taxCents, shown: true, account: "TAX" });
  if (feeCents > 0) elements.push({ key: "fee", label: labels.fee, amountCents: feeCents, shown: showFee, account: "GATEWAY" });

  // Customer lines: hidden extras and a hidden fee fold into the price line.
  const folded = elements.filter((e) => !e.shown && e.key !== "tax").reduce((sum, e) => sum + e.amountCents, 0);
  const lines: QuoteLine[] = [{ key: "base", label: labels.base, amountCents: baseCents + folded }];
  if (discountCents > 0) lines.push({ key: "discount", label: labels.discount, amountCents: -discountCents });
  for (const e of elements) {
    if (e.key === "base" || e.key === "tax" || !e.shown) continue;
    if (e.key === "fee") continue;
    lines.push({ key: e.key, label: e.label, amountCents: e.amountCents });
  }
  lines.push({ key: "tax", label: labels.tax, amountCents: taxCents });
  const fee = elements.find((e) => e.key === "fee");
  if (fee?.shown) lines.push({ key: "fee", label: fee.label, amountCents: fee.amountCents });

  return {
    ok: true,
    countryCode: input.countryCode.trim().toUpperCase(),
    productKey: input.productKey,
    period: input.period,
    currency: "USD",
    baseSource: picked.source,
    rowId: row?.id ?? "",
    rowVersion: row?.version ?? 0,
    baseCents,
    discountCents,
    extra1Cents,
    extra2Cents,
    taxableCents,
    taxCents,
    taxReason: tax.reason,
    feeCents,
    feeGateway: input.feeRate?.gateway ?? "",
    feeRateVersion: input.feeRate?.version ?? 0,
    totalCents,
    elements,
    lines,
  };
}

/** Product keys the pricing table knows. Plans and featured packages carry their own id. */
export function productKeyFor(input: { kind: "plan"; code: string } | { kind: "featured"; packageId: string } | { kind: "campaign_page" | "mentorship" | "business_fee" | "influencer_fee" | "others" }): string {
  if (input.kind === "plan") return `plan:${input.code.trim().toUpperCase()}`;
  if (input.kind === "featured") return `featured:${input.packageId.trim()}`;
  return input.kind;
}

/** The tax column a product key is taxed under, matching the country tax table. */
export function taxFamilyFor(productKey: string) {
  if (productKey.startsWith("plan:")) return "subscription" as const;
  if (productKey.startsWith("featured:")) return "featured_placement" as const;
  if (productKey === "campaign_page" || productKey === "mentorship" || productKey === "business_fee" || productKey === "influencer_fee") return productKey;
  return "others" as const;
}
