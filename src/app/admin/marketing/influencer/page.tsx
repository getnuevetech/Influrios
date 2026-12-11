import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { resolveCountry } from "@/lib/countries";
import { prisma } from "@/lib/db";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { specialtyLabel } from "@/lib/seed-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Influencer page" };

const FUNNEL_EVENTS = [
  ["ideas_viewed", "Ideas shown"],
  ["code_sent", "Codes sent"],
  ["ideas_saved", "Ideas saved"],
  ["finish_started", "Signup opened"],
] as const;

function day(value: Date | null) {
  return value ? value.toISOString().slice(0, 10) : "";
}

export default async function AdminMarketingInfluencerPage() {
  await requireAdminPage("marketing");
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [settings, counts, saved, bySpecialty, aiRuns] = await Promise.all([
    getIntakeSettings(),
    prisma.marketingEvent
      .groupBy({ by: ["eventType"], where: { funnel: "influencer", createdAt: { gte: since } }, _count: { _all: true } })
      .catch(() => []),
    prisma.marketingInfluencerIntake
      .findMany({ where: { accountId: { not: null } }, include: { account: { select: { email: true, endsAt: true, card: { select: { name: true } } } } }, orderBy: { savedAt: "desc" }, take: 200 })
      .catch(() => []),
    prisma.marketingInfluencerIntake
      .groupBy({ by: ["specialty", "country"], where: { createdAt: { gte: since } }, _count: { _all: true }, orderBy: { _count: { specialty: "desc" } }, take: 20 })
      .catch(() => []),
    prisma.marketingEvent.count({ where: { funnel: "influencer", eventType: "ai_run", createdAt: { gte: since } } }).catch(() => 0),
  ]);
  const count = (key: string) => counts.find((row) => row.eventType === key)?._count._all ?? 0;
  return (
    <div className="max-w-6xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Influencer page</h1>
        <p className="mt-1 text-sm text-muted">
          <code>/collab-ideas</code> pairs a visitor with demo partners through the main pairing engine and lets them save the ideas to a
          temporary account. Page:{" "}
          <span className={settings.influencerIntakeEnabled ? "font-semibold text-[#146C3A]" : "font-semibold text-[#9A5B00]"}>
            {settings.influencerIntakeEnabled ? "on" : "off"}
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
      <section className="card-surface p-5">
        <h2 className="font-semibold text-indigo">Searches by specialty and country, 30 days</h2>
        <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
          {bySpecialty.map((row) => (
            <li key={`${row.specialty}-${row.country}`}>
              {specialtyLabel(row.specialty)} · {resolveCountry(row.country)?.name ?? row.country}: {row._count._all}
            </li>
          ))}
          {bySpecialty.length === 0 ? <li className="text-muted">No searches yet.</li> : null}
        </ul>
      </section>
      <div className="card-surface overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="px-4 py-3">Handle</th>
              <th className="px-4 py-3">Specialty</th>
              <th className="px-4 py-3">Country</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Saved</th>
              <th className="px-4 py-3">Account ends</th>
              <th className="px-4 py-3">Card</th>
            </tr>
          </thead>
          <tbody>
            {saved.map((row) => (
              <tr key={row.id} className="border-t border-border">
                <td className="px-4 py-3">
                  @{row.handle} <span className="text-xs text-muted">{row.platform.toLowerCase()}</span>
                </td>
                <td className="px-4 py-3">{specialtyLabel(row.specialty)}</td>
                <td className="px-4 py-3">{[row.city, resolveCountry(row.country)?.name ?? row.country].filter(Boolean).join(", ")}</td>
                <td className="px-4 py-3">{row.account?.email}</td>
                <td className="px-4 py-3">{day(row.savedAt)}</td>
                <td className="px-4 py-3">{day(row.account?.endsAt ?? null)}</td>
                <td className="px-4 py-3">{row.account?.card ? row.account.card.name : "No"}</td>
              </tr>
            ))}
            {saved.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted">
                  No saved ideas yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
