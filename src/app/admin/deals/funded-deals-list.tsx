import Link from "next/link";
import { actionCancelUnfundedPrefund } from "@/app/admin/marketplace/actions";
import { AdminCollapse } from "@/components/admin-collapse";
import { hasPermission, type AdminSession } from "@/lib/admin-auth";
import { FEE_TYPE_LABELS, type FeeType } from "@/lib/collaboration-fees";
import { prisma } from "@/lib/db";
import { readShareSnapshot } from "@/lib/fx-share";
import { feeTypeFromFundingSnapshot } from "@/lib/ledger";
import { listFundings } from "@/lib/marketplace-ledger";
import { formatMoney } from "@/lib/money";

/** Deals → Funded deals: every prefund with its money, milestones and change orders (was Funding records on the ledger page). */
export async function FundedDealsList({
  session,
  params,
}: {
  session: AdminSession;
  params: { q?: string; status?: string; page?: string };
}) {
  const canManage = hasPermission(session, "marketplace.manage");
  const fundings = await listFundings({ q: params.q, status: params.status, page: Number(params.page) || 1 });
  const fundingRows = fundings.rows;
  const slugs = [...new Set(fundingRows.map((row) => row.creatorSlug))];
  const creatorNames = new Map(
    (await prisma.creator.findMany({ where: { slug: { in: slugs } }, select: { slug: true, displayName: true } }).catch(() => []))
      .map((row) => [row.slug, row.displayName]),
  );
  const creatorName = (slug: string) => creatorNames.get(slug) ?? slug;
  return (
  <section className="space-y-3">
    <h2 className="sr-only">Funded deals</h2>
    <form className="flex flex-wrap gap-2" action="/admin/deals">
      <input type="hidden" name="view" value="funding" />
      <input name="q" defaultValue={params.q ?? ""} placeholder="Business, creator, title, or id" className="rounded-xl border border-border px-3 py-2 text-sm" aria-label="Business, creator, title, or id" />
      <select name="status" defaultValue={params.status ?? ""} className="rounded-xl border border-border px-3 py-2 text-sm" aria-label="Status">
        <option value="">All statuses</option>
        {["awaiting_provider", "held", "completed", "refunded", "payment_risk", "cancelled"].map((value) => (
          <option key={value} value={value}>{value.replaceAll("_", " ")}</option>
        ))}
      </select>
      <button type="submit" className="btn-secondary !py-2 text-sm">Search</button>
    </form>
    <p className="text-xs text-muted">
      {fundings.total} prefund{fundings.total === 1 ? "" : "s"} · page {fundings.page} of {Math.max(1, Math.ceil(fundings.total / fundings.pageSize))}
      {fundings.page > 1 ? (
        <> · <Link className="font-semibold text-violet" href={`/admin/deals?view=funding&q=${encodeURIComponent(params.q ?? "")}&status=${encodeURIComponent(params.status ?? "")}&page=${fundings.page - 1}`}>Previous</Link></>
      ) : null}
      {fundings.page * fundings.pageSize < fundings.total ? (
        <> · <Link className="font-semibold text-violet" href={`/admin/deals?view=funding&q=${encodeURIComponent(params.q ?? "")}&status=${encodeURIComponent(params.status ?? "")}&page=${fundings.page + 1}`}>Next</Link></>
      ) : null}
    </p>
    {fundingRows.length === 0 ? <p className="text-sm text-muted">No prefunds match.</p> : null}
    {fundingRows.map((funding) => {
      const shares = readShareSnapshot(funding.shareSnapshotJson);
      const feeType = feeTypeFromFundingSnapshot(funding.feeSnapshotJson);
      const feeTypeLabel = FEE_TYPE_LABELS[feeType as FeeType] ?? feeType;
      return (
      <AdminCollapse
        key={funding.id}
        title={`${funding.businessName} → ${creatorName(funding.creatorSlug)}`}
        subtitle={`${funding.status.replaceAll("_", " ")} · ${funding.title}`}
      >
      <article className="text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <Link
              href={`/admin/marketplace/${funding.id}`}
              className="inline-block text-xs font-semibold text-violet hover:underline"
            >
              Open transaction →
            </Link>
            <Link
              href={`/admin/deals/${funding.id}`}
              className="ml-3 inline-block text-xs font-semibold text-violet hover:underline"
            >
              Open deal →
            </Link>
          </div>
        </div>
        <p className="mt-2 text-muted">
          Gross {formatMoney(funding.grossCents, funding.currency)} · {funding.currency} · provider {funding.providerCode} · fee snapshot{" "}
          {formatMoney(funding.feeCents, funding.currency)}{feeTypeLabel ? ` (${feeTypeLabel})` : ""} · held by provider{" "}
          {formatMoney(funding.ledger.heldCents, funding.currency)} · released{" "}
          {formatMoney(funding.ledger.releasedCents, funding.currency)}
          {funding.attributionLabel ? ` · ${funding.attributionLabel}` : ""}
          {funding.repeatOf ? ` · repeat of ${funding.repeatOf.title}` : ""}
          {funding.changeOrderCount > 0 ? ` · change orders ${funding.changeOrderCount} of ${funding.changeOrderLimit}` : ""}
          {shares ? ` · share ${shares.map((party) => `${party.label} ${party.shareBps / 100}%`).join(", ")}` : ""}
        </p>
        {funding.status === "completed" && funding.ledger.heldCents > 0 ? (
          <p className="mt-1 text-xs font-semibold text-amber-800">
            Completed, but {formatMoney(funding.ledger.heldCents, funding.currency)} is still recorded as held. Check the
            last release and fee entries against the provider.
          </p>
        ) : null}
        {funding.changeOrders.map((order) => (
          <p key={order.id} className="mt-1 text-xs text-indigo">
            Change order {formatMoney(order.previousUsdCents)} → {formatMoney(order.nextUsdCents)}. {order.note}
          </p>
        ))}
        {funding.status === "awaiting_provider" ? (
          <div className="mt-2">
            <p className="text-[11px] text-muted">
              This prefund stays unfunded until the provider webhook confirms it. A cancellation expires an unpaid checkout and waits if the charge result is unknown.
            </p>
            {canManage ? (
              <form action={actionCancelUnfundedPrefund} className="mt-2">
                <input type="hidden" name="fundingId" value={funding.id} />
                <button className="rounded-full border border-indigo px-3 py-1 text-xs font-bold text-indigo">
                  Cancel unfunded prefund
                </button>
              </form>
            ) : null}
          </div>
        ) : null}
        <ul className="mt-2 space-y-1 text-indigo">
          {funding.milestones.map((milestone) => (
            <li key={milestone.id}>
              {milestone.title} · {formatMoney(milestone.amountCents, funding.currency)} · {milestone.status}
              {milestone.refundedCents > 0
                ? ` · refunded ${formatMoney(milestone.refundedCents, funding.currency)} · ${formatMoney(milestone.amountCents - milestone.refundedCents, funding.currency)} left`
                : ""}
              {milestone.revisionLimit > 0 ? ` · revisions ${milestone.revisionCount} of ${milestone.revisionLimit}` : " · no revisions"}
            </li>
          ))}
        </ul>
      </article>
      </AdminCollapse>
      );
    })}
  </section>
  );
}
