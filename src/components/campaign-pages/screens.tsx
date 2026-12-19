import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { StatusPill } from "@/components/dashboard-ui";
import { IconPlus, IconSearch } from "@/components/icons";
import { actionAddCampaignLink, actionArchiveCampaignPage, actionBuyCampaignPage, actionRemoveCampaignLink, actionEndCampaignPage, actionPauseCampaignPage, actionResumeCampaignPage } from "@/components/campaign-pages/actions";
import { CopyLinkButton } from "@/components/campaign-pages/copy-link";
import { CampaignEditor } from "@/components/campaign-pages/editor";
import { getAccountSession } from "@/lib/accounts";
import { entitlementsForCreator } from "@/lib/entitlements-db";
import { getCampaignPageMessages, getCampaignPageSettings } from "@/lib/campaign-pages/settings";
import { renderCampaignMessage } from "@/lib/campaign-pages/messages";
import { campaignAiAllowance } from "@/lib/campaign-pages/ai";
import { campaignRoleAllows, refusal } from "@/lib/campaign-pages/capacity";
import { EMPTY_CONTENT } from "@/lib/campaign-pages/content";
import { ownerImageFrom } from "@/lib/campaign-pages/public";
import { listOwnerAssets, assetUrl } from "@/lib/campaign-pages/media";
import { assetsInUse } from "@/lib/campaign-pages/retention";
import { confirmCampaignCreditCheckoutsFor, extraPageBuyerPrice, extraPageOffer } from "@/lib/campaign-pages/purchase";
import { PriceNotes } from "@/components/price-notes";
import { getWording } from "@/lib/wording/store";
import { campaignAnalytics, campaignShortUrl, listPlacements, MAX_PLACEMENTS, PLACEMENT_SOURCES, sourceLabel, type AnalyticsRow } from "@/lib/campaign-pages/tracking";
import { campaignUsage, getOwnedCampaignPage, listCampaignPages, listFilter, type ListFilter } from "@/lib/campaign-pages/pages";
import { campaignBasePath, campaignShortLabel, type CampaignAudience } from "@/lib/campaign-pages/paths";
import { resolveCampaignOwner, type CampaignOwner } from "@/lib/campaign-pages/store";
import { planLabel } from "@/lib/entitlements";
import { prisma } from "@/lib/db";

const FILTER_LABELS: Record<ListFilter, string> = {
  all: "All",
  draft: "Draft",
  in_review: "In review",
  scheduled: "Scheduled",
  live: "Live",
  ended: "Ended",
};

const STATUS: Record<string, { text: string; tone: "neutral" | "success" | "info" | "warn" | "violet" }> = {
  draft: { text: "Draft", tone: "neutral" },
  in_review: { text: "In review", tone: "warn" },
  scheduled: { text: "Scheduled", tone: "info" },
  live: { text: "Live", tone: "success" },
  paused: { text: "Paused", tone: "neutral" },
  ended: { text: "Ended", tone: "neutral" },
  archived: { text: "Archived", tone: "neutral" },
};

async function loadOwner(audience: CampaignAudience) {
  const session = await getAccountSession().catch(() => null);
  if (!session) redirect(`/login?next=${encodeURIComponent(campaignBasePath(audience))}`);
  const owner = await resolveCampaignOwner({ userId: session.id, audience });
  return { session, owner };
}

async function ownerIdentity(owner: CampaignOwner, fallback: string) {
  if (owner.workspaceId) {
    const ws = await prisma.businessWorkspace.findUnique({ where: { id: owner.workspaceId }, select: { name: true } });
    return { name: ws?.name || fallback, imageUrl: "", branding: "visible" as const };
  }
  const creator = owner.creatorUserId
    ? await prisma.creator.findUnique({ where: { userId: owner.creatorUserId }, select: { displayName: true, avatarUrl: true, planTier: true, userId: true, locationCountry: true } })
    : null;
  const branding = creator ? ((await entitlementsForCreator(creator).catch(() => null))?.platformBranding ?? "visible") : "visible";
  return { name: creator?.displayName || fallback, imageUrl: ownerImageFrom(creator?.avatarUrl), branding };
}

function upgradeHref(audience: CampaignAudience) {
  return audience === "business" ? "/business/plans" : "/billing";
}

function Shell({ title, subtitle, action, children }: { title: string; subtitle: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-indigo">{title}</h1>
          <p className="mt-1 text-[15px] text-[#4E5872]">{subtitle}</p>
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function Notice({ tone, children }: { tone: "info" | "error" | "ok"; children: React.ReactNode }) {
  const cls = {
    info: "border-[#DCE2EF] bg-white text-[#4E5872]",
    error: "border-[#F5C2C7] bg-[#FFF5F6] text-[#8A1C2B]",
    ok: "border-emerald-200 bg-emerald-50 text-emerald-800",
  }[tone];
  return <div className={`mb-5 rounded-2xl border px-5 py-4 text-sm ${cls}`}>{children}</div>;
}

function formatDate(value: string) {
  if (!value) return "–";
  const date = new Date(`${value}T12:00:00Z`);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export async function CampaignListScreen({
  audience,
  searchParams,
}: {
  audience: CampaignAudience;
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const settings = await getCampaignPageSettings();
  if (!settings.enabled) notFound();
  const base = campaignBasePath(audience);
  const { session, owner } = await loadOwner(audience);
  const subtitle = "Build landing pages, share tracked links and see what works.";
  if (!owner) {
    return (
      <Shell title="Campaign Pages" subtitle={subtitle}>
        <Notice tone="info">{audience === "business" ? "Set up your company workspace to use Campaign Pages." : "Campaign Pages aren't available for this account."}</Notice>
      </Shell>
    );
  }
  // Back from the payment page: confirm the pending extra page with its gateway before counting slots.
  if (searchParams.notice === "bought") await confirmCampaignCreditCheckoutsFor(owner.key).catch(() => undefined);
  const usage = await campaignUsage(owner);
  const planName = planLabel(owner.planCode) || owner.planCode;
  const planNote = audience === "business" ? `Your workspace's ${planName} plan sets this limit.` : `Your ${planName} plan sets this limit.`;
  if (!usage.plan.available) {
    const r = refusal("no_feature");
    return (
      <Shell title="Campaign Pages" subtitle={subtitle}>
        <Notice tone="info">
          <p className="font-semibold text-indigo">{r.message}</p>
          <p className="mt-1">{planNote}</p>
          <Link href={upgradeHref(audience)} className="mt-3 inline-block rounded-xl bg-violet px-4 py-2 text-sm font-bold text-white">
            See plans
          </Link>
        </Notice>
      </Shell>
    );
  }

  const filter = listFilter(searchParams.status);
  const q = typeof searchParams.q === "string" ? searchParams.q : "";
  const rows = await listCampaignPages(owner, { filter, q });
  const [baseOffer, messages, wording] = await Promise.all([extraPageOffer(owner), getCampaignPageMessages(), getWording()]);
  const buyer = baseOffer ? await extraPageBuyerPrice(baseOffer.priceCents, session.id) : null;
  const offer = baseOffer && buyer ? { ...baseOffer, priceLabel: buyer.priceLabel, totalCents: buyer.totalCents, estimate: buyer.estimate } : null;
  const atLimit = usage.used >= usage.max;
  const canEnd = campaignRoleAllows(owner.role, "end");
  const notice = typeof searchParams.notice === "string" ? searchParams.notice : "";
  const error = typeof searchParams.error === "string" ? searchParams.error : "";
  const filterHref = (f: ListFilter) => {
    const params = new URLSearchParams();
    if (f !== "all") params.set("status", f);
    if (q) params.set("q", q);
    const s = params.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <Shell
      title="Campaign Pages"
      subtitle={subtitle}
      action={
        <div className="text-right">
          <Link href={`${base}/new`} className="inline-flex items-center gap-2 rounded-xl bg-violet px-5 py-3 text-sm font-bold text-white shadow-sm hover:opacity-95">
            <IconPlus size={16} /> Create campaign page
          </Link>
          <p className="mt-2 text-sm font-semibold text-indigo">
            {renderCampaignMessage(messages.usageLine, { used: usage.used, max: usage.max })}
            {usage.extraInUse ? ` · ${usage.extraInUse} extra` : ""}
          </p>
          <p className="text-xs text-[#8A93A8]">{planNote}</p>
        </div>
      }
    >
      {notice === "archived" ? <Notice tone="ok">Page archived.</Notice> : null}
      {notice === "ended" ? <Notice tone="ok">Page ended. Its slot is free again.</Notice> : null}
      {notice === "submitted" ? <Notice tone="ok">{renderCampaignMessage(messages.submittedNotice, { minutes: settings.reviewTargetMinutes })}</Notice> : null}
      {notice === "changes" ? <Notice tone="ok">Changes sent for approval. Visitors keep seeing the approved version until the changes are approved.</Notice> : null}
      {notice === "paused" ? <Notice tone="ok">Page paused. Visitors see that the campaign is paused.</Notice> : null}
      {notice === "resumed" ? <Notice tone="ok">Page resumed.</Notice> : null}
      {notice === "bought" ? (
        <Notice tone="ok">Payment received. Your extra page is ready to use: create or schedule a page and it goes up even at your plan&apos;s limit.</Notice>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {usage.creditsAvailable > 0 ? (
        <Notice tone="info">
          <span className="text-indigo">{renderCampaignMessage(messages.creditsReady, { credits: usage.creditsAvailable, max: usage.max })}</span>
        </Notice>
      ) : offer && atLimit ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E0D7FF] bg-[#F8F5FF] px-5 py-4">
          <div className="text-sm text-[#4E5872]">
            <p className="font-bold text-indigo">{renderCampaignMessage(messages.offerHeading, { max: usage.max })}</p>
            <p className="mt-1">
              {renderCampaignMessage(messages.offerBody, { price: offer.priceLabel, days: offer.maxRunDays, drafts: offer.aiCopy, images: offer.aiImages })}
            </p>
            <PriceNotes wording={wording} totalCents={offer.totalCents} estimate={offer.estimate} />
          </div>
          <form action={actionBuyCampaignPage}>
            <input type="hidden" name="audience" value={audience} />
            <button type="submit" className="rounded-xl bg-violet px-5 py-3 text-sm font-bold text-white shadow-sm hover:opacity-95">
              {renderCampaignMessage(messages.offerButton, { price: offer.priceLabel })}
            </button>
          </form>
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <nav className="flex flex-wrap gap-2" aria-label="Filter by status">
          {(Object.keys(FILTER_LABELS) as ListFilter[]).map((f) => (
            <Link
              key={f}
              href={filterHref(f)}
              aria-current={filter === f ? "page" : undefined}
              className={`rounded-xl border px-4 py-2 text-sm font-semibold ${filter === f ? "border-[#E0D7FF] bg-[#F1ECFF] text-violet" : "border-[#E6ECF7] bg-white text-indigo hover:bg-[#F7F8FC]"}`}
            >
              {FILTER_LABELS[f]}
            </Link>
          ))}
        </nav>
        <form action={base} className="relative w-full max-w-xs" role="search">
          {filter !== "all" ? <input type="hidden" name="status" value={filter} /> : null}
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8A93A8]">
            <IconSearch size={16} />
          </span>
          <label htmlFor="cp-search" className="sr-only">
            Search campaign pages
          </label>
          <input id="cp-search" name="q" defaultValue={q} placeholder="Search campaign pages" className="w-full rounded-xl border border-[#E6ECF7] bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-violet" />
        </form>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#DCE2EF] bg-white px-6 py-12 text-center">
          <p className="text-lg font-bold text-indigo">{q || filter !== "all" ? "No pages match." : "No campaign pages yet."}</p>
          <p className="mt-1 text-sm text-[#4E5872]">{q || filter !== "all" ? "Try another filter or search." : "Create a page for a product, an event or to invite partners."}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#E6ECF7] bg-white">
          <table className="w-full min-w-[52rem] text-left text-sm">
            <thead className="border-b border-[#EEF0F8] text-[#4E5872]">
              <tr>
                <th className="px-5 py-3 font-bold">Campaign page</th>
                <th className="px-3 py-3 font-bold">Status</th>
                <th className="px-3 py-3 font-bold">Start date</th>
                <th className="px-3 py-3 font-bold">End date</th>
                <th className="px-3 py-3 text-right font-bold">Visits</th>
                <th className="px-3 py-3 text-right font-bold">Action clicks</th>
                <th className="px-5 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const status = STATUS[row.status] ?? STATUS.draft;
                const counted = row.status === "live" || row.status === "ended" || row.status === "paused";
                return (
                  <tr key={row.id} className="border-b border-[#F1F3F9] last:border-0">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg bg-[#F1F3F9]">
                          {row.assetId ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={assetUrl(row.assetId)} alt="" className="h-full w-full object-cover" />
                          ) : null}
                        </div>
                        <div className="min-w-0">
                          <Link href={`${base}/${row.id}`} className="block truncate font-bold text-indigo hover:text-violet">
                            {row.name}
                          </Link>
                          <span className="flex items-center gap-1 text-xs text-[#4E5872]">
                            {campaignShortLabel(row.code)}
                            <CopyLinkButton text={`https://inflr.me/p/${row.code}`} label={`Copy link for ${row.name}`} />
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <StatusPill tone={status.tone}>{status.text}</StatusPill>
                      {row.changes === "in_review" ? (
                        <span className="mt-1 block text-xs font-semibold text-[#7A4B00]">Changes in review</span>
                      ) : row.changes === "unsent" ? (
                        <span className="mt-1 block text-xs font-semibold text-[#7A4B00]">Changes not sent for approval</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-3 text-indigo">{formatDate(row.startDate)}</td>
                    <td className="px-3 py-3 text-indigo">{formatDate(row.endDate)}</td>
                    <td className="px-3 py-3 text-right text-indigo">{counted ? row.visits : "–"}</td>
                    <td className="px-3 py-3 text-right text-indigo">{counted ? row.clicks : "–"}</td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-2">
                        <Link href={`${base}/${row.id}`} className="rounded-lg border border-[#E6ECF7] px-3 py-1.5 text-xs font-bold text-indigo hover:bg-[#F7F8FC]">
                          {row.status === "draft" ? "Edit" : "Open"}
                        </Link>
                        {row.status !== "draft" ? (
                          <Link href={`${base}/${row.id}/analytics`} className="rounded-lg border border-[#E6ECF7] px-3 py-1.5 text-xs font-bold text-indigo hover:bg-[#F7F8FC]">
                            Stats
                          </Link>
                        ) : null}
                        {canEnd && (row.status === "scheduled" || row.status === "live") ? (
                          <form action={actionPauseCampaignPage}>
                            <input type="hidden" name="audience" value={audience} />
                            <input type="hidden" name="pageId" value={row.id} />
                            <button className="rounded-lg border border-[#E6ECF7] px-3 py-1.5 text-xs font-bold text-indigo hover:bg-[#F7F8FC]">Pause</button>
                          </form>
                        ) : null}
                        {canEnd && row.status === "paused" ? (
                          <form action={actionResumeCampaignPage}>
                            <input type="hidden" name="audience" value={audience} />
                            <input type="hidden" name="pageId" value={row.id} />
                            <button className="rounded-lg border border-[#E6ECF7] px-3 py-1.5 text-xs font-bold text-indigo hover:bg-[#F7F8FC]">Resume</button>
                          </form>
                        ) : null}
                        {canEnd && (row.status === "scheduled" || row.status === "live" || row.status === "paused") ? (
                          <form action={actionEndCampaignPage}>
                            <input type="hidden" name="audience" value={audience} />
                            <input type="hidden" name="pageId" value={row.id} />
                            <button className="rounded-lg border border-[#E6ECF7] px-3 py-1.5 text-xs font-bold text-[#B42318] hover:bg-[#FFF5F6]">End</button>
                          </form>
                        ) : null}
                        {row.status === "draft" || row.status === "ended" ? (
                          <form action={actionArchiveCampaignPage}>
                            <input type="hidden" name="audience" value={audience} />
                            <input type="hidden" name="pageId" value={row.id} />
                            <button className="rounded-lg border border-[#E6ECF7] px-3 py-1.5 text-xs font-bold text-[#4E5872] hover:bg-[#F7F8FC]">Archive</button>
                          </form>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}

export async function CampaignEditorScreen({
  audience,
  pageId,
  searchParams,
}: {
  audience: CampaignAudience;
  pageId: string | null;
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const settings = await getCampaignPageSettings();
  if (!settings.enabled) notFound();
  const base = campaignBasePath(audience);
  const { session, owner } = await loadOwner(audience);
  if (!owner) notFound();
  const usage = await campaignUsage(owner);
  if (!usage.plan.available) redirect(base);
  const page = pageId ? await getOwnedCampaignPage(owner, pageId) : null;
  if (pageId && !page) notFound();
  if (page?.status === "archived") notFound();
  const { name: ownerName, imageUrl: ownerImageUrl, branding } = await ownerIdentity(owner, session.name || "Your name");
  const ai = await campaignAiAllowance(owner);
  const owned = await listOwnerAssets(owner.key);
  // An AI image can be deleted (the X) unless a page uses it.
  const inUse = await assetsInUse(owned.map((asset) => asset.id));
  const recent = owned.map((asset) => ({ id: asset.id, url: assetUrl(asset.id), ai: asset.source === "ai" && !inUse.has(asset.id) && !asset.publicPath }));
  const readOnlyReason =
    page?.status === "in_review"
      ? refusal("in_review").message
      : page?.status === "ended"
        ? refusal("ended").message
        : undefined;
  const rejection = page?.lastRejection && typeof page.lastRejection === "object" && Array.isArray((page.lastRejection as { reasons?: unknown }).reasons)
    ? ((page.lastRejection as { reasons: unknown[] }).reasons.map(String))
    : undefined;
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <Link href={base} className="text-sm font-semibold text-violet hover:underline">
        ‹ Campaign Pages
      </Link>
      <h1 className="mb-6 mt-1 text-3xl font-extrabold text-indigo">{page ? page.content.name || "Campaign page" : "Create campaign page"}</h1>
      <CampaignEditor
        audience={audience}
        basePath={base}
        pageId={page?.id ?? null}
        code={page?.code ?? ""}
        codeLocked={Boolean(page && (page.status !== "draft" || page.submittedAt))}
        timeZone={page?.editTimeZone ?? "UTC"}
        status={page?.status ?? "draft"}
        approved={page?.approved ?? false}
        changes={page?.changes ?? "none"}
        ownerName={ownerName}
        ownerImageUrl={ownerImageUrl}
        branding={branding}
        initial={page?.content ?? EMPTY_CONTENT}
        recentImages={recent}
        retentionDays={settings.imageRetentionDays}
        readOnlyReason={readOnlyReason}
        lastRejection={rejection}
        justSaved={searchParams.saved === "1"}
        reviewTargetMinutes={settings.reviewTargetMinutes}
        messages={await getCampaignPageMessages()}
        submitError={typeof searchParams.submit_error === "string" ? searchParams.submit_error : undefined}
        ai={{ copyLeft: ai.copy.left, imageLeft: ai.image.left, copyOn: ai.copy.planLimit + ai.copy.extraLeft > 0, imageOn: ai.image.planLimit + ai.image.extraLeft > 0 }}
        canSubmit={campaignRoleAllows(owner.role, "submit") && (!page || ["draft", "scheduled", "live", "paused"].includes(page.status)) && !page?.takenDownAt}
      />
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl border border-[#E6ECF7] bg-white px-5 py-4">
      <p className="text-xs font-bold uppercase tracking-wide text-[#8A93A8]">{label}</p>
      <p className="mt-1 text-3xl font-extrabold text-indigo">{value}</p>
      {note ? <p className="mt-1 text-xs text-[#8A93A8]">{note}</p> : null}
    </div>
  );
}

function BreakdownTable({ title, rows, empty, column }: { title: string; rows: AnalyticsRow[]; empty: string; column: string }) {
  const max = Math.max(1, ...rows.map((row) => row.visits));
  return (
    <section className="rounded-2xl border border-[#E6ECF7] bg-white p-5">
      <h2 className="text-lg font-bold text-indigo">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-[#8A93A8]">{empty}</p>
      ) : (
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-xs text-[#8A93A8]">
            <tr>
              <th className="py-2 font-semibold">{column}</th>
              <th className="py-2 text-right font-semibold">Visits</th>
              <th className="py-2 text-right font-semibold">Clicks</th>
              <th className="py-2 text-right font-semibold">Click rate</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key || "direct"} className="border-t border-[#F1F3F9]">
                <td className="py-2.5 pr-3">
                  <p className="font-semibold text-indigo">{row.label}</p>
                  <div className="mt-1 h-1.5 rounded-full bg-[#F1F3F9]">
                    <div className="h-1.5 rounded-full bg-violet" style={{ width: `${Math.round((row.visits / max) * 100)}%` }} />
                  </div>
                </td>
                <td className="py-2.5 text-right text-indigo">{row.visits}</td>
                <td className="py-2.5 text-right text-indigo">{row.clicks}</td>
                <td className="py-2.5 text-right text-indigo">{row.visits ? `${Math.round((row.clicks / row.visits) * 1000) / 10}%` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** One page's visits and button clicks: by day, by source and by shared link, plus the links themselves. */
export async function CampaignAnalyticsScreen({
  audience,
  pageId,
  searchParams,
}: {
  audience: CampaignAudience;
  pageId: string;
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const settings = await getCampaignPageSettings();
  if (!settings.enabled) notFound();
  const base = campaignBasePath(audience);
  const { owner } = await loadOwner(audience);
  if (!owner) redirect(base);
  const page = await getOwnedCampaignPage(owner, pageId);
  if (!page) notFound();
  const [stats, links] = await Promise.all([campaignAnalytics(page.id, 30), listPlacements(page.id)]);
  const canEditLinks = campaignRoleAllows(owner.role, "draft");
  const notice = typeof searchParams.notice === "string" ? searchParams.notice : "";
  const error = typeof searchParams.error === "string" ? searchParams.error : "";
  const peak = Math.max(1, ...stats.series.map((row) => row.visits));
  const title = page.content.name || page.code;

  return (
    <Shell
      title={title}
      subtitle="Visits and button clicks for the last 30 days. Crawlers and link previews aren't counted, and each person counts once a day."
      action={
        <div className="flex gap-2">
          <Link href={base} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-[#4E5872] hover:bg-white">
            Back to list
          </Link>
          <Link href={`${base}/${page.id}`} className="rounded-xl border border-[#C9CFE0] bg-white px-4 py-2.5 text-sm font-bold text-indigo hover:bg-[#F7F8FC]">
            Open page
          </Link>
        </div>
      }
    >
      {notice === "link_added" ? <Notice tone="ok">Link added. Share it where you named it so its visits show up here.</Notice> : null}
      {notice === "link_removed" ? <Notice tone="ok">Link removed from the list. Its visits stay in the report, and the link still opens your page.</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Visits" value={String(stats.range.visits)} note={`${stats.allTime.visits} since the page went live`} />
        <Stat label="Button clicks" value={String(stats.range.clicks)} note={`${stats.allTime.clicks} since the page went live`} />
        <Stat label="Click rate" value={stats.range.visits ? `${stats.range.rate}%` : "–"} note="Clicks for every 100 visits" />
      </div>

      <section className="mt-6 rounded-2xl border border-[#E6ECF7] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-indigo">Visits by day</h2>
          <p className="text-xs text-[#8A93A8]">
            <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#C9BDFB] align-middle" /> Visits
            <span className="ml-3 mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-violet align-middle" /> Button clicks
          </p>
        </div>
        <div className="mt-4 flex h-40 items-end gap-1" role="img" aria-label={`Visits per day for the last 30 days, ${stats.range.visits} in all`}>
          {stats.series.map((row) => (
            <div key={row.day} className="relative flex h-full flex-1 items-end" title={`${row.day}: ${row.visits} visits, ${row.clicks} clicks`}>
              <div className="w-full rounded-t bg-[#C9BDFB]" style={{ height: `${(row.visits / peak) * 100}%` }} />
              <div className="absolute bottom-0 left-1/4 w-1/2 rounded-t bg-violet" style={{ height: `${(row.clicks / peak) * 100}%` }} />
            </div>
          ))}
        </div>
        <div className="mt-2 flex justify-between text-xs text-[#8A93A8]">
          <span>{formatDate(stats.series[0]?.day ?? "")}</span>
          <span>{formatDate(stats.series[stats.series.length - 1]?.day ?? "")}</span>
        </div>
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <BreakdownTable column="Source" title="Where visitors came from" rows={stats.bySource} empty="No visits yet. Share your page link to see where people come from." />
        <BreakdownTable column="Link" title="By shared link" rows={stats.byPlacement} empty="No visits yet." />
      </div>

      <section id="links" className="mt-6 rounded-2xl border border-[#E6ECF7] bg-white p-5">
        <h2 className="text-lg font-bold text-indigo">Links to share</h2>
        <p className="mt-1 text-sm text-[#4E5872]">Make one link for each place you share the page, so you can see which one brings visitors.</p>
        <ul className="mt-4 divide-y divide-[#F1F3F9]">
          <li className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-semibold text-indigo">Main page link</p>
              <p className="text-sm text-[#4E5872]">
                {campaignShortLabel(page.code)} <CopyLinkButton text={campaignShortUrl(page.code)} label="Copy main page link" />
              </p>
            </div>
            <a href={`/api/campaign-qr/${page.id}?download=1`} className="rounded-lg border border-[#E6ECF7] px-3 py-1.5 text-xs font-bold text-indigo hover:bg-[#F7F8FC]">
              Download QR code
            </a>
          </li>
          {links.map((link) => (
            <li key={link.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-semibold text-indigo">
                  {link.name} <span className="ml-1 rounded-full bg-[#F1F3F9] px-2 py-0.5 text-xs font-semibold text-[#4E5872]">{sourceLabel(link.source)}</span>
                </p>
                <p className="text-sm text-[#4E5872]">
                  {campaignShortLabel(page.code)}/{link.code} <CopyLinkButton text={campaignShortUrl(page.code, link.code)} label={`Copy link for ${link.name}`} />
                </p>
              </div>
              <div className="flex gap-2">
                <a href={`/api/campaign-qr/${page.id}?link=${link.id}&download=1`} className="rounded-lg border border-[#E6ECF7] px-3 py-1.5 text-xs font-bold text-indigo hover:bg-[#F7F8FC]">
                  Download QR code
                </a>
                {canEditLinks ? (
                  <form action={actionRemoveCampaignLink}>
                    <input type="hidden" name="audience" value={audience} />
                    <input type="hidden" name="pageId" value={page.id} />
                    <input type="hidden" name="placementId" value={link.id} />
                    <button className="rounded-lg border border-[#E6ECF7] px-3 py-1.5 text-xs font-bold text-[#B42318] hover:bg-[#FFF5F6]">Remove</button>
                  </form>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        {canEditLinks && links.length < MAX_PLACEMENTS ? (
          <form action={actionAddCampaignLink} className="mt-4 flex flex-wrap items-end gap-3 border-t border-[#F1F3F9] pt-4">
            <input type="hidden" name="audience" value={audience} />
            <input type="hidden" name="pageId" value={page.id} />
            <div className="min-w-[14rem] flex-1">
              <label htmlFor="cp-link-name" className="mb-1 block text-sm font-bold text-indigo">
                Where you&apos;ll share it
              </label>
              <input id="cp-link-name" name="name" maxLength={60} required placeholder="Instagram bio" className="w-full rounded-xl border border-[#DCE2EF] px-3 py-2.5 text-sm outline-none focus:border-violet" />
            </div>
            <div>
              <label htmlFor="cp-link-source" className="mb-1 block text-sm font-bold text-indigo">
                Channel
              </label>
              <select id="cp-link-source" name="source" defaultValue="instagram" className="rounded-xl border border-[#DCE2EF] px-3 py-2.5 text-sm">
                {PLACEMENT_SOURCES.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="rounded-xl bg-violet px-5 py-2.5 text-sm font-bold text-white hover:opacity-95">
              Add link
            </button>
          </form>
        ) : null}
      </section>
    </Shell>
  );
}
