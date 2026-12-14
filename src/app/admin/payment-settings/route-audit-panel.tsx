import { AdminCollapse } from "@/components/admin-collapse";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { prisma } from "@/lib/db";
import { loadRouteAudit } from "@/lib/route-audit";

/** Every country's saved route slots, open deals and readiness, read only. */
export async function RouteAuditPanel() {
  const rows = await loadRouteAudit(prisma).catch(() => null);
  const differing = rows?.filter((row) => row.slotsDiffer).length ?? 0;
  const open = rows?.reduce((sum, row) => sum + row.openDeals, 0) ?? 0;
  return (
    <AdminCollapse
      title="Route audit"
      subtitle={
        rows === null
          ? "Could not be read"
          : `${rows.length} countr${rows.length === 1 ? "y" : "ies"} · ${differing} with different gateways per slot · ${open} open deal${open === 1 ? "" : "s"}`
      }
    >
      <p className="text-sm text-muted">
        What is saved today for each country, read only. A deal keeps the route it was funded on, so the open deals here
        stay on their gateway whatever changes below.
      </p>
      {rows && rows.length > 0 ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b border-[#E4EBFF] text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Country</th>
                <th className="px-3 py-2">Currency</th>
                <th className="px-3 py-2">Collection</th>
                <th className="px-3 py-2">Holding</th>
                <th className="px-3 py-2">Payout</th>
                <th className="px-3 py-2">Open deals</th>
                <th className="px-3 py-2">Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.countryCode} className="border-b border-[#E4EBFF] last:border-0">
                  <td className="px-3 py-2 font-semibold text-indigo">
                    {corridorCountryByCode(row.countryCode)?.name ?? row.countryCode}
                    <span className="block text-xs font-normal text-muted">{row.countryCode}</span>
                  </td>
                  <td className="px-3 py-2">{row.currency ?? "—"}</td>
                  <td className="px-3 py-2">{row.collection ?? "—"}</td>
                  <td className="px-3 py-2">{row.holding ?? "—"}</td>
                  <td className="px-3 py-2">{row.payout ?? "—"}</td>
                  <td className="px-3 py-2">{row.openDeals}</td>
                  <td className="px-3 py-2 text-xs text-amber-800">{row.slotsDiffer ? "Slots name different gateways" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </AdminCollapse>
  );
}
