import { actionResetNonUsCountries } from "@/app/admin/payment-settings/actions";
import { AdminCollapse } from "@/components/admin-collapse";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { previewNonUsReset, RESET_CONFIRM_WORD, type ResetPreview } from "@/lib/country-route-reset";

const countryName = (code: string) => corridorCountryByCode(code)?.name ?? code;

/** Start over for every country except the US. Shows exactly what will be cleared; nothing runs until pressed. */
export async function ResetCountriesPanel() {
  let preview: ResetPreview = { rows: [], openDeals: 0, keptByGroup: [] };
  try {
    preview = await previewNonUsReset();
  } catch (error) {
    console.error("reset preview", error);
  }
  const { rows } = preview;
  return (
    <div id="reset-countries">
      <AdminCollapse
        title="Start over for every country except the US"
        subtitle={rows.length ? `${rows.length} countr${rows.length === 1 ? "y has" : "ies have"} provider settings to clear` : "Nothing to clear"}
      >
        <p className="text-sm text-muted">
          Clears each country&apos;s own gateway (collection and payout) so you can set countries again by group or one
          by one. The US is never touched. Countries that take their gateway from a group keep it. Fee rules, legal
          review, currency, payout methods and on/off stay. Deals already funded keep the gateway they were funded on.
          A copy of everything cleared is saved in the audit log first.
        </p>
        {rows.length === 0 ? (
          <p className="mt-3 text-sm font-semibold text-emerald-700">No country other than the US has its own provider settings.</p>
        ) : (
          <>
            <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-[#E4EBFF]">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-white text-xs uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-3 py-2">Country</th>
                    <th className="px-3 py-2">Gateway cleared</th>
                    <th className="px-3 py-2">Holding</th>
                    <th className="px-3 py-2">Open deals</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.countryCode} className="border-t border-[#E4EBFF]">
                      <td className="px-3 py-2 font-semibold text-indigo">{countryName(row.countryCode)}</td>
                      <td className="px-3 py-2">
                        {[...new Set([row.gateway, row.payoutGateway].filter(Boolean))].join(", ") || "—"}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted">
                        {row.holdingReset ? `${row.holding} → primary` : row.holding && row.holding !== "primary" ? `${row.holding} kept (open deals)` : "—"}
                      </td>
                      <td className="px-3 py-2">{row.openDeals || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.openDeals > 0 ? (
              <p className="mt-3 text-sm text-amber-900">
                {preview.openDeals} open deal{preview.openDeals === 1 ? "" : "s"} in these countries keep their funded gateway.
                New deals there will use the group&apos;s gateway or the default gateway.
              </p>
            ) : null}
            {preview.keptByGroup.length ? (
              <p className="mt-2 text-xs text-muted">Kept, from a group: {preview.keptByGroup.map(countryName).join(", ")}.</p>
            ) : null}
            <form action={actionResetNonUsCountries} className="mt-4 grid gap-2 text-sm sm:max-w-md">
              <input
                name="reason"
                required
                minLength={8}
                placeholder="Reason for this reset"
                className="rounded-lg border px-3 py-2"
                aria-label="Reason for this reset"
              />
              <input
                name="confirm"
                required
                placeholder={`Type ${RESET_CONFIRM_WORD} to confirm`}
                className="rounded-lg border px-3 py-2"
                aria-label="Confirm word"
                autoComplete="off"
              />
              <button type="submit" className="w-fit rounded-full bg-rose-700 px-4 py-2 text-xs font-bold text-white">
                Clear provider settings on {rows.length} countr{rows.length === 1 ? "y" : "ies"}
              </button>
            </form>
          </>
        )}
      </AdminCollapse>
    </div>
  );
}
