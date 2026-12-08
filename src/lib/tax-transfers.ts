/**
 * Tax on every transaction moves to the Tax account as its own movement. This file works out what moves
 * and with which details; the gateway only executes the transfer.
 *
 * Contract deals: all tax in the signed quote (business tax added to the price, influencer fee tax and
 * withholding taken from the influencer side) moves once the business payment is confirmed, because the
 * whole amount is then in the Collaboration account. One movement per liable party.
 */
import { prisma } from "@/lib/db";

export type TaxParty = "business" | "influencer";

export type TaxLineDetail = {
  type: string;
  liableParty: string;
  basisCents: number;
  amountCents: number;
  rateBps: number | null;
  ruleVersion: string;
  disposition: string;
};

export type DealTaxTransfer = {
  party: TaxParty;
  amountCents: number;
  currency: string;
  details: {
    taxType: string;
    liableParty: TaxParty;
    jurisdiction: string;
    taxableBaseCents: number;
    taxCents: number;
    rateBps: number | null;
    lines: TaxLineDetail[];
    source: "signed_quote";
    agreementVersion: number;
  };
};

function rateBps(amount: number, basis: number) {
  return basis > 0 ? Math.round((amount * 10_000) / basis) : null;
}

function lineParty(line: { type?: unknown; liableParty?: unknown }): TaxParty | null {
  const type = String(line.type ?? "");
  if (type === "business_fee_tax") return "business";
  if (type === "influencer_fee_tax" || type === "withholding") return "influencer";
  if (type === "other") return line.liableParty === "business" ? "business" : line.liableParty === "influencer" ? "influencer" : null;
  return null;
}

/**
 * The tax transfers a signed deal owes the Tax account, one per liable party. Uses the signed tax lines;
 * falls back to the signed totals for older quotes that kept only totals.
 */
export function dealTaxTransfers(input: { financialPlan: unknown; currency: string; jurisdictionCode: string }): DealTaxTransfer[] {
  const plan = input.financialPlan as { signedQuote?: Record<string, unknown> } | null | undefined;
  const quote = plan?.signedQuote;
  if (!quote || typeof quote !== "object") return [];
  const currency = (String(quote.currency ?? "") || input.currency).toUpperCase();
  const agreementVersion = Number.isInteger(quote.agreementVersion) ? Number(quote.agreementVersion) : 1;
  const rawLines = Array.isArray(quote.taxLines) ? (quote.taxLines as Record<string, unknown>[]) : [];
  const byParty = new Map<TaxParty, TaxLineDetail[]>();
  for (const raw of rawLines) {
    const party = lineParty(raw);
    const amount = Number(raw.amountCents);
    const basis = Number(raw.basisCents);
    if (!party || !Number.isInteger(amount) || amount <= 0) continue;
    const list = byParty.get(party) ?? [];
    list.push({
      type: String(raw.type ?? ""),
      liableParty: String(raw.liableParty ?? party),
      basisCents: Number.isInteger(basis) && basis > 0 ? basis : 0,
      amountCents: amount,
      rateBps: Number.isInteger(basis) ? rateBps(amount, basis) : null,
      ruleVersion: String(raw.ruleVersion ?? ""),
      disposition: String(raw.disposition ?? ""),
    });
    byParty.set(party, list);
  }
  if (byParty.size === 0) {
    const fallback: [TaxParty, unknown][] = [
      ["business", quote.businessTaxCents],
      ["influencer", Number(quote.influencerTaxCents ?? 0) + Number(quote.withholdingCents ?? 0)],
    ];
    for (const [party, value] of fallback) {
      const amount = Number(value);
      if (Number.isInteger(amount) && amount > 0) {
        byParty.set(party, [{ type: `${party}_tax`, liableParty: party, basisCents: 0, amountCents: amount, rateBps: null, ruleVersion: "", disposition: "" }]);
      }
    }
  }
  const transfers: DealTaxTransfer[] = [];
  for (const party of ["business", "influencer"] as const) {
    const lines = byParty.get(party);
    if (!lines?.length) continue;
    const taxCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
    const base = lines.reduce((sum, line) => sum + line.basisCents, 0);
    transfers.push({
      party,
      amountCents: taxCents,
      currency,
      details: {
        taxType: [...new Set(lines.map((line) => line.type))].join(","),
        liableParty: party,
        jurisdiction: input.jurisdictionCode,
        taxableBaseCents: base,
        taxCents,
        rateBps: lines.length === 1 ? lines[0]!.rateBps : rateBps(taxCents, base),
        lines,
        source: "signed_quote",
        agreementVersion,
      },
    });
  }
  return transfers;
}

/** Idempotency key for one deal tax transfer. */
export function dealTaxKey(fundingId: string, party: TaxParty, agreementVersion: number) {
  return `tax:${fundingId}:${party}:v${agreementVersion}`;
}

/**
 * Move a funded deal's tax to the Tax account on the deal's gateway. Safe to call repeatedly: each party's
 * transfer happens once. Returns what moved, or why nothing did.
 */
export async function moveDealTaxToTaxAccount(fundingId: string) {
  const funding = await prisma.collaborationFunding.findUnique({
    where: { id: fundingId },
    select: { id: true, providerCode: true, currency: true, jurisdictionCode: true, feeSnapshotJson: true },
  });
  if (!funding) return { ok: false as const, reason: "Funding not found." };
  const plan = (funding.feeSnapshotJson as { financialPlan?: unknown } | null)?.financialPlan;
  const transfers = dealTaxTransfers({ financialPlan: plan, currency: funding.currency, jurisdictionCode: funding.jurisdictionCode });
  if (transfers.length === 0) return { ok: true as const, moved: [] as string[] };
  const gateway = (funding.providerCode ?? "").trim().toLowerCase();
  const { gatewayTaxMover } = await import("@/lib/providers");
  const move = await gatewayTaxMover(gateway);
  if (!move) return { ok: false as const, reason: `Tax transfers on ${gateway || "this gateway"} are not connected yet.` };
  const moved: string[] = [];
  for (const transfer of transfers) {
    const result = await move({ fundingId: funding.id, transfer });
    if (!result.ok) return { ok: false as const, reason: result.error, moved };
    moved.push(transfer.party);
  }
  return { ok: true as const, moved };
}

/**
 * Funded deals whose signed tax has not all reached the Tax account, with what is still owed per party.
 * The hourly sweep moves these; the tax report shows them as waiting in the Collaboration account.
 */
export async function dealTaxOwing(limit = 1000) {
  const { TAX_TRANSFER_GATEWAYS } = await import("@/lib/providers");
  const candidates = await prisma.collaborationFunding.findMany({
    where: {
      OR: [{ providerCode: { startsWith: "stripe" } }, { providerCode: { in: [...TAX_TRANSFER_GATEWAYS] } }],
      status: { in: ["held", "completed"] },
    },
    select: {
      id: true,
      providerCode: true,
      currency: true,
      jurisdictionCode: true,
      feeSnapshotJson: true,
      entries: { where: { kind: "tax_transferred" }, select: { party: true } },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return candidates
    .map((row) => {
      const moved = new Set(row.entries.map((entry) => entry.party));
      const owed = dealTaxTransfers({
        financialPlan: (row.feeSnapshotJson as { financialPlan?: unknown } | null)?.financialPlan,
        currency: row.currency,
        jurisdictionCode: row.jurisdictionCode,
      }).filter((transfer) => !moved.has(transfer.party));
      const gateway = (row.providerCode ?? "").toLowerCase().startsWith("stripe") ? "stripe" : (row.providerCode ?? "").toLowerCase();
      return { fundingId: row.id, gateway, currency: row.currency, owedCents: owed.reduce((sum, transfer) => sum + transfer.amountCents, 0), parties: owed.map((transfer) => transfer.party) };
    })
    .filter((row) => row.owedCents > 0);
}
