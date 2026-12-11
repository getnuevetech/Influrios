import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { resolveCountry } from "@/lib/countries";
import { prisma } from "@/lib/db";
import { formatLabel } from "@/lib/marketing/concept";
import { activeDemoProfiles } from "@/lib/marketing/demo-store";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { specialtyLabel } from "@/lib/seed-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Global page" };

const FUNNEL_EVENTS = [
  ["concept_viewed", "Concepts shown"],
  ["code_sent", "Codes sent"],
  ["concept_saved", "Concepts saved"],
  ["finish_started", "Signup opened"],
] as const;

function day(value: Date | null) {
  return value ? value.toISOString().slice(0, 10) : "";
}

export default async function AdminMarketingGlobalPage() {
  await requireAdminPage("marketing");
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [settings, counts, saved, byRoute, aiRuns, demos] = await Promise.all([
    getIntakeSettings(),
    prisma.marketingEvent
      .groupBy({ by: ["eventType"], where: { funnel: "global", createdAt: { gte: since } }, _count: { _all: true } })
      .catch(() => []),
    prisma.marketingGlobalConcept
      .findMany({ where: { accountId: { not: null } }, include: { account: { select: { email: true, endsAt: true } } }, orderBy: { savedAt: "desc" }, take: 200 })
      .catch(() => []),
    prisma.marketingGlobalConcept
      .findMany({ where: { createdAt: { gte: since } }, select: { homeCountry: true, targetCountries: true }, take: 5000 })
      .catch(() => []),
    prisma.marketingEvent.count({ where: { funnel: "global", eventType: "ai_run", createdAt: { gte: since } } }).catch(() => 0),
    activeDemoProfiles().catch(() => []),
  ]);
  const name = (code: string) => resolveCountry(code)?.name ?? code;
  const routes = new Map<string, number>();
  for (const row of byRoute) {
    const key = `${name(row.homeCountry)} → ${row.targetCountries.map(name).join(" + ")}`;
    routes.set(key, (routes.get(key) ?? 0) + 1);
  }
  const topRoutes = [...routes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
  const coverage = new Map<string, number>();
  for (const demo of demos) if (demo.kind === "influencer") coverage.set(name(demo.country), (coverage.get(name(demo.country)) ?? 0) + 1);
  const count = (key: string) => counts.find((row) => row.eventType === key)?._count._all ?? 0;
  return (
    <div className="max-w-6xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Global page</h1>
        <p className="mt-1 text-sm text-muted">
          <code>/global-collab</code> builds a cross-border concept with one demo partner per target country, chosen by the main pairing
          engine, and lets the visitor save it to a temporary account. Page:{" "}
          <span className={settings.globalIntakeEnabled ? "font-semibold text-[#146C3A]" : "font-semibold text-[#9A5B00]"}>
            {settings.globalIntakeEnabled ? "on" : "off"}
          </span>{" "}
          · Demo accounts: {settings.demoAccountsEnabled ? "on" : "off"} ·{" "}
          <Link href="/admin/marketing/settings" className="text-violet underline">
            Settings
          </Link>
        </p>
      </div>
      <section className="grid gap-3 sm:grid-cols-5">
        {FUNNEL_EVENTS.map(([key, label]) => (
          <div key={key} className="card-surface p-4">
            <p className="text-xs text-muted">{label}, 30 days</p>
            <p className="text-2xl font-bold text-indigo">{count(key)}</p>
          </div>
        ))}
        <div className="card-surface p-4">
          <p className="text-xs text-muted">AI runs, 30 days</p>
          <p className="text-2xl font-bold text-indigo">{aiRuns}</p>
        </div>
      </section>
      <section className="grid gap-3 md:grid-cols-2">
        <div className="card-surface p-5">
          <h2 className="font-semibold text-indigo">Routes asked for, 30 days</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {topRoutes.map(([route, total]) => (
              <li key={route}>
                {route}: {total}
              </li>
            ))}
            {topRoutes.length === 0 ? <li className="text-muted">No concepts yet.</li> : null}
          </ul>
        </div>
        <div className="card-surface p-5">
          <h2 className="font-semibold text-indigo">Coverage: active demo influencers by country</h2>
          <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
            {[...coverage.entries()].sort((a, b) => b[1] - a[1]).map(([country, total]) => (
              <li key={country}>
                {country}: {total}
              </li>
            ))}
            {coverage.size === 0 ? <li className="text-muted">No active demo influencers. Target countries show open roles.</li> : null}
          </ul>
        </div>
      </section>
      <div className="card-surface overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="px-4 py-3">Handle</th>
              <th className="px-4 py-3">Route</th>
              <th className="px-4 py-3">Specialty</th>
              <th className="px-4 py-3">Language · format</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Saved</th>
              <th className="px-4 py-3">Account ends</th>
            </tr>
          </thead>
          <tbody>
            {saved.map((row) => (
              <tr key={row.id} className="border-t border-border">
                <td className="px-4 py-3">
                  @{row.handle} <span className="text-xs text-muted">{row.platform.toLowerCase()}</span>
                </td>
                <td className="px-4 py-3">
                  {name(row.homeCountry)} → {row.targetCountries.map(name).join(" + ")}
                </td>
                <td className="px-4 py-3">{specialtyLabel(row.specialty)}</td>
                <td className="px-4 py-3">
                  {row.language} · {formatLabel(row.format)}
                </td>
                <td className="px-4 py-3">{row.account?.email}</td>
                <td className="px-4 py-3">{day(row.savedAt)}</td>
                <td className="px-4 py-3">{day(row.account?.endsAt ?? null)}</td>
              </tr>
            ))}
            {saved.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted">
                  No saved concepts yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
