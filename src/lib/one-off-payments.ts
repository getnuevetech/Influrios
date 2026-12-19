/**
 * One-off payments (paid mentorship, extra campaign pages, featured placements) land in the gateway's main
 * account. The fee then moves to its Operations account and any tax on it moves to the Tax account.
 * Tax uses the buyer's country rate for that product, or the country's Others rate when the product has
 * none. A country with neither adds no tax. Earlier payments that never moved are listed as owing.
 */
import { prisma } from "@/lib/db";
import type { PriceQuote } from "@/lib/pricing/quote";

export type OneOffKind = "mentorship" | "campaign_credit" | "featured_placement";

const TAX_FAMILY: Record<OneOffKind, "mentorship" | "campaign_page" | "featured_placement"> = {
  mentorship: "mentorship",
  campaign_credit: "campaign_page",
  featured_placement: "featured_placement",
};

export type OneOffTax = { ok: true; taxCents: number; reason: string; countryCode: string } | { ok: false; error: string };

/** Interpret one country calculation for a one-off charge. No rule, or a by-location rule with no address, adds no tax. */
export function oneOffTaxFrom(
  calc: { ok: boolean; status: string; taxCents: number | null; reason: string },
  countryCode: string,
): OneOffTax {
  if (calc.ok) return { ok: true, taxCents: calc.taxCents ?? 0, reason: calc.reason, countryCode };
  if (calc.status === "missing_rule" || calc.status === "missing_location") return { ok: true, taxCents: 0, reason: "No tax rate for this country.", countryCode };
  return { ok: false, error: `${calc.reason} Nothing was charged.` };
}

/** Tax on one one-off charge for the buyer's country. A broken or conflicting rule stops the sale. */
export async function oneOffTax(input: { kind: OneOffKind; countryCode: string | null | undefined; baseCents: number; currency: string }): Promise<OneOffTax> {
  const countryCode = (input.countryCode ?? "").trim().toUpperCase();
  if (input.baseCents <= 0 || !/^[A-Z]{2}$/.test(countryCode)) return { ok: true, taxCents: 0, reason: "No tax rate for this country.", countryCode };
  const { loadCountryRules } = await import("@/lib/tax-settings");
  const { calculateCountryTax } = await import("@/lib/country-tax");
  const rules = await loadCountryRules().catch(() => []);
  const calc = calculateCountryTax({
    rules,
    chargeId: "",
    family: TAX_FAMILY[input.kind],
    countryCode,
    baseCents: input.baseCents,
    currency: input.currency,
    at: new Date().toISOString(),
  });
  return oneOffTaxFrom(calc, countryCode);
}

export type OneOffPrice =
  | {
      ok: true;
      countryCode: string;
      /** The base price after any discount: what moves to Operations with the extras. */
      baseCents: number;
      extraCents: number;
      taxCents: number;
      /** The passed-on gateway fee. It stays in the main account, where the gateway takes its own fee. */
      feeCents: number;
      totalCents: number;
      lines: { label: string; amountCents: number }[];
      quote: PriceQuote;
    }
  | { ok: false; error: string };

const PRODUCT_KEY: Record<OneOffKind, string> = {
  mentorship: "mentorship",
  campaign_credit: "campaign_page",
  featured_placement: "featured",
};

/**
 * The full price of one one-off charge for the buyer's country, from the Pricing table: base, named extras
 * (taxed like the base), tax and the passed-on fee of the country's gateway.
 */
export async function oneOffPrice(input: { kind: OneOffKind; countryCode: string | null | undefined; productPriceCents: number; packageId?: string }): Promise<OneOffPrice> {
  const countryCode = (input.countryCode ?? "").trim().toUpperCase();
  const productKey = input.kind === "featured_placement" ? `featured:${input.packageId ?? ""}` : PRODUCT_KEY[input.kind];
  const { priceQuote } = await import("@/lib/pricing/store");
  const quote = await priceQuote({ countryCode, productKey, period: "once", productPriceCents: input.productPriceCents, baseAccount: "OPERATIONS" });
  if (!quote.ok) return { ok: false, error: quote.reason.endsWith("Nothing was charged.") ? quote.reason : `${quote.reason} Nothing was charged.` };
  return {
    ok: true,
    countryCode: /^[A-Z]{2}$/.test(countryCode) ? countryCode : "",
    baseCents: quote.baseCents - quote.discountCents,
    extraCents: quote.extra1Cents + quote.extra2Cents,
    taxCents: quote.taxCents,
    feeCents: quote.feeCents,
    totalCents: quote.totalCents,
    lines: quote.lines.map((line) => ({ label: line.label, amountCents: line.amountCents })),
    quote,
  };
}

/** "Price $9.00 · Tax $1.08": the lines the buyer sees, for a checkout item name. */
export function priceLinesText(lines: { label: string; amountCents: number }[]) {
  return lines.filter((line) => line.amountCents !== 0).map((line) => `${line.label} $${(line.amountCents / 100).toFixed(2)}`).join(" · ");
}

export function oneOffRef(kind: OneOffKind, id: string) {
  return `${kind}:${id}`;
}

const ONE_OFF_LABELS: Record<OneOffKind, string> = {
  mentorship: "Mentorship fee",
  campaign_credit: "Campaign page fee",
  featured_placement: "Featured placement fee",
};

/** Move one paid fee (base plus any named extras) to Operations and its tax to Tax. The passed-on gateway fee stays in the main account. Safe to repeat: each key makes its move run once. */
export async function moveOneOffFee(input: {
  gateway: string;
  kind: OneOffKind;
  id: string;
  amountCents: number;
  taxCents?: number;
  currency: string;
  chargeId?: string;
}) {
  const gateway = input.gateway.trim().toLowerCase();
  if (input.amountCents <= 0 || !gateway) return { ok: false as const, error: "Nothing to move." };
  const { platformAccountId } = await import("@/lib/platform-accounts");
  const { moveOwnFunds } = await import("@/lib/providers");
  const ref = oneOffRef(input.kind, input.id);
  const destination = await platformAccountId(gateway, "OPERATIONS");
  if (!destination) return { ok: false as const, error: "The Operations account is not set; the fee stays in the main account." };
  const fee = await moveOwnFunds(gateway, {
    kind: "fee_transfer",
    toRole: "OPERATIONS",
    destination,
    amountCents: input.amountCents,
    currency: input.currency,
    ref,
    key: `oneoff_${input.kind}_${input.id}`.slice(0, 120),
    reference: `${ONE_OFF_LABELS[input.kind]} ${input.id}`.slice(0, 140),
    chargeId: input.chargeId,
  });
  const taxCents = input.taxCents ?? 0;
  if (taxCents <= 0) return fee;
  const taxAccount = await platformAccountId(gateway, "TAX");
  if (!taxAccount) return { ok: false as const, error: "The Tax account is not set; the tax stays in the main account." };
  const tax = await moveOwnFunds(gateway, {
    kind: "tax_transfer",
    toRole: "TAX",
    destination: taxAccount,
    amountCents: taxCents,
    currency: input.currency,
    ref,
    key: `oneofftax_${input.kind}_${input.id}`.slice(0, 120),
    reference: `Tax ${ONE_OFF_LABELS[input.kind]} ${input.id}`.slice(0, 140),
    chargeId: input.chargeId,
  });
  if (!fee.ok) return fee;
  return tax;
}

export type OwingFee = { kind: OneOffKind; id: string; gateway: string; amountCents: number; taxCents: number; currency: string; paidAt: Date };

/** Paid one-off fees whose move to Operations never went out. */
export async function oneOffFeesOwing(take = 200): Promise<OwingFee[]> {
  const [mentorship, credits, featured] = await Promise.all([
    prisma.mentorshipRequest.findMany({
      where: { paymentStatus: "paid", amountCents: { gt: 0 } },
      select: { id: true, paymentProvider: true, amountCents: true, extraCents: true, taxCents: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take,
    }),
    prisma.campaignPageCredit.findMany({
      where: { checkoutSessionId: { not: null }, amountCents: { gt: 0 }, status: { notIn: ["refunded", "pending"] } },
      select: { id: true, gateway: true, amountCents: true, extraCents: true, taxCents: true, currency: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take,
    }),
    prisma.featuredPlacement.findMany({
      where: { source: "purchase", status: "scheduled", amountCents: { gt: 0 }, gateway: { notIn: ["", "none"] } },
      select: { id: true, gateway: true, amountCents: true, extraCents: true, taxCents: true, currency: true, paidAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take,
    }),
  ]);
  const all: OwingFee[] = [
    ...mentorship.map((row) => ({
      kind: "mentorship" as const,
      id: row.id,
      gateway: (row.paymentProvider ?? "stripe").toLowerCase(),
      amountCents: row.amountCents + row.extraCents,
      taxCents: row.taxCents,
      currency: "USD",
      paidAt: row.updatedAt,
    })),
    ...credits.map((row) => ({
      kind: "campaign_credit" as const,
      id: row.id,
      gateway: row.gateway.toLowerCase(),
      amountCents: row.amountCents + row.extraCents,
      taxCents: row.taxCents,
      currency: row.currency.toUpperCase(),
      paidAt: row.createdAt,
    })),
    ...featured.map((row) => ({
      kind: "featured_placement" as const,
      id: row.id,
      gateway: row.gateway.toLowerCase(),
      amountCents: row.amountCents + row.extraCents,
      taxCents: row.taxCents,
      currency: row.currency.toUpperCase(),
      paidAt: row.paidAt ?? row.createdAt,
    })),
  ];
  if (all.length === 0) return [];
  const moved = await prisma.moneyMovement.findMany({
    where: {
      kind: { in: ["fee_transfer", "tax_transfer"] },
      status: { in: ["sent", "settled"] },
      subscriptionRef: { in: all.map((row) => oneOffRef(row.kind, row.id)) },
    },
    select: { subscriptionRef: true, kind: true },
  });
  const done = new Set(moved.map((row) => `${row.kind}|${row.subscriptionRef}`));
  return all.filter((row) => {
    const ref = oneOffRef(row.kind, row.id);
    if (!done.has(`fee_transfer|${ref}`)) return true;
    return row.taxCents > 0 && !done.has(`tax_transfer|${ref}`);
  });
}
