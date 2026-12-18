import { actionSetLaunchStatus } from "@/app/admin/payment-settings/actions";
import { requireAnyAdminModule } from "@/app/admin/guard";
import { CountrySelect } from "@/components/country-select";
import { hasPermission } from "@/lib/admin-auth";
import { loadGatewayFacts } from "@/lib/payment-flow-facts";
import { gatewayCandidates, pickGateway } from "@/lib/payment-gateway-resolver";
import { LAUNCH_STATUS_LABELS, LAUNCH_STATUSES, listLaunchCountries } from "@/lib/launch-countries";

const selectClass = "rounded-lg border border-border bg-white px-2 py-1.5 text-sm text-indigo";

/** Which countries Influrios is open in. Money moves only in Live countries. */
export async function LaunchCountriesPanel() {
  const session = await requireAnyAdminModule(["gateways", "collab_finance", "marketplace"]);
  const canEdit = hasPermission(session, "collab_finance.manage");
  const [rows, facts] = await Promise.all([listLaunchCountries(), loadGatewayFacts().catch(() => new Map())]);
  const withGateway = await Promise.all(
    rows.map(async (row) => {
      const choice = pickGateway({ candidates: await gatewayCandidates(row.code), facts, flow: "DEAL", countryName: row.name });
      return { ...row, gateway: choice.ok ? `${choice.name}${choice.source === "default" ? " (default)" : ""}` : null };
    }),
  );
  return (
    <section id="launch-countries" className="rounded-2xl border border-[#E4EBFF] bg-white p-4">
      <h3 className="font-display text-lg font-bold text-indigo">Launch countries</h3>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        <b>Live</b>: everything is open. <b>Coming soon</b>: people can sign up and build their profile, but no payment,
        plan purchase or payout opens until the country is Live. <b>Not available</b>: visitors see the waitlist message.
        Every country not listed here is Not available, and the default gateway never takes its payments.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-2 pr-3">Country</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2 pr-3">Deal gateway today</th>
            </tr>
          </thead>
          <tbody>
            {withGateway.map((row) => (
              <tr key={row.code} className="border-t border-[#EEF2FA]">
                <td className="py-2 pr-3 font-semibold text-indigo">{row.name}</td>
                <td className="py-2 pr-3">
                  {canEdit ? (
                    <form action={actionSetLaunchStatus} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="countryCode" value={row.code} />
                      <select name="status" defaultValue={row.status} className={selectClass} aria-label={`Status for ${row.name}`}>
                        {LAUNCH_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {LAUNCH_STATUS_LABELS[status]}
                          </option>
                        ))}
                      </select>
                      <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                        Save
                      </button>
                    </form>
                  ) : (
                    LAUNCH_STATUS_LABELS[row.status]
                  )}
                </td>
                <td className={`py-2 pr-3 ${row.gateway ? "text-emerald-700" : row.status === "live" ? "font-semibold text-amber-800" : "text-muted"}`}>
                  {row.gateway ?? (row.status === "live" ? "None ready: payments here are refused" : "Not set up")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit ? (
        <form action={actionSetLaunchStatus} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="block text-xs font-semibold text-muted">
            Add a country
            <CountrySelect name="countryCode" valueKind="code" required className={`mt-1 block ${selectClass}`} />
          </label>
          <label className="block text-xs font-semibold text-muted">
            Status
            <select name="status" defaultValue="soon" className={`mt-1 block ${selectClass}`} aria-label="Status">
              {LAUNCH_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {LAUNCH_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn-secondary !px-4 !py-2 text-xs">
            Add
          </button>
        </form>
      ) : null}
    </section>
  );
}
