import { actionExplainReconciliationItem, actionRunAirwallexReconciliation } from "@/app/admin/payment-settings/actions";
import { loadGatewayReconciliation } from "@/lib/gateway-reconciliation";

const STATE_STYLE = {
  pass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  fail: "border-rose-200 bg-rose-50 text-rose-800",
  info: "border-border bg-cloud text-muted",
} as const;

const STATE_LABEL = { pass: "Ready", fail: "To do", info: "Note" } as const;

const ITEM_LABEL: Record<string, string> = {
  unmatched_entry: "Balance change with no Influrios record",
  missing_movement: "Recorded transfer not on Airwallex",
  failed_movement: "Transfer failed",
};

const WALLET_LABEL: Record<string, string> = { MAIN: "Collaboration (main)", COLLABORATION: "Collaboration", SUBSCRIPTION: "Subscription", COLLECTION: "Subscription", OPERATIONS: "Operations", TAX: "Tax" };

function money(cents: number, currency: string) {
  try {
    const digits = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 10 ** digits);
  } catch {
    return `${cents} ${currency}`;
  }
}

/** Airwallex go-live checks and the daily balance check, with items to explain. */
export async function AirwallexGoLivePanel() {
  const { loadAirwallexConfig } = await import("@/lib/providers/airwallex-config");
  if (!(await loadAirwallexConfig().catch(() => null))) return null;
  const { airwallexGoLiveChecks } = await import("@/lib/providers/airwallex-go-live");
  const [checks, days] = await Promise.all([
    airwallexGoLiveChecks().catch(() => []),
    loadGatewayReconciliation("airwallex").catch(() => []),
  ]);
  const blocking = checks.filter((check) => check.state === "fail").length;
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const inputClass = "mt-1 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm";
  return (
    <section className="mx-auto max-w-5xl space-y-4" id="airwallex-check">
      <div className="rounded-2xl border border-border bg-white p-5 text-sm">
        <h3 className="font-display text-lg font-bold text-indigo">Airwallex go-live</h3>
        <p className="mt-1 text-muted">
          {blocking === 0 ? "Everything needed for real payments on Airwallex is in place." : `${blocking} thing${blocking === 1 ? "" : "s"} to do before real payments run through Airwallex.`}
        </p>
        <ul className="mt-3 space-y-2">
          {checks.map((check) => (
            <li key={check.key} className={`rounded-xl border px-3 py-2 ${STATE_STYLE[check.state]}`}>
              <span className="font-semibold">{STATE_LABEL[check.state]} · {check.label}.</span> {check.detail}
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-2xl border border-border bg-white p-5 text-sm">
        <h3 className="font-display text-lg font-bold text-indigo">Daily balance check</h3>
        <p className="mt-1 text-muted">
          Every day, each Airwallex wallet&apos;s balance changes are matched to what Influrios recorded: payments taken, transfers, payouts and refunds sent,
          and Airwallex fees. Anything else is listed here to explain. It checks the day before yesterday, so transfers have time to post.
        </p>
        <form action={actionRunAirwallexReconciliation} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold text-indigo">
            Day (UTC)
            <input type="date" name="day" defaultValue={yesterday} max={yesterday} className={inputClass} />
          </label>
          <button type="submit" className="rounded-xl bg-indigo px-4 py-2 text-sm font-semibold text-white">Check this day</button>
        </form>
        {days.length === 0 ? (
          <p className="mt-3 text-muted">No day has been checked yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs uppercase text-muted">
                <tr>
                  <th className="py-2 pr-3">Day</th>
                  <th className="py-2 pr-3">Wallet</th>
                  <th className="py-2 pr-3">Changes</th>
                  <th className="py-2 pr-3">Matched</th>
                  <th className="py-2 pr-3">Airwallex fees</th>
                  <th className="py-2">Result</th>
                </tr>
              </thead>
              <tbody>
                {days.map((row) => {
                  const fees = Object.entries((row.feesJson as Record<string, number> | null) ?? {});
                  const open = row.items.filter((item) => !item.explainedAt).length;
                  return (
                    <tr key={row.id} className="border-t border-border">
                      <td className="py-2 pr-3">{row.day.toISOString().slice(0, 10)}</td>
                      <td className="py-2 pr-3">{WALLET_LABEL[row.wallet] ?? row.wallet}</td>
                      <td className="py-2 pr-3">{row.entries}</td>
                      <td className="py-2 pr-3">{row.matched}</td>
                      <td className="py-2 pr-3">{fees.length ? fees.map(([currency, cents]) => money(cents, currency)).join(", ") : "None"}</td>
                      <td className="py-2">
                        {row.status === "error" ? `Could not read: ${row.error}` : open ? `${open} to explain` : "All explained"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ul className="mt-4 space-y-3">
          {days.flatMap((row) =>
            row.items.map((item) => (
              <li key={item.id} className="rounded-xl border border-border p-3">
                <p className="font-semibold text-indigo">
                  {ITEM_LABEL[item.kind] ?? item.kind} · {WALLET_LABEL[row.wallet] ?? row.wallet} · {row.day.toISOString().slice(0, 10)}
                </p>
                <p className="mt-1 text-muted">
                  {item.currency ? `${money(item.amountCents, item.currency)} · ` : ""}
                  {item.description || "No description from Airwallex."} · Reference {item.reference}
                </p>
                {item.explainedAt ? (
                  <p className="mt-1 text-emerald-800">Explained by {item.explainedBy}: {item.note}</p>
                ) : (
                  <form action={actionExplainReconciliationItem} className="mt-2 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="itemId" value={item.id} />
                    <label className="min-w-[240px] flex-1 text-sm font-semibold text-indigo">
                      What this is
                      <input name="note" required minLength={8} placeholder="e.g. Tax paid to the revenue authority" className={inputClass} />
                    </label>
                    <button type="submit" className="rounded-xl border border-indigo px-4 py-2 text-sm font-semibold text-indigo">Save explanation</button>
                  </form>
                )}
              </li>
            )),
          )}
        </ul>
      </div>
    </section>
  );
}
