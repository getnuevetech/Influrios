import { actionMoveOwingOneOffFees } from "@/app/admin/payment-settings/actions";
import { oneOffFeesOwing, type OwingFee } from "@/lib/one-off-payments";
import { gatewayFlowReadiness } from "@/lib/payment-flow-facts";
import { PAYMENT_FLOW_HELP, PAYMENT_FLOW_LABELS, PAYMENT_FLOWS } from "@/lib/payment-flows";

/** Which money flows each gateway can take, from its keys and the accounts saved on Account roles. */
export async function FlowReadinessPanel() {
  const [rows, owing] = await Promise.all([
    gatewayFlowReadiness().catch(() => null),
    oneOffFeesOwing().catch((): OwingFee[] => []),
  ]);
  const owingTotals = new Map<string, number>();
  for (const row of owing) owingTotals.set(row.currency, (owingTotals.get(row.currency) ?? 0) + row.amountCents);
  return (
    <section className="mx-auto max-w-5xl rounded-2xl border border-[#E4EBFF] bg-white p-4">
      <h2 className="font-display text-lg font-bold text-indigo">What each gateway can take</h2>
      <p className="mt-1 text-sm text-muted">
        Money comes in to a gateway&apos;s main account and moves to its Subscription, Operations or Tax account. A
        gateway takes a kind of payment only when every account it needs is saved on Account roles.
      </p>
      {rows === null ? (
        <p className="mt-3 text-sm text-amber-800">The gateways could not be read.</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No payment gateway is added yet.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-[#E4EBFF] text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Gateway</th>
                {PAYMENT_FLOWS.map((flow) => (
                  <th key={flow} className="px-3 py-2" title={PAYMENT_FLOW_HELP[flow]}>
                    {PAYMENT_FLOW_LABELS[flow]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.code} className="border-b border-[#E4EBFF] align-top last:border-0">
                  <td className="px-3 py-2 font-semibold text-indigo">
                    {row.name}
                    <span className="block text-xs font-normal text-muted">{row.code}</span>
                  </td>
                  {PAYMENT_FLOWS.map((flow) => (
                    <td key={flow} className="px-3 py-2 text-xs">
                      {row.flows[flow].length === 0 ? (
                        <span className="font-semibold text-emerald-700">Ready</span>
                      ) : (
                        <span className="text-amber-800">{row.flows[flow].join("; ")}</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {owing.length > 0 ? (
        <div className="mt-4 rounded-xl bg-amber-50 px-3 py-3 text-sm text-amber-900">
          <p>
            {owing.length} one-off fee{owing.length === 1 ? " is" : "s are"} (mentorship, campaign pages, featured placements) still in the main account
            and owed to Operations:{" "}
            {[...owingTotals.entries()].map(([currency, cents]) => `${(cents / 100).toFixed(2)} ${currency}`).join(", ")}.
          </p>
          <form action={actionMoveOwingOneOffFees} className="mt-2">
            <button type="submit" className="btn-secondary !px-4 !py-2 text-xs">
              Move them to Operations now
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
