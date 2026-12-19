import { FEE_TYPE_LABELS, type FeeType } from "@/lib/collaboration-fees";
import type { FeeTypeAmount } from "@/lib/ledger";
import { ledgerMonthlyReport, ledgerTotals } from "@/lib/marketplace-ledger";
import { formatStoredMoney } from "@/lib/money";
import { productSwitch } from "@/lib/product-switches";

function formatFeesByType(feesByType: FeeTypeAmount[], currency: string, totalCents: number) {
  if (feesByType.length === 0) return formatStoredMoney(totalCents, currency);
  if (feesByType.length === 1) {
    const only = feesByType[0];
    const label = FEE_TYPE_LABELS[only.feeType as FeeType] ?? only.feeType;
    return `${label} ${formatStoredMoney(only.amountCents, currency)}`;
  }
  const parts = feesByType.map((row) => {
    const label = FEE_TYPE_LABELS[row.feeType as FeeType] ?? row.feeType;
    return `${label} ${formatStoredMoney(row.amountCents, currency)}`;
  });
  return `${formatStoredMoney(totalCents, currency)} (${parts.join("; ")})`;
}

/** Totals held, released and refunded per currency, plus the monthly report. Shown on Contract ledger. */
export async function LedgerTotalsPanel() {
  const [totals, reportsOn] = await Promise.all([ledgerTotals(), productSwitch("financial_reports")]);
  const monthly = reportsOn ? await ledgerMonthlyReport() : [];
  return (
    <div className="mt-8 space-y-6">
      <section className="card-surface p-5">
        <h2 className="font-display text-lg font-bold text-indigo">Ledger totals</h2>
        <p className="mt-1 text-xs text-muted">
          These figures are what the provider is holding, released, or refunded. Fees are quoted separately by fee type.
          Influencer split lines are not cash.
        </p>
        {totals.length === 0 ? <p className="mt-3 text-sm text-muted">No prefunds yet.</p> : null}
        <ul className="mt-3 space-y-2 text-sm text-indigo">
          {totals.map((row) => (
            <li key={row.currency}>
              {row.currency ? `${row.currency} · ` : ""}held {formatStoredMoney(row.heldCents, row.currency)} · released {formatStoredMoney(row.releasedCents, row.currency)} · refunded{" "}
              {formatStoredMoney(row.refundedCents, row.currency)} · fees{" "}
              {formatFeesByType(row.feesByType, row.currency, row.feeCents)}
              {row.unbalanced > 0 ? ` · ${row.unbalanced} unbalanced` : ""}
            </li>
          ))}
        </ul>
      </section>

      {reportsOn ? (
        <section className="card-surface p-5">
          <h2 className="font-display text-lg font-bold text-indigo">Monthly ledger report</h2>
          <p className="mt-1 text-xs text-muted">
            Amounts recorded in each month. Fees show as separate columns by fee type. Influencer split lines are left out.
          </p>
          {monthly.length === 0 ? <p className="mt-3 text-sm text-muted">No ledger rows yet.</p> : null}
          <ul className="mt-3 space-y-2 text-sm text-indigo">
            {monthly.map((row) => (
              <li key={`${row.currency}-${row.month}`}>
                {row.month} · {row.currency ? `${row.currency} · ` : ""}holds {formatStoredMoney(row.heldCents, row.currency)} · releases{" "}
                {formatStoredMoney(row.releasedCents, row.currency)} · refunds {formatStoredMoney(row.refundedCents, row.currency)} · fees{" "}
                {formatFeesByType(row.feesByType, row.currency, row.feeCents)}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="card-surface p-5">
          <h2 className="font-display text-lg font-bold text-indigo">Monthly ledger report</h2>
          <p className="mt-1 text-sm text-muted">The monthly report is turned off.</p>
        </section>
      )}
    </div>
  );
}
