import Link from "next/link";
import { requireAnyAdminModule } from "@/app/admin/guard";
import { listProductSwitches, type ProductSwitchKey } from "@/lib/product-switches";

export const dynamic = "force-dynamic";
export const metadata = { title: "Product switches · Admin" };

/** Where each product switch is changed: on the page it controls, so the switch sits beside its settings. */
const WHERE: Record<ProductSwitchKey, { label: string; page: string; href: string }> = {
  journey_funding: { label: "New deal funding", page: "Payment settings → Deal rules", href: "/admin/payment-settings?section=deal-rules" },
  collab_os_v1: { label: "Collaboration hubs and contract wizard", page: "Plans & features", href: "/admin/plans" },
  contract_ai_tailor: { label: "AI wording suggestions on contracts", page: "Contracts", href: "/admin/contracts" },
  paid_mentoring: { label: "Paid mentorship sessions", page: "Plans & features → Mentorship", href: "/admin/plans#mentorship" },
  public_pages_live: { label: "Real profiles on public pages", page: "Homepage → Public pages", href: "/admin/homepage" },
  featured_cards_live: { label: "Real influencers in the featured strip", page: "Homepage → Public pages", href: "/admin/homepage" },
  customer_portal: { label: "Stripe billing portal", page: "Payment settings → Providers → Stripe billing", href: "/admin/payment-settings?section=providers" },
  stripe_connect: { label: "Stripe Connect payout accounts", page: "Payment settings → Providers", href: "/admin/payment-settings?section=providers" },
  financial_reports: { label: "Monthly ledger report", page: "Contract ledger", href: "/admin/contract-ledger" },
  agency_seats: { label: "Agency seats", page: "Not offered (Agency is off)", href: "" },
};

/** Every product switch in one list, read only: each is changed on the page it controls. */
export default async function ProductSwitchesPage() {
  await requireAnyAdminModule(["homepage", "plans", "marketplace", "contracts", "billing", "gateways", "collab_finance"]);
  const switches = await listProductSwitches().catch(() => null);
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Product switches</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted">
          Every switch that turns a whole feature on or off. Each one is changed on the page it controls, next to that
          feature&apos;s settings, and every change is kept in Admin activity.
        </p>
      </div>
      {switches === null ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">The switches could not be read right now.</p>
      ) : (
        <ul className="card-surface divide-y divide-[#E4EBFF]">
          {switches.map((row) => {
            const where = WHERE[row.key];
            return (
              <li key={row.key} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 max-w-2xl">
                  <p className="font-semibold text-indigo">{where.label}</p>
                  <p className="mt-1 text-xs text-muted">{row.description}</p>
                  <p className="mt-1 text-xs">
                    {where.href ? (
                      <Link href={where.href} className="font-semibold text-violet hover:underline">
                        Change it on {where.page}
                      </Link>
                    ) : (
                      <span className="text-muted">{where.page}</span>
                    )}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${row.enabled ? "bg-[#EAF8F2] text-[#087B5A]" : "bg-[#F1F3F9] text-muted"}`}
                >
                  {row.enabled ? "On" : "Off"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
