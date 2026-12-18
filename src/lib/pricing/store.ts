/**
 * Reads the pricing table (country prices, the two extra charges, gateway fee rates) and builds a quote.
 * The fee rate is the country's primary gateway: its own or its group's, else the default gateway.
 */
import { prisma } from "@/lib/db";
import {
  DEFAULT_COUNTRY,
  EMPTY_PRICE_SETTINGS,
  pickPriceRow,
  quotePrice,
  taxFamilyFor,
  type FeeRate,
  type PriceAccount,
  type PricePeriod,
  type PriceRow,
  type PriceSettings,
  type TaxResult,
} from "@/lib/pricing/quote";

export async function loadPriceSettings(): Promise<PriceSettings> {
  const row = await prisma.priceElementSettings.findUnique({ where: { id: "default" } }).catch(() => null);
  if (!row) return EMPTY_PRICE_SETTINGS;
  return {
    extra1Enabled: row.extra1Enabled,
    extra1Name: row.extra1Name,
    extra1Account: row.extra1Account,
    extra2Enabled: row.extra2Enabled,
    extra2Name: row.extra2Name,
    extra2Account: row.extra2Account,
  };
}

export async function loadFeeRates(): Promise<FeeRate[]> {
  const rows = await prisma.gatewayFeeRate.findMany().catch(() => []);
  return rows.map((r) => ({ gateway: r.gateway, percentBps: r.percentBps, fixedCents: r.fixedCents, version: r.version }));
}

/** Rows for one product in one country, plus the default row. */
export async function loadPriceRows(productKey: string, countryCode?: string | null): Promise<PriceRow[]> {
  const codes = [DEFAULT_COUNTRY];
  const country = (countryCode ?? "").trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(country)) codes.push(country);
  return prisma.countryPrice.findMany({ where: { productKey, countryCode: { in: codes } } }).catch(() => []);
}

/** The fee rate of the gateway a new payment from this country opens on first. */
export async function primaryFeeRate(countryCode: string | null | undefined, rates?: FeeRate[]): Promise<FeeRate | null> {
  const { gatewayCandidates } = await import("@/lib/payment-gateway-resolver");
  const { gatewayFamily } = await import("@/lib/payment-flows");
  const candidates = await gatewayCandidates(countryCode).catch(() => []);
  const family = gatewayFamily(candidates[0]?.code);
  if (!family) return null;
  const all = rates ?? (await loadFeeRates());
  return all.find((r) => r.gateway === family) ?? null;
}

/**
 * The base price for a product in a country: its own row, else the default row, else the fallback.
 * Used where a price used to be written into the code.
 */
export async function basePriceCents(input: { productKey: string; period: PricePeriod; countryCode?: string | null; fallbackCents: number }): Promise<number> {
  const rows = await loadPriceRows(input.productKey, input.countryCode);
  const picked = pickPriceRow(rows, { countryCode: input.countryCode ?? "", productKey: input.productKey, period: input.period });
  return picked.row?.basePriceCents ?? input.fallbackCents;
}

/** A full quote for one product in one country, with tax from the country tax table. */
export async function priceQuote(input: {
  countryCode: string | null | undefined;
  productKey: string;
  period: PricePeriod;
  productPriceCents?: number | null;
  discountCents?: number;
  baseAccount: PriceAccount;
  chargeId?: string;
  chargeKeys?: string[];
}) {
  const countryCode = (input.countryCode ?? "").trim().toUpperCase();
  const [rows, settings, feeRate] = await Promise.all([
    loadPriceRows(input.productKey, countryCode),
    loadPriceSettings(),
    primaryFeeRate(countryCode),
  ]);
  const { loadCountryRules } = await import("@/lib/tax-settings");
  const { calculateCountryTax } = await import("@/lib/country-tax");
  const rules = await loadCountryRules().catch(() => []);
  const tax = (taxableCents: number): TaxResult => {
    if (taxableCents <= 0 || !/^[A-Z]{2}$/.test(countryCode)) return { ok: true, taxCents: 0, reason: "No tax rate for this country." };
    const calc = calculateCountryTax({
      rules,
      chargeId: input.chargeId ?? "",
      chargeKeys: input.chargeKeys,
      family: taxFamilyFor(input.productKey),
      countryCode,
      baseCents: taxableCents,
      currency: "USD",
      at: new Date().toISOString(),
    });
    if (calc.ok) return { ok: true, taxCents: calc.taxCents ?? 0, reason: calc.reason };
    if (calc.status === "missing_rule" || calc.status === "missing_location") return { ok: true, taxCents: 0, reason: "No tax rate for this country." };
    return { ok: false, reason: `${calc.reason} Nothing was charged.` };
  };
  return quotePrice({ ...input, countryCode, rows, settings, feeRate, tax });
}
