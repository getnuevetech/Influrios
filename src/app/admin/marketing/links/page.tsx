import Link from "next/link";
import { requireAnyAdminModule } from "@/app/admin/guard";
import { ReferralSignupsPanel } from "@/app/admin/referrals/referral-signups";
import { actionArchiveTrackedLink, actionCreateTrackedLink, actionDeleteChannel, actionDeleteTrackedLink, actionSaveChannel } from "@/app/admin/marketing/links/actions";
import { CopyTextButton } from "@/components/copy-text-button";
import { canAccessModule, hasPermission } from "@/lib/admin-auth";
import { appOrigin } from "@/lib/marketing/store";
import { channelLabel, percent, shortPath, trackedPath, trafficPage, trafficRows, TRAFFIC_PAGES, type TrafficPage } from "@/lib/marketing/traffic";
import { listLandingPages } from "@/lib/marketing/landing-pages";
import { landingType } from "@/lib/marketing/landing-types";
import { listChannels, listTrackedLinks, trafficCounts } from "@/lib/marketing/traffic-store";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Tracked links" };

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";
const label = "block text-sm font-semibold text-indigo";

export default async function AdminTrackedLinksPage({
  searchParams,
}: {
  searchParams: Promise<{ created?: string; error?: string; done?: string; saved?: string; deleted?: string; show?: string; referrals?: string }>;
}) {
  const session = await requireAnyAdminModule(["marketing", "referrals"]);
  const canEdit = hasPermission(session, "marketing.edit");
  const params = await searchParams;
  if (!canAccessModule(session, "marketing")) {
    return (
      <div className="max-w-6xl space-y-6">
        <h1 className="font-display text-2xl font-bold text-indigo">Tracked links</h1>
        <ReferralSignupsPanel session={session} saved={params.referrals === "saved"} />
      </div>
    );
  }
  const showArchived = params.show === "archived";
  const origin = appOrigin();
  const [channels, links, landingPages] = await Promise.all([listChannels(), listTrackedLinks({ archived: showArchived }), listLandingPages()]);
  const oldest = links.reduce((min, link) => (link.createdAt < min ? link.createdAt : min), new Date());
  const range = { start: oldest, endExclusive: new Date(Date.now() + 86_400_000) };
  // A link counts the visits of its own page: the built-in page, or the admin-made page it opens.
  const pageIds = [...new Set(links.map((link) => link.landingPageId))];
  const rowsByPage = new Map(
    await Promise.all(pageIds.map(async (id) => [id, trafficRows(await trafficCounts(range, undefined, id), { byCampaign: true })] as const)),
  );
  const statsFor = (landingPageId: string, page: string, source: string, campaign: string) =>
    rowsByPage.get(landingPageId)?.find((row) => row.page === page && row.source === source && row.campaign === campaign);
  const landingById = new Map(landingPages.map((page) => [page.id, page]));
  const activeChannels = channels.filter((channel) => channel.active);

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Tracked links</h1>
        <p className="mt-1 text-sm text-muted">
          Make one link per landing page and channel, so you can see which channel brings visitors and signups. Each link opens the same page;
          only its tags differ. Numbers are in <Link href="/admin/marketing/traffic" className="text-violet underline">Traffic</Link>.
        </p>
      </div>
      {params.created ? (
        <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Link made: {origin}{shortPath(params.created)}</p>
      ) : null}
      {params.saved ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Channel saved: {params.saved}</p> : null}
      {params.deleted ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Channel deleted: {params.deleted}</p> : null}
      {params.done ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Link {params.done}.</p> : null}
      {params.error ? <p className="rounded-xl bg-[#FDECEC] px-3 py-2 text-sm font-semibold text-[#B42318]">{params.error}</p> : null}

      {canEdit ? (
        <section className="card-surface p-5">
          <h2 className="font-semibold text-indigo">New link</h2>
          <form action={actionCreateTrackedLink} className="mt-3 grid gap-3 md:grid-cols-5">
            <label className={label}>
              Page
              <select name="page" className={input} required defaultValue="business">
                {TRAFFIC_PAGES.map((page) => (
                  <option key={page.key} value={page.key}>
                    {page.label} ({page.path})
                  </option>
                ))}
                {landingPages
                  .filter((page) => page.status !== "off")
                  .map((page) => (
                    <option key={page.id} value={`lp:${page.id}`}>
                      {page.name} (/{page.slug}){page.status === "draft" ? " · draft" : ""}
                    </option>
                  ))}
              </select>
            </label>
            <label className={label}>
              Channel
              <select name="channel" className={input} required>
                {activeChannels.map((channel) => (
                  <option key={channel.key} value={channel.key}>
                    {channel.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              Campaign <span className="font-normal text-muted">(optional)</span>
              <input name="campaign" className={input} placeholder="dec-launch" maxLength={80} />
            </label>
            <label className={label}>
              Short link <span className="font-normal text-muted">(optional)</span>
              <input name="code" className={input} placeholder="brief-ig" maxLength={40} />
            </label>
            <label className={label}>
              Note <span className="font-normal text-muted">(optional)</span>
              <input name="label" className={input} placeholder="Bio link" maxLength={80} />
            </label>
            <div className="md:col-span-5">
              <button type="submit" className="btn-primary">Make link</button>
              <p className="mt-1 text-xs text-muted">
                Leave the short link empty for a random one. Short links live at {origin}/go/…, so they never take an inflr.me Card name.
              </p>
            </div>
          </form>
        </section>
      ) : null}

      <section className="card-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-indigo">{showArchived ? "Archived links" : "Links"}</h2>
          <Link href={showArchived ? "/admin/marketing/links" : "/admin/marketing/links?show=archived"} className="text-sm text-violet underline">
            {showArchived ? "Show live links" : "Show archived links"}
          </Link>
        </div>
        {links.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-2 pr-3">Page</th>
                  <th className="py-2 pr-3">Channel</th>
                  <th className="py-2 pr-3">Campaign</th>
                  <th className="py-2 pr-3">Links to post</th>
                  <th className="py-2 pr-3 text-right">Short opens</th>
                  <th className="py-2 pr-3 text-right">Visits</th>
                  <th className="py-2 pr-3 text-right">Saved</th>
                  <th className="py-2 pr-3 text-right">Signups</th>
                  <th className="py-2 pr-3 text-right">Conversion</th>
                  {canEdit ? <th className="py-2" /> : null}
                </tr>
              </thead>
              <tbody>
                {links.map((link) => {
                  const page = trafficPage(link.page);
                  const landing = link.landingPageId ? landingById.get(link.landingPageId) : undefined;
                  const path = landing ? `/${landing.slug}` : undefined;
                  const full = `${origin}${trackedPath({ page: link.page as TrafficPage, source: link.channelKey, medium: link.medium, campaign: link.campaign, path })}`;
                  const short = `${origin}${shortPath(link.code)}`;
                  const stats = statsFor(link.landingPageId, link.page, link.channelKey, link.campaign);
                  return (
                    <tr key={link.id} className="border-t border-border align-top">
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-indigo">{landing ? landing.name : link.landingPageId ? "Deleted page" : page?.label ?? link.page}</div>
                        <div className="text-xs text-muted">{landing ? `/${landing.slug} · ${landingType(landing.type)?.label ?? ""}` : page?.path}</div>
                      </td>
                      <td className="py-3 pr-3">{channelLabel(link.channelKey, channels)}</td>
                      <td className="py-3 pr-3">
                        {link.campaign || <span className="text-muted">None</span>}
                        {link.label ? <div className="text-xs text-muted">{link.label}</div> : null}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="rounded bg-[#F4F6FB] px-2 py-1 text-xs">{short}</code>
                          <CopyTextButton value={short} label="Copy short" />
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <code className="max-w-[340px] truncate rounded bg-[#F4F6FB] px-2 py-1 text-xs" title={full}>
                            {full}
                          </code>
                          <CopyTextButton value={full} label="Copy full" />
                        </div>
                      </td>
                      <td className="py-3 pr-3 text-right">{link.clicks}</td>
                      <td className="py-3 pr-3 text-right font-semibold">{stats?.visits ?? 0}</td>
                      <td className="py-3 pr-3 text-right">{stats?.saved ?? 0}</td>
                      <td className="py-3 pr-3 text-right font-semibold">{stats?.signups ?? 0}</td>
                      <td className="py-3 pr-3 text-right">{percent(stats?.signups ?? 0, stats?.visits ?? 0)}</td>
                      {canEdit ? (
                        <td className="py-3">
                          <form action={actionArchiveTrackedLink}>
                            <input type="hidden" name="id" value={link.id} />
                            <input type="hidden" name="archived" value={showArchived ? "0" : "1"} />
                            <button type="submit" className="text-sm text-violet underline">
                              {showArchived ? "Restore" : "Archive"}
                            </button>
                          </form>
                          <form action={actionDeleteTrackedLink} className="mt-2 flex items-center gap-1 text-xs">
                            <input type="hidden" name="id" value={link.id} />
                            <input type="hidden" name="archived" value={showArchived ? "1" : "0"} />
                            <input name="confirm" placeholder="delete" aria-label="Type delete to confirm" className="w-16 rounded border border-border px-1" />
                            <button type="submit" className="text-[#B42318] underline">Delete</button>
                          </form>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">
              Visits, saved and signups count since the link was made, for its page, channel and campaign. An archived or deleted short link opens the home page. Deleting a link keeps the visits it brought in Traffic.
            </p>
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted">{showArchived ? "No archived links." : "No links yet. Make one above."}</p>
        )}
      </section>

      <section className="card-surface p-5" id="channels">
        <h2 className="font-semibold text-indigo">Channels</h2>
        <p className="mt-1 text-sm text-muted">
          The key goes on links as utm_source. When someone shares a plain link, a visit from one of the listed sites still counts for that
          channel. Hidden channels keep their numbers. To delete one, type delete beside it; a channel with live links stays until they are archived or deleted.
        </p>
        <div className="mt-3 space-y-2">
          {channels.map((channel) => (
            <div key={channel.key} className="flex flex-wrap items-end gap-2 border-t border-border pt-2">
            <form action={actionSaveChannel} className="grid flex-1 items-end gap-2 md:grid-cols-[110px_1fr_110px_2fr_70px_80px_auto]">
              <input type="hidden" name="mode" value="update" />
              <input type="hidden" name="key" value={channel.key} />
              <div className="text-sm">
                <div className="text-xs text-muted">Key</div>
                <code>{channel.key}</code>
              </div>
              <label className="text-xs text-muted">
                Name
                <input name="label" defaultValue={channel.label} className={input} disabled={!canEdit} />
              </label>
              <label className="text-xs text-muted">
                Medium
                <input name="medium" defaultValue={channel.medium} className={input} disabled={!canEdit} />
              </label>
              <label className="text-xs text-muted">
                Referring sites
                <input name="domains" defaultValue={channel.domains.join(", ")} className={input} disabled={!canEdit} />
              </label>
              <label className="text-xs text-muted">
                Order
                <input name="sortOrder" type="number" defaultValue={channel.sortOrder} className={input} disabled={!canEdit} />
              </label>
              <label className="flex items-center gap-2 pb-2 text-sm text-indigo">
                <input type="checkbox" name="active" defaultChecked={channel.active} disabled={!canEdit} /> Shown
              </label>
              {canEdit ? (
                <button type="submit" className="btn-secondary">Save</button>
              ) : (
                <span />
              )}
            </form>
            {canEdit ? (
              <form action={actionDeleteChannel} className="flex items-center gap-1 pb-2 text-xs">
                <input type="hidden" name="key" value={channel.key} />
                <input name="confirm" placeholder="delete" aria-label="Type delete to confirm" className="w-16 rounded border border-border px-1" />
                <button type="submit" className="text-[#B42318] underline">Delete</button>
              </form>
            ) : null}
            </div>
          ))}
        </div>
        {canEdit ? (
          <form action={actionSaveChannel} className="mt-4 grid items-end gap-2 rounded-xl bg-[#F7F8FC] p-3 md:grid-cols-[110px_1fr_110px_2fr_70px_auto]">
            <input type="hidden" name="mode" value="create" />
            <input type="hidden" name="active" value="on" />
            <label className="text-xs text-muted">
              Key
              <input name="key" required placeholder="youtube" className={input} maxLength={40} />
            </label>
            <label className="text-xs text-muted">
              Name
              <input name="label" required placeholder="YouTube" className={input} maxLength={40} />
            </label>
            <label className="text-xs text-muted">
              Medium
              <input name="medium" placeholder="social" className={input} maxLength={40} />
            </label>
            <label className="text-xs text-muted">
              Referring sites
              <input name="domains" placeholder="youtube.com, youtu.be" className={input} />
            </label>
            <label className="text-xs text-muted">
              Order
              <input name="sortOrder" type="number" defaultValue={100} className={input} />
            </label>
            <button type="submit" className="btn-primary">Add channel</button>
          </form>
        ) : null}
      </section>
      <ReferralSignupsPanel session={session} saved={params.referrals === "saved"} />
    </div>
  );
}
