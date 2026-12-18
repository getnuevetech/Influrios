import Link from "next/link";
import { actionEmailCountryWaitlist } from "@/app/admin/marketing/waitlist/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { countryByCode } from "@/lib/countries";
import { listWaitlist, waitlistByCountry } from "@/lib/country-waitlist";
import { LAUNCH_STATUS_LABELS, launchStatusOf } from "@/lib/launch-countries";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Country waitlist" };

type Params = { country?: string; type?: string; saved?: string; error?: string };

const input = "mt-1 rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";

export default async function AdminCountryWaitlistPage({ searchParams }: { searchParams: Promise<Params> }) {
  const session = await requireAdminPage("marketing");
  const canSend = hasPermission(session, "marketing.edit");
  const params = await searchParams;
  const country = (params.country ?? "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const type = params.type === "influencer" || params.type === "business" ? params.type : "";
  const [byCountry, rows] = await Promise.all([waitlistByCountry(), listWaitlist({ country, audience: type })]);
  const statuses = new Map(await Promise.all(byCountry.map(async (row) => [row.code, (await launchStatusOf(row.code)) ?? "off"] as const)));
  const total = byCountry.reduce((sum, row) => sum + row.total, 0);
  const exportQuery = new URLSearchParams({ ...(country ? { country } : {}), ...(type ? { type } : {}) }).toString();

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
      <section className="card-surface p-6">
        <h1 className="font-display text-2xl font-bold text-indigo">Country waitlist</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          {total} {total === 1 ? "person is" : "people are"} waiting for Influrios in their country. They joined from the &quot;not in your country
          yet&quot; page. Countries are set in{" "}
          <Link href="/admin/payment-settings?section=routes#launch-countries" className="text-violet underline">
            Payment settings &gt; Country routes &gt; Launch countries
          </Link>
          ; the page and email wording is in{" "}
          <Link href="/admin/plans/wording#availability" className="text-violet underline">
            Plans &gt; Wording
          </Link>
          .
        </p>
        {params.saved ? <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{params.saved}</p> : null}
        {params.error ? <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">{params.error}</p> : null}
      </section>

      <section className="card-surface p-6">
        <h2 className="font-display text-lg font-bold text-indigo">By country</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-2 pr-3">Country</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3 text-right">Waiting</th>
                <th className="py-2 pr-3 text-right">Not emailed</th>
                <th className="py-2 pr-3">Launch email</th>
              </tr>
            </thead>
            <tbody>
              {byCountry.map((row) => {
                const status = statuses.get(row.code) ?? "off";
                return (
                  <tr key={row.code} className="border-t border-[#EEF2FA]">
                    <td className="py-2 pr-3">
                      <Link href={`?country=${row.code}`} className="font-semibold text-indigo underline">
                        {row.name}
                      </Link>
                    </td>
                    <td className="py-2 pr-3">{LAUNCH_STATUS_LABELS[status]}</td>
                    <td className="py-2 pr-3 text-right">{row.total}</td>
                    <td className="py-2 pr-3 text-right">{row.notNotified}</td>
                    <td className="py-2 pr-3">
                      {status === "off" ? (
                        <span className="text-xs text-muted">Open the country first</span>
                      ) : row.notNotified === 0 ? (
                        <span className="text-xs text-emerald-700">Everyone emailed</span>
                      ) : canSend ? (
                        <form action={actionEmailCountryWaitlist} className="flex flex-wrap items-center gap-2 text-xs">
                          <input type="hidden" name="country" value={row.code} />
                          <label className="flex items-center gap-1">
                            <input type="checkbox" name="confirm" required /> Email {Math.min(row.notNotified, 200)}
                          </label>
                          <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                            Send
                          </button>
                        </form>
                      ) : (
                        <span className="text-xs text-muted">Marketing editors can send</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {byCountry.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-3 text-muted">
                    Nobody has joined yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card-surface p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <form className="flex flex-wrap items-end gap-3">
            <label className="block text-xs font-semibold text-muted">
              Country
              <select name="country" defaultValue={country} className={`block ${input}`}>
                <option value="">All countries</option>
                {byCountry.map((row) => (
                  <option key={row.code} value={row.code}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-muted">
              Type
              <select name="type" defaultValue={type} className={`block ${input}`}>
                <option value="">Everyone</option>
                <option value="influencer">Influencers</option>
                <option value="business">Businesses</option>
              </select>
            </label>
            <button type="submit" className="btn-secondary !px-4 !py-2 text-xs">
              Show
            </button>
          </form>
          <a href={`/admin/marketing/waitlist/export${exportQuery ? `?${exportQuery}` : ""}`} className="btn-secondary !px-4 !py-2 text-xs">
            Export CSV
          </a>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Email</th>
                <th className="py-2 pr-3">Country</th>
                <th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Visited from</th>
                <th className="py-2 pr-3">Joined</th>
                <th className="py-2 pr-3">Emailed</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-[#EEF2FA]">
                  <td className="py-2 pr-3 text-indigo">{row.name}</td>
                  <td className="py-2 pr-3">{row.email}</td>
                  <td className="py-2 pr-3">{countryByCode(row.countryCode)?.name ?? row.countryCode}</td>
                  <td className="py-2 pr-3">{row.audience === "business" ? "Business" : row.audience === "influencer" ? "Influencer" : ""}</td>
                  <td className="py-2 pr-3">{row.detectedCountryCode ? countryByCode(row.detectedCountryCode)?.name ?? row.detectedCountryCode : ""}</td>
                  <td className="py-2 pr-3">{row.createdAt.toISOString().slice(0, 10)}</td>
                  <td className="py-2 pr-3">{row.notifiedAt ? row.notifiedAt.toISOString().slice(0, 10) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 200 ? <p className="mt-2 text-xs text-muted">Showing the latest 200. Export CSV for everyone.</p> : null}
        </div>
      </section>
    </div>
  );
}
