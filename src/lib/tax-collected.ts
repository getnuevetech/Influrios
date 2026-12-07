/**
 * Tax collected into the Tax account, for filing (filed manually for now). Every tax transfer Influrios
 * made, on every gateway, less tax moved back for refunds, grouped by month, gateway, currency, tax type
 * and jurisdiction. Tax that should have moved but did not is listed separately so nothing is missed.
 */
import { prisma } from "@/lib/db";

export type TaxMovementRow = {
  id: string;
  gateway: string;
  kind: string;
  status: string;
  amountCents: number;
  currency: string;
  fundingId: string;
  subscriptionRef: string;
  failureReason: string;
  createdAt: Date;
  detailsJson: unknown;
};

export type TaxCollectedLine = {
  month: string;
  gateway: string;
  currency: string;
  taxType: string;
  jurisdiction: string;
  collectedCents: number;
  reversedCents: number;
  netCents: number;
  transfers: number;
};

const detail = (row: TaxMovementRow, key: string) => {
  const details = row.detailsJson && typeof row.detailsJson === "object" ? (row.detailsJson as Record<string, unknown>) : {};
  const value = details[key];
  return typeof value === "string" ? value : "";
};

/** Group moved tax (sent or settled) by month, gateway, currency, tax type and jurisdiction. */
export function groupTaxCollected(rows: TaxMovementRow[]): TaxCollectedLine[] {
  const lines = new Map<string, TaxCollectedLine>();
  const reversalTypes = new Map<string, { taxType: string; jurisdiction: string }>();
  for (const row of rows) {
    if (row.kind === "tax_transfer") reversalTypes.set(row.fundingId || row.subscriptionRef, { taxType: detail(row, "taxType"), jurisdiction: detail(row, "jurisdiction") });
  }
  for (const row of rows) {
    if (row.status !== "sent" && row.status !== "settled") continue;
    const origin = reversalTypes.get(row.fundingId || row.subscriptionRef);
    const taxType = row.kind === "tax_reversal" ? origin?.taxType || "refund reversal" : detail(row, "taxType") || (row.subscriptionRef ? "subscription_tax" : "deal_tax");
    const jurisdiction = (row.kind === "tax_reversal" ? origin?.jurisdiction : detail(row, "jurisdiction")) || "";
    const month = row.createdAt.toISOString().slice(0, 7);
    const key = [month, row.gateway, row.currency, taxType, jurisdiction].join("|");
    const line = lines.get(key) ?? { month, gateway: row.gateway, currency: row.currency, taxType, jurisdiction, collectedCents: 0, reversedCents: 0, netCents: 0, transfers: 0 };
    if (row.kind === "tax_reversal") line.reversedCents += row.amountCents;
    else line.collectedCents += row.amountCents;
    line.netCents = line.collectedCents - line.reversedCents;
    line.transfers += 1;
    lines.set(key, line);
  }
  return [...lines.values()].sort((a, b) => b.month.localeCompare(a.month) || a.gateway.localeCompare(b.gateway) || a.currency.localeCompare(b.currency) || a.taxType.localeCompare(b.taxType));
}

export async function loadTaxCollected(input: { from: Date; to: Date }) {
  const rows = (await prisma.moneyMovement.findMany({
    where: { kind: { in: ["tax_transfer", "tax_reversal"] }, createdAt: { gte: input.from, lt: input.to } },
    orderBy: { createdAt: "asc" },
  })) as TaxMovementRow[];
  const attention = rows.filter((row) => row.status === "failed" || row.status === "pending");
  return { lines: groupTaxCollected(rows), attention, transfers: rows };
}

export function taxCollectedCsv(transfers: TaxMovementRow[]) {
  const quote = (value: string | number) => {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = ["Date", "Gateway", "Kind", "Status", "Amount", "Currency", "Tax type", "Liable party", "Jurisdiction", "Rate (bps)", "Taxable base", "Deal", "Subscription payment", "Failure"];
  const body = transfers.map((row) => {
    const details = row.detailsJson && typeof row.detailsJson === "object" ? (row.detailsJson as Record<string, unknown>) : {};
    const base = typeof details.taxableBaseCents === "number" ? (details.taxableBaseCents / 100).toFixed(2) : "";
    return [
      row.createdAt.toISOString(),
      row.gateway,
      row.kind === "tax_reversal" ? "Returned for refund" : "Collected",
      row.status,
      ((row.kind === "tax_reversal" ? -1 : 1) * row.amountCents / 100).toFixed(2),
      row.currency,
      detail(row, "taxType"),
      detail(row, "liableParty"),
      detail(row, "jurisdiction"),
      typeof details.rateBps === "number" ? String(details.rateBps) : "",
      base,
      row.fundingId,
      row.subscriptionRef,
      row.failureReason,
    ].map(quote);
  });
  return [header.map(quote), ...body].map((line) => line.join(",")).join("\n");
}
