import Link from "next/link";
import { jobWhen } from "@/lib/job-labels";
import {
  actionAdminDestination,
  actionMakePrimaryDomain,
  actionOpenAbuse,
  actionReleaseSlug,
  actionReserveSlug,
  actionSaveShortDomain,
  actionSaveShortSettings,
  actionSetAliasRedirect,
  actionSetDomainVerified,
  actionSetLinkStatus,
} from "@/app/admin/short-links/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { AdminCollapse } from "@/components/admin-collapse";
import { hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import {
  ensureShortLinkDefaults,
  getAdminShortLinkAnalyticsRollup,
  getShortLinkSettings,
  listCampaignCodeClashes,
} from "@/lib/short-link";
import { getResolverMetricsRollup } from "@/lib/short-link-resolver-metrics";
import { shortLinkHosts } from "@/lib/short-link-hosts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Short links · Admin" };

const inputClass = "mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal";

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

export default async function AdminShortLinksPage({ searchParams }: Props) {
  const session = await requireAdminPage("shortlinks");
  const canEdit = hasPermission(session, "shortlinks.edit");
  const params = await searchParams;
  let domains: Awaited<ReturnType<typeof prisma.shortLinkDomain.findMany>> = [];
  let reserved: Awaited<ReturnType<typeof prisma.reservedSlug.findMany>> = [];
  let links: Awaited<
    ReturnType<
      typeof prisma.shortLink.findMany<{
        include: {
          creator: true;
          qrIdentities: { where: { status: "active" }; take: 1 };
          nfcIdentities: { where: { status: "active" }; take: 1 };
          aliases: { orderBy: { createdAt: "desc" } };
          schedules: { where: { status: "pending" }; orderBy: { startsAt: "asc" } };
          campaignLinks: { where: { status: { not: "archived" } }; orderBy: { createdAt: "desc" } };
        };
      }>
    >
  > = [];
  let events: Awaited<ReturnType<typeof prisma.shortLinkEvent.findMany>> = [];
  let cases: Awaited<ReturnType<typeof prisma.shortLinkAbuseCase.findMany>> = [];
  let settings: Awaited<ReturnType<typeof getShortLinkSettings>> | null = null;
  let rollup: Awaited<ReturnType<typeof getAdminShortLinkAnalyticsRollup>> | null = null;
  let resolverMetrics: Awaited<ReturnType<typeof getResolverMetricsRollup>> | null = null;
  let clashes: Awaited<ReturnType<typeof listCampaignCodeClashes>> = [];
  let dbError = false;
  try {
    await ensureShortLinkDefaults();
    [domains, reserved, events, cases, settings, rollup, resolverMetrics] = await Promise.all([
      prisma.shortLinkDomain.findMany({ orderBy: { hostname: "asc" } }),
      prisma.reservedSlug.findMany({ orderBy: { slug: "asc" } }),
      prisma.shortLinkEvent.findMany({ orderBy: { createdAt: "desc" }, take: 20 }),
      prisma.shortLinkAbuseCase.findMany({ orderBy: { createdAt: "desc" }, take: 20 }),
      getShortLinkSettings(),
      getAdminShortLinkAnalyticsRollup(),
      getResolverMetricsRollup(24),
    ]);
    links = await prisma.shortLink.findMany({
      include: {
        creator: true,
        qrIdentities: { where: { status: "active" }, take: 1 },
        nfcIdentities: { where: { status: "active" }, take: 1 },
        aliases: { orderBy: { createdAt: "desc" } },
        schedules: { where: { status: "pending" }, orderBy: { startsAt: "asc" } },
        campaignLinks: { where: { status: { not: "archived" } }, orderBy: { createdAt: "desc" } },
      },
      orderBy: { updatedAt: "desc" },
      take: 40,
    });
    clashes = await listCampaignCodeClashes();
  } catch (error) {
    console.error("admin short links", error);
    dbError = true;
  }

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
        ← Admin
      </Link>
      <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Short links</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        inflr.me is redirect infrastructure. Influencer profiles stay on the canonical Influrios origin. QR codes, NFC tags
        and wallet passes use the influencer&apos;s card link, inflr.me/{"{name}"}. Older printed /q and /n links keep working. A
        destination change does not require a reprint. Campaign links use inflr.me/{"{code}"}, next to Card names, and keep their own destination. Older /c/{"{code}"} links redirect there.
      </p>
      <p className="mt-2 text-xs text-muted">
        Hosts recognized at the edge: {shortLinkHosts().join(", ")}. Add any extra hostname to SHORT_LINK_HOSTS as well
        as the domain list below.
      </p>
      {params.saved ? <p className="mt-4 text-sm font-semibold text-emerald-700">Saved.</p> : null}
      {params.error ? <p className="mt-4 text-sm text-amber-800">{params.error}</p> : null}
      {clashes.length ? (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">
            {clashes.length} campaign {clashes.length === 1 ? "code shares" : "codes share"} a name with a Card
          </p>
          <p className="mt-1 text-xs">
            The Card keeps inflr.me/{"{name}"}. These campaign links still open through inflr.me/c/{"{code}"}.
          </p>
          <ul className="mt-2 space-y-1 text-xs">
            {clashes.map((row) => (
              <li key={row.id}>
                {row.code} · {row.label} · influencer {row.creatorSlug}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {dbError ? <p className="mt-4 text-sm text-amber-800">Short links are unavailable.</p> : null}

      {rollup ? (
        <section className="card-surface mt-6 grid gap-3 p-5 sm:grid-cols-5">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Visits</p>
            <p className="font-display text-2xl font-bold text-indigo">{rollup.visits}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">QR scans</p>
            <p className="font-display text-2xl font-bold text-indigo">{rollup.qrScans}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">CTA clicks</p>
            <p className="font-display text-2xl font-bold text-indigo">{rollup.ctaClicks}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Destination changes</p>
            <p className="font-display text-2xl font-bold text-indigo">{rollup.destinationChanges}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Open abuse</p>
            <p className="font-display text-2xl font-bold text-indigo">{rollup.abuseOpen}</p>
          </div>
        </section>
      ) : null}

      {resolverMetrics ? (
        <section className="card-surface mt-6 p-5">
          <h2 className="font-display text-lg font-bold text-indigo">Resolver metrics (last {resolverMetrics.windowHours}h)</h2>
          <p className="mt-1 text-xs text-muted">
            Ops outcomes from every resolve — including misses and errors. Response header{" "}
            <code className="rounded bg-[#F4F7FF] px-1">x-influrios-resolve-outcome</code>.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">Resolves</p>
              <p className="font-display text-2xl font-bold text-indigo">{resolverMetrics.total}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">Redirects</p>
              <p className="font-display text-2xl font-bold text-indigo">{resolverMetrics.redirects}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">Failures</p>
              <p className="font-display text-2xl font-bold text-indigo">{resolverMetrics.failures}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted">p50 / p95 latency</p>
              <p className="font-display text-2xl font-bold text-indigo">
                {resolverMetrics.p50LatencyMs ?? "—"}
                <span className="text-sm font-semibold text-muted"> / </span>
                {resolverMetrics.p95LatencyMs ?? "—"}
                <span className="text-sm font-semibold text-muted"> ms</span>
              </p>
            </div>
          </div>
          <ul className="mt-4 flex flex-wrap gap-2 text-xs">
            {Object.entries(resolverMetrics.byOutcome)
              .filter(([, count]) => count > 0)
              .map(([outcome, count]) => (
                <li key={outcome} className="rounded-full bg-[#F4F7FF] px-2.5 py-1 font-semibold text-indigo">
                  {outcome.replaceAll("_", " ")} · {count}
                </li>
              ))}
            {resolverMetrics.total === 0 ? (
              <li className="text-muted">No resolver traffic in this window yet.</li>
            ) : null}
          </ul>
        </section>
      ) : null}

      <AdminCollapse title="Domains" subtitle="Expand to manage">
        <h2 className="sr-only">Domains</h2>
        <p className="mt-1 text-xs text-muted">
          Ops verifies ownership before a hostname can serve short links or become primary. New
          domains start unverified.
        </p>
        <ul className="mt-3 space-y-2 text-sm">
          {domains.map((domain) => (
            <li key={domain.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {domain.hostname} · {domain.label} · {domain.active ? "active" : "off"}
                {domain.verified ? " · verified" : " · unverified"}
                {domain.isPrimary ? " · primary" : ""}
                {domain.fallback ? " · fallback" : ""}
              </span>
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  <form action={actionSetDomainVerified}>
                    <input type="hidden" name="id" value={domain.id} />
                    <input type="hidden" name="verified" value={domain.verified ? "0" : "1"} />
                    <button type="submit" className="btn-secondary !py-1 text-xs">
                      {domain.verified ? "Unverify" : "Mark verified"}
                    </button>
                  </form>
                  {!domain.isPrimary && domain.verified ? (
                    <form action={actionMakePrimaryDomain}>
                      <input type="hidden" name="id" value={domain.id} />
                      <button type="submit" className="btn-secondary !py-1 text-xs">
                        Make primary
                      </button>
                    </form>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {canEdit ? (
          <form action={actionSaveShortDomain} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="text-sm font-semibold text-indigo">
              Hostname
              <input name="hostname" placeholder="links.example.com" className={inputClass} />
            </label>
            <label className="text-sm font-semibold text-indigo">
              Label
              <input name="label" className={inputClass} />
            </label>
            <button type="submit" className="btn-primary !py-2 text-sm">
              Add domain
            </button>
          </form>
        ) : null}
      </AdminCollapse>

      {settings && canEdit ? (
        <form action={actionSaveShortSettings} className="card-surface mt-4 space-y-3 p-5">
          <h2 className="font-display text-lg font-bold text-indigo">Canonical origin and allow list</h2>
          <label className="block text-sm font-semibold text-indigo">
            Canonical origin
            <input name="canonicalOrigin" defaultValue={settings.canonicalOrigin} className={inputClass} />
          </label>
          <label className="block text-sm font-semibold text-indigo">
            Allowed https hosts
            <textarea name="allowedHosts" defaultValue={settings.allowedHosts} rows={3} className={inputClass} />
          </label>
          <button type="submit" className="btn-primary !py-2 text-sm">
            Save redirect rules
          </button>
        </form>
      ) : null}

      <AdminCollapse title="Reserved names" subtitle="Expand to manage">
        <h2 className="sr-only">Reserved names</h2>
        <ul className="mt-3 flex flex-wrap gap-2 text-xs">
          {reserved.map((row) => (
            <li key={row.slug} className="rounded-full bg-lavender px-2 py-1 text-indigo">
              {row.slug}
              {canEdit ? (
                <form action={actionReleaseSlug} className="inline">
                  <input type="hidden" name="slug" value={row.slug} />
                  <button type="submit" className="ml-1 font-semibold text-violet">
                    release
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
        {canEdit ? (
          <form action={actionReserveSlug} className="mt-4 flex flex-wrap gap-2">
            <input name="slug" placeholder="slug" className="rounded-xl border border-border px-3 py-2 text-sm" aria-label="slug" />
            <input name="reason" placeholder="reason" className="rounded-xl border border-border px-3 py-2 text-sm" aria-label="reason" />
            <button type="submit" className="btn-secondary text-sm">
              Reserve
            </button>
          </form>
        ) : null}
      </AdminCollapse>

      <section className="card-surface mt-4 p-5">
        <h2 className="font-display text-lg font-bold text-indigo">Links</h2>
        <p className="mt-1 text-xs text-muted">
          After a name change, the old name redirects to the current one until you turn that off here.
        </p>
        <ul className="mt-3 space-y-3 text-sm">
          {links.map((link) => (
            <li key={link.id}>
              <AdminCollapse
                title={`/${link.slug}`}
                subtitle={`${link.status} · ${link.dynamic ? "dynamic" : "standard"} · ${link.creator?.displayName ?? "unassigned"}`}
              >
              <p className="text-xs text-muted">
                {link.destination}
                {link.qrIdentities[0] ? ` · QR /q/${link.qrIdentities[0].token}` : ""}
                {link.nfcIdentities[0] ? ` · NFC /n/${link.nfcIdentities[0].token}` : ""}
              </p>
              {link.schedules.length ? (
                <ul className="mt-2 space-y-1 text-xs text-muted">
                  {link.schedules.map((row) => (
                    <li key={row.id}>
                      Pending {row.startsAt.toISOString().slice(0, 16).replace("T", " ")} UTC → {row.destination}
                    </li>
                  ))}
                </ul>
              ) : null}
              {link.campaignLinks.length ? (
                <ul className="mt-2 space-y-1 text-xs text-muted">
                  {link.campaignLinks.map((row) => (
                    <li key={row.id}>
                      /{row.code} · {row.label} · {row.status} · {row.destination}
                    </li>
                  ))}
                </ul>
              ) : null}
              {canEdit ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <form action={actionSetLinkStatus}>
                    <input type="hidden" name="id" value={link.id} />
                    <input type="hidden" name="status" value={link.status === "active" ? "suspended" : "active"} />
                    <button type="submit" className="btn-secondary !py-1 text-xs">
                      {link.status === "active" ? "Suspend" : "Restore"}
                    </button>
                  </form>
                  {link.dynamic ? (
                    <form action={actionAdminDestination} className="flex gap-2">
                      <input type="hidden" name="id" value={link.id} />
                      <input name="destination" placeholder="/c/slug or https://influrios.com/..." className="rounded-lg border border-border px-2 py-1 text-xs" aria-label="/c/slug or https://influrios.com/" />
                      <button type="submit" className="btn-secondary !py-1 text-xs">
                        Update destination
                      </button>
                    </form>
                  ) : null}
                </div>
              ) : null}
              {link.aliases.length ? (
                <div className="mt-3 border-t border-border pt-2">
                  <p className="text-xs font-semibold text-indigo">Slug history</p>
                <ul className="mt-1 space-y-1 text-xs text-muted">
                  {link.aliases.map((alias) => (
                    <li key={alias.id} className="flex flex-wrap items-center gap-2">
                      <span>
                        /{alias.slug} → /{link.slug} · {alias.redirect ? "redirect on" : "redirect off"}
                      </span>
                      {canEdit ? (
                        <form action={actionSetAliasRedirect}>
                          <input type="hidden" name="id" value={alias.id} />
                          <input type="hidden" name="redirect" value={alias.redirect ? "0" : "1"} />
                          <button type="submit" className="btn-secondary !py-0.5 text-[11px]">
                            {alias.redirect ? "Disable redirect" : "Enable redirect"}
                          </button>
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>
                </div>
              ) : null}
              </AdminCollapse>
            </li>
          ))}
          {!links.length ? <li className="text-muted">No short links yet. A plan that includes a short link receives one on first use.</li> : null}
        </ul>
      </section>

      <AdminCollapse title="Recent events" subtitle="Expand to manage">
        <h2 className="sr-only">Recent events</h2>
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {events.map((event) => (
            <li key={event.id}>
              {jobWhen(event.createdAt)} · {event.eventType}
            </li>
          ))}
        </ul>
        {canEdit ? (
          <form action={actionOpenAbuse} className="mt-4 flex flex-wrap gap-2">
            <input name="slug" placeholder="slug" className="rounded-xl border border-border px-3 py-2 text-sm" aria-label="slug" />
            <input name="note" placeholder="abuse note" className="min-w-48 flex-1 rounded-xl border border-border px-3 py-2 text-sm" aria-label="abuse note" />
            <button type="submit" className="btn-secondary text-sm">
              Open case
            </button>
          </form>
        ) : null}
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {cases.map((item) => (
            <li key={item.id}>
              {item.status} · {item.slug || "no slug"} · {item.note}
            </li>
          ))}
        </ul>
      </AdminCollapse>
    </div>
  );
}
