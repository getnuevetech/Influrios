import { updateCorridor } from "@/lib/collab-control-plane";
import { prisma } from "@/lib/db";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { storedCurrencyCode } from "@/lib/money";

export const ROUTE_FIELDS_MESSAGE =
  "Currency, precision and the country's gateway are edited on Payment settings → Country routes.";

/** Minor digits for a currency, from the platform's own formatter (JPY 0, USD 2, KWD 3). */
export function catalogMinorDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/**
 * Save one country: its gateway (blank uses its group's), payout methods, notes, and currency only when it
 * differs from the country list. One gateway is written into the collection, holding and payout slots.
 */
export async function saveCanonicalCountryRoute(input: {
  countryCode: string;
  actor: string;
  gatewayCode: string;
  currency?: string;
  minorDigits?: number | null;
  payoutMethods?: string[];
  notes?: string;
}) {
  const countryCode = input.countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error("Use a two-letter country code.");
  const country = corridorCountryByCode(countryCode);
  const corridor = await prisma.countryActivationCorridor.findUnique({ where: { countryCode } });
  if (!corridor) throw new Error("Add this country first.");
  const currency = storedCurrencyCode(input.currency || corridor.currency || country?.currency);
  if (!currency) throw new Error("Choose a currency.");
  const minorDigits =
    input.minorDigits == null || Number.isNaN(input.minorDigits) ? catalogMinorDigits(currency) : input.minorDigits;
  if (!Number.isInteger(minorDigits) || minorDigits < 0 || minorDigits > 4) {
    throw new Error("Minor digits must be from 0 to 4.");
  }
  await updateCorridor({
    countryCode,
    actor: input.actor,
    currency,
    notes: input.notes,
    payoutMethods: input.payoutMethods,
  });
  await prisma.collaborationJurisdiction.upsert({
    where: { code: countryCode },
    update: { currency, minorDigits },
    create: { code: countryCode, label: country?.name ?? countryCode, currency, minorDigits, providerCode: "primary" },
  });
  const { saveCountryGateway } = await import("@/lib/country-gateways");
  await saveCountryGateway({ countryCode, gatewayCode: input.gatewayCode, actor: input.actor });
  return { countryCode };
}
