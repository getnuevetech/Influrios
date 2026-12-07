import { loadTaxCollected } from "@/lib/tax-collected";

function money(cents: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

const TYPE_LABEL: Record<string, string> = {
  subscription_tax: "Subscription tax",
  business_fee_tax: "Tax on business fees",
  influencer_fee_tax: "Tax on influencer fees",
  withholding: "Withholding",
  deal_tax: "Deal tax",
};

/** Tax moved to the Tax account in the last 12 months, for manual filing, with a CSV per month. */
export async function TaxCollectedPanel() {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  const { lines, attention } = await loadTaxCollected({ from, to: new Date(now.getTime() + 60_000) }).catch(() => ({ lines: [], attention: [] }));
  const months = [...new Set(lines.map((line) => line.month))];
  const { dealTaxOwing } = await import("@/lib/tax-transfers");
  const waiting = await dealTaxOwing().catch(() => []);
  const waitingTotals = Object.values(
    waiting.reduce<Record<string, { gateway: string; currency: string; cents: number; deals: number }>>((sum, row) => {
      const key = `${row.gateway}|${row.currency}`;
      const line = sum[key] ?? { gateway: row.gateway, currency: row.currency, cents: 0, deals: 0 };
      line.cents += row.owedCents;
      line.deals += 1;
      return { ...sum, [key]: line };
    }, {}),
  );
  return (
    <section className="mx-auto max-w-5xl rounded-2xl border border-border bg-white p-5 text-sm">
      <h3 className="font-display text-lg font-bold text-indigo">Tax collected</h3>
      <p className="mt-1 text-muted">
        Tax moved to the Tax account on every transaction, less tax returned when a payment was refunded. Tax is filed and paid by hand from the
        Tax account for now; download a month&apos;s transfers for the filing.
      </p>
      {waitingTotals.length > 0 ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
          <p className="font-semibold">Tax collected but not yet in the Tax account:</p>
          <ul className="mt-1 list-disc pl-5">
            {waitingTotals.map((line) => (
              <li key={`${line.gateway}-${line.currency}`}>
                <span className="capitalize">{line.gateway}</span>: {money(line.cents, line.currency)} from {line.deals} deal{line.deals === 1 ? "" : "s"}
              </li>
            ))}
          </ul>
          <p className="mt-1">It moves hourly once that gateway&apos;s Tax account can receive transfers (Account roles).</p>
        </div>
      ) : null}
      {attention.length > 0 ? (
        <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-semibold text-rose-800">
          {attention.length} tax transfer{attention.length === 1 ? " has" : "s have"} not reached the Tax account yet (failed or waiting). They are retried
          hourly; failed ones are listed in the CSV with the reason.
        </p>
      ) : null}
      {lines.length === 0 ? (
        <p className="mt-3 text-muted">No tax has been moved in the last 12 months.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs uppercase text-muted">
              <tr>
                <th className="py-2 pr-3">Month</th>
                <th className="py-2 pr-3">Gateway</th>
                <th className="py-2 pr-3">Tax</th>
                <th className="py-2 pr-3">Jurisdiction</th>
                <th className="py-2 pr-3">Collected</th>
                <th className="py-2 pr-3">Returned</th>
                <th className="py-2">Net to file</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={`${line.month}-${line.gateway}-${line.currency}-${line.taxType}-${line.jurisdiction}`} className="border-t border-border">
                  <td className="py-2 pr-3">{line.month}</td>
                  <td className="py-2 pr-3 capitalize">{line.gateway}</td>
                  <td className="py-2 pr-3">{TYPE_LABEL[line.taxType] ?? line.taxType}</td>
                  <td className="py-2 pr-3">{line.jurisdiction || "—"}</td>
                  <td className="py-2 pr-3">{money(line.collectedCents, line.currency)}</td>
                  <td className="py-2 pr-3">{line.reversedCents ? money(line.reversedCents, line.currency) : "—"}</td>
                  <td className="py-2 font-semibold">{money(line.netCents, line.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {months.length ? (
        <p className="mt-3 flex flex-wrap gap-2">
          {months.map((month) => (
            <a key={month} href={`/admin/payment-settings/tax-export?month=${month}`} className="rounded-xl border border-indigo px-3 py-1.5 text-sm font-semibold text-indigo">
              Download {month} (CSV)
            </a>
          ))}
        </p>
      ) : null}
    </section>
  );
}
