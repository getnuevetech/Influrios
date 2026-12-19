import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import {
  actionAdminAddFeatured,
  actionEndFeatured,
  actionRemoveHandPicked,
  actionSaveFeaturedSettings,
} from "@/app/admin/marketing/featured/actions";
import { hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { getFeaturedSettings, listFeaturedForAdmin } from "@/lib/featured-placement";
import { FEATURED_MAX_SLOTS, dateLabel, usdLabel } from "@/lib/featured-placement/rules";
import { listSponsoredPlacements } from "@/lib/sponsored-placement";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Featured placement" };

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";
const SOURCE: Record<string, string> = { purchase: "Bought", plan: "Plan days", admin: "Admin" };
const STATUS: Record<string, string> = { pending: "Waiting for payment", scheduled: "Ended", cancelled: "Checkout closed", refunded: "Refunded" };

type Row = Awaited<ReturnType<typeof listFeaturedForAdmin>>["running"][number];

export default async function AdminFeaturedPage({ searchParams }: Props) {
  const session = await requireAdminPage("cards");
  const canEdit = hasPermission(session, "cards.edit");
  const params = await searchParams;
  const [settings, lists, handPicked, plans] = await Promise.all([
    getFeaturedSettings(),
    listFeaturedForAdmin().catch(() => ({ running: [] as Row[], queued: [] as Row[], recent: [] as Row[] })),
    listSponsoredPlacements().catch(() => []),
    prisma.entitlementPlan
      .findMany({ where: { audience: "creator" }, orderBy: [{ sortOrder: "asc" }, { amountCents: "asc" }], select: { code: true, name: true, active: true } })
      .catch(() => []),
  ]);
  const packageRows = [...settings.packages, null, null];
  const allPlans = settings.buyerPlans.length === 0;

  return (
    <div className="max-w-5xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Featured placement</h1>
        <p className="mt-1 text-sm text-muted">
          Influencers buy a featured run, or use free days from their plan (Plans &gt; &ldquo;Featured days per month&rdquo;). Runs show in the
          labelled row above Discover results and first in the homepage strip, and never change the organic search order. A run starts only
          when the gateway confirms the payment; if every spot is taken it starts at the next free spot, and the member sees that date before
          paying. Payments follow the country payment routes (one-off flow). Every save is in the audit log.
          {settings.updatedAt ? ` Last saved ${settings.updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC by ${settings.updatedBy || "unknown"}.` : ""}
        </p>
        <p className="mt-2 text-sm text-muted">
          The wording members see is in{" "}
          <Link href="/admin/plans/wording#featured" className="font-semibold text-violet hover:underline">
            Plans &amp; features &gt; Wording
          </Link>
          . The homepage strip shows real profiles only while the real-influencers switch is on in{" "}
          <Link href="/admin/homepage" className="font-semibold text-violet hover:underline">
            Homepage &gt; Public pages
          </Link>
          .
        </p>
      </div>
      {params.saved ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Saved.</p> : null}
      {params.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{params.error}</p> : null}

      <form action={actionSaveFeaturedSettings} className="card-surface space-y-5 p-5">
        <fieldset disabled={!canEdit} className="space-y-5">
          <div className="space-y-2">
            <h2 className="font-semibold text-indigo">Switch and display</h2>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="enabled" defaultChecked={settings.enabled} />
              Influencers can get featured (the Get featured card shows on their dashboard)
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="showOnDiscover" defaultChecked={settings.showOnDiscover} />
              Show runs on Discover
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="showOnHome" defaultChecked={settings.showOnHome} />
              Show runs first in the homepage featured strip
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-muted">
                Featured at once (bought and plan runs; hand-picked ones don&apos;t count)
                <input name="maxSlots" type="number" min={1} max={FEATURED_MAX_SLOTS} defaultValue={settings.maxSlots} className={input} required />
              </label>
              <label className="text-xs font-semibold text-muted">
                Label on the row and cards
                <input name="label" defaultValue={settings.label} maxLength={30} className={input} required />
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <h2 className="font-semibold text-indigo">Packages</h2>
            <p className="text-xs text-muted">Prices in USD. Blank rows are ignored. A package that is not active stays saved but is not offered.</p>
            <input type="hidden" name="packageCount" value={packageRows.length} />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="py-2 pr-2 font-semibold">Name</th>
                    <th className="py-2 pr-2 font-semibold">Days</th>
                    <th className="py-2 pr-2 font-semibold">Price USD</th>
                    <th className="py-2 pr-2 font-semibold">Active</th>
                    <th className="py-2 font-semibold">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {packageRows.map((pkg, i) => (
                    <tr key={pkg?.id ?? `new-${i}`} className="border-t border-border">
                      <td className="py-2 pr-2">
                        <input type="hidden" name={`pkg_${i}_id`} value={pkg?.id ?? ""} />
                        <input name={`pkg_${i}_name`} defaultValue={pkg?.name ?? ""} placeholder={pkg ? "" : "New package"} maxLength={60} className={input} aria-label="Package name" />
                      </td>
                      <td className="py-2 pr-2">
                        <input name={`pkg_${i}_days`} type="number" min={1} max={365} defaultValue={pkg?.days ?? ""} className={input} aria-label="Days" />
                      </td>
                      <td className="py-2 pr-2">
                        <input name={`pkg_${i}_price`} inputMode="decimal" defaultValue={pkg ? (pkg.priceCents / 100).toFixed(2) : ""} className={input} aria-label="Price in USD" />
                      </td>
                      <td className="py-2 pr-2">
                        <input type="checkbox" name={`pkg_${i}_active`} defaultChecked={pkg ? pkg.active : true} aria-label="Active" />
                      </td>
                      <td className="py-2">{pkg ? <input type="checkbox" name={`pkg_${i}_remove`} aria-label="Remove" /> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-2">
            <h2 className="font-semibold text-indigo">Who can buy</h2>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="allPlans" defaultChecked={allPlans} />
              Every influencer plan
            </label>
            <div className="flex flex-wrap gap-3">
              {plans.map((plan) => (
                <label key={plan.code} className="flex items-center gap-2 text-sm text-indigo">
                  <input type="checkbox" name="buyerPlans" value={plan.code} defaultChecked={!allPlans && settings.buyerPlans.includes(plan.code)} />
                  {plan.name}
                  {plan.active ? "" : " (inactive)"}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted">With &ldquo;Every influencer plan&rdquo; ticked, the plan boxes are ignored. Free plan days work on any plan that has them.</p>
          </div>
        </fieldset>
        {canEdit ? (
          <button type="submit" className="btn-primary !py-2 text-sm">
            Save
          </button>
        ) : null}
      </form>

      <section className="card-surface space-y-3 p-5">
        <h2 className="font-semibold text-indigo">Featured now ({lists.running.length} of {settings.maxSlots})</h2>
        <RunTable rows={lists.running} canEdit={canEdit} empty="Nobody is featured right now." />
        <h2 className="pt-2 font-semibold text-indigo">Booked to start later</h2>
        <RunTable rows={lists.queued} canEdit={canEdit} empty="No runs are waiting to start." />
      </section>

      <section className="card-surface space-y-3 p-5">
        <h2 className="font-semibold text-indigo">Add a placement</h2>
        <p className="text-xs text-muted">
          With days, the run takes a spot like a bought one (free of charge). Leave days blank for a hand-picked placement with no end date; it
          shows on Discover after the running ones and does not use a spot.
        </p>
        {canEdit ? (
          <form action={actionAdminAddFeatured} className="flex flex-wrap gap-2">
            <input name="creatorSlug" placeholder="Profile slug" className="min-w-48 flex-1 rounded-xl border border-border px-3 py-2 text-sm" aria-label="Profile slug" required />
            <input name="days" type="number" min={1} max={365} placeholder="Days (blank = no end)" className="w-48 rounded-xl border border-border px-3 py-2 text-sm" aria-label="Days" />
            <button type="submit" className="btn-primary !py-2 text-sm">
              Add
            </button>
          </form>
        ) : null}
        <h3 className="pt-2 text-sm font-semibold text-indigo">Hand-picked (no end date)</h3>
        {handPicked.length === 0 ? (
          <p className="text-sm text-muted">None.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {handPicked.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3">
                <span className="font-semibold text-indigo">
                  {row.creatorSlug}
                  {row.active ? "" : " · inactive"}
                </span>
                {canEdit ? (
                  <form action={actionRemoveHandPicked}>
                    <input type="hidden" name="id" value={row.id} />
                    <button type="submit" className="font-semibold text-violet">
                      Remove
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card-surface space-y-3 p-5">
        <h2 className="font-semibold text-indigo">Recent checkouts and ended runs</h2>
        {lists.recent.length === 0 ? (
          <p className="text-sm text-muted">Nothing yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="py-2 pr-2 font-semibold">Profile</th>
                  <th className="py-2 pr-2 font-semibold">Package</th>
                  <th className="py-2 pr-2 font-semibold">Amount</th>
                  <th className="py-2 pr-2 font-semibold">Status</th>
                  <th className="py-2 font-semibold"></th>
                </tr>
              </thead>
              <tbody>
                {lists.recent.map((row) => (
                  <tr key={row.id} className="border-t border-border">
                    <td className="py-2 pr-2 font-semibold text-indigo">{row.creatorSlug}</td>
                    <td className="py-2 pr-2">{row.packageName || SOURCE[row.source] || row.source}</td>
                    <td className="py-2 pr-2">
                      {row.amountCents > 0 ? `${usdLabel(row.amountCents)} · ${row.gateway}` : "Free"}
                    </td>
                    <td className="py-2 pr-2">
                      {STATUS[row.status] ?? row.status}
                      {row.endsAt && row.status !== "pending" && row.status !== "cancelled" ? ` ${dateLabel(row.endsAt)}` : ""}
                    </td>
                    <td className="py-2">
                      {canEdit && row.status === "scheduled" && row.amountCents > 0 ? (
                        <form action={actionEndFeatured}>
                          <input type="hidden" name="id" value={row.id} />
                          <input type="hidden" name="refunded" value="1" />
                          <button type="submit" className="text-xs font-semibold text-violet">
                            Mark refunded
                          </button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted">Refund the payment in the gateway first, then mark it refunded here. Marking refunded ends the run if it is still going.</p>
      </section>
    </div>
  );
}

function RunTable({ rows, canEdit, empty }: { rows: Row[]; canEdit: boolean; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th className="py-2 pr-2 font-semibold">Profile</th>
            <th className="py-2 pr-2 font-semibold">How</th>
            <th className="py-2 pr-2 font-semibold">Runs</th>
            <th className="py-2 pr-2 font-semibold">Amount</th>
            <th className="py-2 font-semibold"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border">
              <td className="py-2 pr-2 font-semibold text-indigo">
                <Link href={`/creators/${row.creatorSlug}`} className="hover:underline">
                  {row.creatorSlug}
                </Link>
              </td>
              <td className="py-2 pr-2">
                {SOURCE[row.source] ?? row.source}
                {row.packageName ? ` · ${row.packageName}` : ""}
              </td>
              <td className="py-2 pr-2">
                {row.startsAt ? dateLabel(row.startsAt) : "—"} to {row.endsAt ? dateLabel(row.endsAt) : "—"}
              </td>
              <td className="py-2 pr-2">{row.amountCents > 0 ? `${usdLabel(row.amountCents)} · ${row.gateway}` : "Free"}</td>
              <td className="py-2">
                {canEdit ? (
                  <div className="flex gap-3">
                    <form action={actionEndFeatured}>
                      <input type="hidden" name="id" value={row.id} />
                      <button type="submit" className="text-xs font-semibold text-violet">
                        End now
                      </button>
                    </form>
                    {row.amountCents > 0 ? (
                      <form action={actionEndFeatured}>
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="refunded" value="1" />
                        <button type="submit" className="text-xs font-semibold text-violet">
                          Mark refunded
                        </button>
                      </form>
                    ) : null}
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
