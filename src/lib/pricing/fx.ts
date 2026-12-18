/**
 * A local-currency estimate beside a USD price, for information only. Influrios charges in USD everywhere;
 * the estimate helps a buyer see the value in their own currency without doing the sum.
 *
 * Rates come from a public daily USD rate feed, kept for 12 hours. If the feed can't be read and the
 * saved rates are more than a week old, no estimate is shown.
 */
import { prisma } from "@/lib/db";

export const FX_SOURCE = { name: "ExchangeRate-API (open access)", url: "https://open.er-api.com/v6/latest/USD" } as const;
const FX_KEY = "pricing.fxRates";
const FRESH_MS = 12 * 60 * 60 * 1000;
const STALE_MS = 7 * 24 * 60 * 60 * 1000;

export type FxRates = { rates: Record<string, number>; asOf: string; fetchedAt: string };

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export function parseFxFeed(body: unknown): { rates: Record<string, number>; asOf: string } | null {
  if (!body || typeof body !== "object") return null;
  const data = body as { result?: unknown; base_code?: unknown; rates?: unknown; time_last_update_utc?: unknown };
  if (data.result !== "success" || data.base_code !== "USD" || !data.rates || typeof data.rates !== "object") return null;
  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(data.rates as Record<string, unknown>)) {
    if (/^[A-Z]{3}$/.test(code) && typeof value === "number" && Number.isFinite(value) && value > 0) rates[code] = value;
  }
  if (!Object.keys(rates).length) return null;
  return { rates, asOf: typeof data.time_last_update_utc === "string" ? data.time_last_update_utc : "" };
}

function storedRates(value: unknown): FxRates | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<FxRates>;
  if (!v.rates || typeof v.rates !== "object" || typeof v.fetchedAt !== "string") return null;
  return { rates: v.rates as Record<string, number>, asOf: typeof v.asOf === "string" ? v.asOf : "", fetchedAt: v.fetchedAt };
}

/** Today's USD rates: saved ones while fresh, else read the feed; stale ones only up to a week. */
export async function usdRates(input: { now?: Date; fetcher?: Fetcher } = {}): Promise<FxRates | null> {
  const now = input.now ?? new Date();
  const row = await prisma.platformSetting.findUnique({ where: { key: FX_KEY } }).catch(() => null);
  const saved = storedRates(row?.value);
  const age = saved ? now.getTime() - new Date(saved.fetchedAt).getTime() : Infinity;
  if (saved && age < FRESH_MS) return saved;
  try {
    const fetcher = input.fetcher ?? fetch;
    const response = await fetcher(FX_SOURCE.url, { signal: AbortSignal.timeout(3000), cache: "no-store" });
    const parsed = response.ok ? parseFxFeed(await response.json()) : null;
    if (parsed) {
      const value: FxRates = { ...parsed, fetchedAt: now.toISOString() };
      await prisma.platformSetting.upsert({ where: { key: FX_KEY }, create: { key: FX_KEY, value }, update: { value } }).catch(() => null);
      return value;
    }
  } catch {
    // Fall through to saved rates.
  }
  return saved && age < STALE_MS ? saved : null;
}

/** "₦15,600" for 1,000 USD cents at 15.6 NGN per USD cent-equivalent; null for USD or an unknown currency. */
export function localAmountLabel(usdCents: number, currency: string, rates: Record<string, number>): string | null {
  const code = currency.trim().toUpperCase();
  const rate = rates[code];
  if (!rate || code === "USD" || usdCents <= 0) return null;
  const amount = (usdCents / 100) * rate;
  try {
    const digits = amount >= 100 ? 0 : 2;
    return new Intl.NumberFormat("en", { style: "currency", currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
  } catch {
    return null;
  }
}

/** The estimate for a country's currency, or null when there is nothing useful to show. */
export async function localEstimate(usdCents: number, countryCode: string | null | undefined, rates?: FxRates | null): Promise<string | null> {
  const code = (countryCode ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || usdCents <= 0) return null;
  const { corridorCountryByCode } = await import("@/lib/corridor-countries");
  const currency = corridorCountryByCode(code)?.currency ?? "";
  if (!currency || currency === "USD") return null;
  const live = rates === undefined ? await usdRates() : rates;
  return live ? localAmountLabel(usdCents, currency, live.rates) : null;
}
