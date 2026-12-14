import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { StatusPill } from "@/components/dashboard-ui";
import { IconPlus, IconSearch } from "@/components/icons";
import { actionArchiveCampaignPage, actionBuyCampaignPage, actionEndCampaignPage, actionPauseCampaignPage, actionResumeCampaignPage } from "@/components/campaign-pages/actions";
import { CopyLinkButton } from "@/components/campaign-pages/copy-link";
import { CampaignEditor } from "@/components/campaign-pages/editor";
import { getAccountSession } from "@/lib/accounts";
import { getCampaignPageSettings } from "@/lib/campaign-pages/settings";
import { campaignAiAllowance } from "@/lib/campaign-pages/ai";
import { campaignRoleAllows, refusal } from "@/lib/campaign-pages/capacity";
import { EMPTY_CONTENT } from "@/lib/campaign-pages/content";
import { listOwnerAssets, assetUrl } from "@/lib/campaign-pages/media";
import { extraPageOffer } from "@/lib/campaign-pages/purchase";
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

async function ownerDisplayName(owner: CampaignOwner, fallback: string) {
  if (owner.workspaceId) {
    const ws = await prisma.businessWorkspace.findUnique({ where: { id: owner.workspaceId }, select: { name: true } });
    return ws?.name || fallback;
  }
  const creator = owner.creatorUserId
    ? await prisma.creator.findUnique({ where: { userId: owner.creatorUserId }, select: { displayName: true } })
    : null;
  return creator?.displayName || fallback;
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
  const { owner } = await loadOwner(audience);
  const subtitle = "Build landing pages, share tracked links and see what works.";
  if (!owner) {
    return (
      <Shell title="Campaign Pages" subtitle={subtitle}>
        <Notice tone="info">{audience === "business" ? "Set up your company workspace to use Campaign Pages." : "Campaign Pages aren't available for this account."}</Notice>
      </Shell>
    );
  }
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
  const offer = await extraPageOffer(owner);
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
            {usage.used} of {usage.max} live or scheduled
            {usage.extraInUse ? ` · ${usage.extraInUse} extra` : ""}
          </p>
          <p className="text-xs text-[#8A93A8]">{planNote}</p>
        </div>
      }
    >
      {notice === "archived" ? <Notice tone="ok">Page archived.</Notice> : null}
      {notice === "ended" ? <Notice tone="ok">Page ended. Its slot is free again.</Notice> : null}
      {notice === "submitted" ? <Notice tone="ok">Sent for review. It usually takes about {settings.reviewTargetMinutes} minutes; the page goes up on its start date once approved.</Notice> : null}
      {notice === "changes" ? <Notice tone="ok">Changes sent for review. The approved version stays up until they&apos;re approved.</Notice> : null}
      {notice === "paused" ? <Notice tone="ok">Page paused. Visitors see that the campaign is paused.</Notice> : null}
      {notice === "resumed" ? <Notice tone="ok">Page resumed.</Notice> : null}
      {notice === "bought" ? (
        <Notice tone="ok">Payment received. Your extra page is ready to use: create or schedule a page and it goes up even at your plan&apos;s limit.</Notice>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {usage.creditsAvailable > 0 ? (
        <Notice tone="info">
          <span className="font-semibold text-indigo">
            {usage.creditsAvailable === 1 ? "1 extra page" : `${usage.creditsAvailable} extra pages`} ready to use.
          </span>{" "}
          It&apos;s used when you schedule a page after your plan&apos;s {usage.max} {usage.max === 1 ? "page is" : "pages are"} taken.
        </Notice>
      ) : offer && atLimit ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E0D7FF] bg-[#F8F5FF] px-5 py-4">
          <div className="text-sm text-[#4E5872]">
            <p className="font-bold text-indigo">
              {usage.max === 1 ? "You're using the campaign page on your plan." : `You're using all ${usage.max} campaign pages on your plan.`}
            </p>
            <p className="mt-1">
              Add one more page for {offer.priceLabel}. It can run up to {offer.maxRunDays} days
              {offer.aiCopy || offer.aiImages ? ` and comes with ${offer.aiCopy} AI drafts and ${offer.aiImages} AI images` : ""}. If review turns it down, you keep the page to use again.
            </p>
          </div>
          <form action={actionBuyCampaignPage}>
            <input type="hidden" name="audience" value={audience} />
            <button type="submit" className="rounded-xl bg-violet px-5 py-3 text-sm font-bold text-white shadow-sm hover:opacity-95">
              Buy an extra page · {offer.priceLabel}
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
  const ownerName = await ownerDisplayName(owner, session.name || "Your name");
  const ai = await campaignAiAllowance(owner);
  const recent = (await listOwnerAssets(owner.key)).map((asset) => ({ id: asset.id, url: assetUrl(asset.id) }));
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
        timeZone={page?.timeZone ?? "UTC"}
        status={page?.status ?? "draft"}
        ownerName={ownerName}
        initial={page?.content ?? EMPTY_CONTENT}
        recentImages={recent}
        retentionDays={settings.imageRetentionDays}
        readOnlyReason={readOnlyReason}
        lastRejection={rejection}
        justSaved={searchParams.saved === "1"}
        reviewTargetMinutes={settings.reviewTargetMinutes}
        submitError={typeof searchParams.submit_error === "string" ? searchParams.submit_error : undefined}
        ai={{ copyLeft: ai.copy.left, imageLeft: ai.image.left, copyOn: ai.copy.planLimit + ai.copy.extraLeft > 0, imageOn: ai.image.planLimit + ai.image.extraLeft > 0 }}
        canSubmit={campaignRoleAllows(owner.role, "submit") && (!page || ["draft", "scheduled", "live", "paused"].includes(page.status)) && !page?.takenDownAt}
      />
    </div>
  );
}
