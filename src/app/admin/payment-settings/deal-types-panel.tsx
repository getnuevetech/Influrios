import Link from "next/link";
import { actionSaveDealTypes } from "@/app/admin/payment-settings/actions";
import { dealTypesByCountry } from "@/lib/deal-types-by-country";
import { liveCountryCodes } from "@/lib/launch-countries";
import { SERVICE_LEVELS, SERVICE_LEVEL_LABELS } from "@/lib/collaboration-fees";

/** Pricing & policies: which deal types each Live country offers, next to the fee rules that price them. */
export async function DealTypesPanel({ canManage, saved, error }: { canManage: boolean; saved?: string; error?: string }) {
  const rows = await dealTypesByCountry(await liveCountryCodes().catch(() => new Set<string>())).catch(() => []);
  return (
    <section id="deal-types" className="mx-auto max-w-5xl rounded-2xl border border-[#E4EBFF] bg-white p-4">
      <h3 className="font-display text-lg font-bold text-indigo">Deal types by country</h3>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Standard deal types are open in every Live country. Managed introduction and managed campaign are switched on per
        country here and also need a fee rule above that covers them. A country is Live only once its legal review is
        Approved on{" "}
        <Link href="/admin/legal?tab=countries" className="font-semibold text-violet hover:underline">
          Legal → Countries
        </Link>
        ; its gateway is on Country routes.
      </p>
      {saved ? <p className="mt-2 text-sm font-semibold text-emerald-700">Deal types saved{saved === "none" ? " (no change)" : ` for ${saved}`}.</p> : null}
      {error ? <p className="mt-2 text-sm text-rose-700">{error}</p> : null}
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No Live countries yet.</p>
      ) : (
        <form action={actionSaveDealTypes} className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-[#E4EBFF] text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Country</th>
                {SERVICE_LEVELS.map((level) => (
                  <th key={level} className="px-3 py-2">
                    {SERVICE_LEVEL_LABELS[level]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.code} className="border-b border-[#E4EBFF] align-top last:border-0">
                  <td className="px-3 py-2 font-semibold text-indigo">
                    {row.label}
                    <input type="hidden" name="country" value={row.code} />
                  </td>
                  {row.cells.map((cell) => (
                    <td key={cell.level} className="px-3 py-2 text-xs">
                      {cell.switchable ? (
                        <label className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            name={`${cell.level}:${row.code}`}
                            defaultChecked={cell.note !== "Off"}
                            disabled={!canManage}
                            className="mt-0.5 accent-violet"
                            aria-label={`${cell.label} in ${row.label}`}
                          />
                          <span className={cell.on ? "font-semibold text-emerald-700" : cell.note === "Off" ? "text-muted" : "text-amber-800"}>{cell.note}</span>
                        </label>
                      ) : (
                        <span className={cell.feeRule ? "font-semibold text-emerald-700" : "text-indigo"}>{cell.note}</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {canManage ? (
            <button type="submit" className="btn-primary mt-3 !py-2 text-sm">
              Save deal types
            </button>
          ) : null}
        </form>
      )}
    </section>
  );
}
