import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { actionRunMarketingSweep } from "@/app/admin/marketing/actions";
import { hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { getIntakeSettings } from "@/lib/marketing/settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Marketing" };

const STEPS = [
  ["preview", "Card previews"],
  ["code_sent", "Codes sent"],
  ["saved", "Cards saved"],
  ["finish_started", "Finish signup opened"],
  ["completed", "Moved to member accounts"],
  ["disabled", "Taken offline at the end date"],
  ["deleted", "Deleted after recovery"],
] as const;

export default async function AdminMarketingPage({ searchParams }: { searchParams: Promise<{ days?: string; swept?: string }> }) {
  const session = await requireAdminPage("marketing");
  const canSweep = hasPermission(session, "marketing.accounts");
  const params = await searchParams;
  const days = [7, 30, 90].includes(Number(params.days)) ? Number(params.days) : 30;
  const since = new Date(Date.now() - days * 86_400_000);
  const [settings, grouped, bySource, live, offline] = await Promise.all([
    getIntakeSettings(),
    prisma.marketingEvent.groupBy({ by: ["eventType"], where: { funnel: "card", createdAt: { gte: since } }, _count: { _all: true } }).catch(() => []),
    prisma.marketingEvent
      .groupBy({ by: ["source", "campaign"], where: { funnel: "card", eventType: "saved", createdAt: { gte: since } }, _count: { _all: true } })
      .catch(() => []),
    prisma.marketingAccount.count({ where: { stage: "temporary" } }).catch(() => 0),
    prisma.marketingAccount.count({ where: { stage: "disabled" } }).catch(() => 0),
  ]);
  const counts = new Map(grouped.map((row) => [row.eventType, row._count._all]));
  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Marketing</h1>
        <p className="mt-1 text-sm text-muted">
          The marketing landing pages and their temporary accounts. These live in their own tables and never change member accounts.
        </p>
      </div>
      {params.swept ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Sweep finished: {params.swept}</p> : null}
      <section className="card-surface space-y-2 p-5">
        <h2 className="font-semibold text-indigo">Pages</h2>
        <p className="text-sm text-muted">
          Card page <code>/get-your-card</code>:{" "}
          <span className={settings.cardIntakeEnabled ? "font-semibold text-[#146C3A]" : "font-semibold text-[#9A5B00]"}>
            {settings.cardIntakeEnabled ? "on" : "off"}
          </span>{" "}
          · <Link href="/admin/marketing/settings" className="text-violet underline">Settings</Link>
        </p>
        <p className="text-sm text-muted">
          Temporary accounts: {live} live, {offline} offline · <Link href="/admin/marketing/accounts" className="text-violet underline">See all</Link>
        </p>
        <p className="text-sm text-muted">
          Influencer page <code>/collab-ideas</code>:{" "}
          <span className={settings.influencerIntakeEnabled ? "font-semibold text-[#146C3A]" : "font-semibold text-[#9A5B00]"}>
            {settings.influencerIntakeEnabled ? "on" : "off"}
          </span>{" "}
          · <Link href="/admin/marketing/influencer" className="text-violet underline">Saved ideas</Link>
        </p>
        <p className="text-sm text-muted">
          Business page <code>/campaign-brief</code>:{" "}
          <span className={settings.businessIntakeEnabled ? "font-semibold text-[#146C3A]" : "font-semibold text-[#9A5B00]"}>
            {settings.businessIntakeEnabled ? "on" : "off"}
          </span>{" "}
          · <Link href="/admin/marketing/business" className="text-violet underline">Briefs and introduction requests</Link>
        </p>
        <p className="text-sm text-muted">
          Global page <code>/global-collab</code>:{" "}
          <span className={settings.globalIntakeEnabled ? "font-semibold text-[#146C3A]" : "font-semibold text-[#9A5B00]"}>
            {settings.globalIntakeEnabled ? "on" : "off"}
          </span>{" "}
          · <Link href="/admin/marketing/global" className="text-violet underline">Saved concepts</Link>
        </p>
        <p className="text-sm text-muted">
          Demo accounts in Possible collaborations:{" "}
          <span className={settings.demoAccountsEnabled ? "font-semibold text-[#146C3A]" : "font-semibold text-[#9A5B00]"}>
            {settings.demoAccountsEnabled ? "on" : "off"}
          </span>{" "}
          · <Link href="/admin/marketing/demo-accounts" className="text-violet underline">Manage</Link>
        </p>
      </section>
      <section className="card-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-indigo">Card funnel, last {days} days</h2>
          <div className="flex gap-2 text-sm">
            {[7, 30, 90].map((value) => (
              <Link key={value} href={`/admin/marketing?days=${value}`} className={value === days ? "font-semibold text-indigo" : "text-violet underline"}>
                {value} days
              </Link>
            ))}
          </div>
        </div>
        <table className="mt-3 w-full text-sm">
          <tbody>
            {STEPS.map(([key, label]) => (
              <tr key={key} className="border-b border-border last:border-0">
                <td className="py-2 text-muted">{label}</td>
                <td className="py-2 text-right font-semibold text-indigo">{counts.get(key) ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="card-surface p-5">
        <h2 className="font-semibold text-indigo">Saved Cards by source and campaign</h2>
        {bySource.length ? (
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="text-left text-muted">
                <th className="py-2">Source</th>
                <th className="py-2">Campaign</th>
                <th className="py-2 text-right">Saved</th>
              </tr>
            </thead>
            <tbody>
              {bySource.map((row) => (
                <tr key={`${row.source}:${row.campaign}`} className="border-t border-border">
                  <td className="py-2">{row.source || "Direct"}</td>
                  <td className="py-2">{row.campaign || "None"}</td>
                  <td className="py-2 text-right font-semibold">{row._count._all}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-2 text-sm text-muted">No saved Cards in this period.</p>
        )}
      </section>
      {canSweep ? (
        <form action={actionRunMarketingSweep}>
          <button type="submit" className="btn-secondary">Run the marketing sweep now</button>
          <p className="mt-1 text-xs text-muted">It also runs with the other background sweeps.</p>
        </form>
      ) : null}
    </div>
  );
}
