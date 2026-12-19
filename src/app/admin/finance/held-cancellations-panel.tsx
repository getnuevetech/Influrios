import { actionAcceptFundingSettlement, actionExecuteHeldCancellation } from "@/app/admin/marketplace/actions";
import { AdminCollapse } from "@/components/admin-collapse";
import type { AdminSession } from "@/lib/admin-auth";
import { hasPermission } from "@/lib/admin-auth";
import { CANCELLATION_REASON_LABELS, type CancellationReason } from "@/lib/cancellation-matrix";
import { readSettlementProposal } from "@/lib/cancellation-settlement";
import { listPaymentRiskFundings } from "@/lib/collaboration-cancellation";
import { prisma } from "@/lib/db";
import { listFundings } from "@/lib/marketplace-ledger";
import { formatMoney, formatStoredMoney } from "@/lib/money";

const CANCEL_REASONS = Object.keys(CANCELLATION_REASON_LABELS) as CancellationReason[];

/** Chargebacks, payment-risk deals, settlement proposals and held cancellations. Shown on Finance. */
export async function HeldCancellationsPanel({ session }: { session: AdminSession }) {
  const canManage = hasPermission(session, "marketplace.manage");
  const canHighRiskCancel = hasPermission(session, "collab_finance.high_risk");
  const [heldFundings, riskFundings, paymentRisk, proposedSettlements] = await Promise.all([
    listFundings({ status: "held", pageSize: 50 }),
    listFundings({ status: "payment_risk", pageSize: 50 }),
    listPaymentRiskFundings(),
    prisma.fundingSettlement.findMany({
      where: { status: "proposed" },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { funding: { select: { id: true, businessName: true, creatorSlug: true, title: true, currency: true } } },
    }),
  ]);
  const cancellable = [...heldFundings.rows, ...riskFundings.rows].filter(
    (f) => f.status === "held" || f.status === "payment_risk",
  );
  const slugs = [
    ...new Set([
      ...cancellable.map((row) => row.creatorSlug),
      ...paymentRisk.map((row) => row.creatorSlug),
      ...proposedSettlements.map((row) => row.funding.creatorSlug),
    ]),
  ];
  const creatorNames = new Map(
    (await prisma.creator.findMany({ where: { slug: { in: slugs } }, select: { slug: true, displayName: true } }).catch(() => []))
      .map((row) => [row.slug, row.displayName]),
  );
  const creatorName = (slug: string) => creatorNames.get(slug) ?? slug;
  return (
    <AdminCollapse title="Chargebacks & held cancellations" subtitle="High-risk ops">
      <h2 className="sr-only">Chargebacks & held cancellations</h2>
      <p className="mt-1 text-xs text-muted">
        Chargebacks move a held prefund into payment-risk with no automatic refund. Other cancel reasons and
        dispute refund decisions queue a durable provider instruction (
        <code className="text-[11px]">mkt_refund_*</code> / <code className="text-[11px]">mkt_cancel_*</code>
        ); ledger balances still change only on signed{" "}
        <code className="text-[11px]">payout.refunded</code>. Releases stay blocked while status is payment-risk.
      </p>
      {paymentRisk.length > 0 ? (
        <ul className="mt-3 space-y-2 text-sm text-indigo">
          {paymentRisk.map((funding) => (
            <li key={funding.id} className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
              <span className="font-semibold">Payment risk</span> · {funding.businessName} → {creatorName(funding.creatorSlug)} ·{" "}
              {funding.title} · held {formatMoney(funding.ledger.heldCents, funding.currency)}
              {funding.evidence ? (
                <p className="mt-1 text-xs text-rose-900">
                  Evidence:{" "}
                  {[
                    funding.evidence.providerCaseId ? `case ${funding.evidence.providerCaseId}` : null,
                    funding.evidence.providerReference
                      ? `ref ${funding.evidence.providerReference}`
                      : null,
                    funding.evidence.reasonCode ? `code ${funding.evidence.reasonCode}` : null,
                    funding.evidence.amountCents != null
                      ? `${formatStoredMoney(funding.evidence.amountCents, funding.evidence.currency)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "pack recorded"}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted">No payment-risk fundings right now.</p>
      )}
      {canHighRiskCancel && proposedSettlements.length > 0 ? (
        <form action={actionAcceptFundingSettlement} className="mt-4 grid gap-3 sm:grid-cols-2">
          <p className="text-xs text-muted sm:col-span-2">
            Accepting a proposal freezes it. The refund is sent only when that accepted version is executed.
          </p>
          <label className="text-xs font-semibold text-muted sm:col-span-2">
            Proposed settlement
            <select name="fundingId" required className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo">
              {proposedSettlements.map((row) => {
                const proposal = readSettlementProposal(row.proposalJson);
                return (
                  <option key={row.id} value={row.fundingId}>
                    v{row.versionNumber} · {row.funding.businessName} → {creatorName(row.funding.creatorSlug)} · {row.funding.title}
                    {proposal ? ` · refund ${formatMoney(proposal.businessRefundCents, row.funding.currency)}` : ""}
                  </option>
                );
              })}
            </select>
          </label>
          <label className="text-xs font-semibold text-muted">
            Step-up password
            <input name="stepUpPassword" type="password" required className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo" />
          </label>
          <button className="w-fit self-end rounded-full bg-indigo px-4 py-2 text-xs font-bold text-white">Accept settlement</button>
        </form>
      ) : null}
      {canHighRiskCancel && cancellable.length > 0 ? (
        <form action={actionExecuteHeldCancellation} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-muted sm:col-span-2">
            Funding
            <select name="fundingId" required className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo">
              <option value="">Select held or payment-risk prefund</option>
              {cancellable.map((funding) => (
                <option key={funding.id} value={funding.id}>
                  {funding.status} · {funding.businessName} → {creatorName(funding.creatorSlug)} · {funding.title} ·{" "}
                  {formatMoney(funding.grossCents, funding.currency)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-muted">
            Reason
            <select name="reason" required className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo">
              {CANCEL_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {CANCELLATION_REASON_LABELS[reason]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-muted">
            Current milestone id (optional)
            <input
              name="currentMilestoneId"
              placeholder="cuid"
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="text-xs font-semibold text-muted">
            Accepted partial USD (optional)
            <input
              name="acceptedPartialUsd"
              type="number"
              min={0}
              step={0.01}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="text-xs font-semibold text-muted">
            Note
            <input name="note" className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo" />
          </label>
          <label className="text-xs font-semibold text-muted">
            Provider case id (chargeback evidence)
            <input
              name="providerCaseId"
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="text-xs font-semibold text-muted">
            Provider reference
            <input
              name="providerReference"
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="text-xs font-semibold text-muted">
            Evidence amount USD
            <input
              name="evidenceAmountUsd"
              type="number"
              min={0}
              step={0.01}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="text-xs font-semibold text-muted">
            Evidence reason code
            <input
              name="evidenceReasonCode"
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="text-xs font-semibold text-muted">
            Evidence received at (ISO)
            <input
              name="evidenceReceivedAt"
              placeholder="2026-10-04T12:00:00.000Z"
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="text-xs font-semibold text-muted sm:col-span-2">
            Evidence attachment URLs (comma or newline)
            <textarea
              name="evidenceAttachmentUrls"
              rows={2}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <label className="text-xs font-semibold text-muted sm:col-span-2">
            Confirm password (high-risk)
            <input
              name="stepUpPassword"
              type="password"
              autoComplete="current-password"
              required
              placeholder="Re-enter your admin password"
              className="mt-1 w-full max-w-md rounded-lg border border-border px-3 py-2 text-sm text-indigo"
            />
          </label>
          <div className="sm:col-span-2">
            <button type="submit" className="btn-secondary !py-2 text-sm">
              Queue cancellation / mark payment-risk
            </button>
          </div>
        </form>
      ) : canHighRiskCancel ? (
        <p className="mt-3 text-sm text-muted">No held fundings available to cancel.</p>
      ) : canManage ? (
        <p className="mt-3 text-sm text-muted">
          Holding a cancellation or marking payment risk needs the High-risk collab finance permission and your password.
        </p>
      ) : null}
    </AdminCollapse>
  );
}
