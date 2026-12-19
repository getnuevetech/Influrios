import Link from "next/link";
import { actionExecuteApprovedRefund } from "@/app/payments/standard-actions";
import { MoneyAmount } from "@/components/payment-journey/status";
import type { AdminSession } from "@/lib/admin-auth";
import { hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { formatMinor } from "@/lib/payment-standard-v4";
import { HeldCancellationsPanel } from "./held-cancellations-panel";

export const MONEY_OPS_PATH = "/admin/marketplace";

/** Money operations → Exceptions: failed or returned payouts, restricted cases, chargebacks and held cancellations. */
export async function MoneyExceptions({ session }: { session: AdminSession }) {
  const [failed, cases] = await Promise.all([
    prisma.fundingMilestone.findMany({
      where: { payoutFailedAt: { not: null } },
      include: { funding: { select: { id: true, title: true, currency: true, businessName: true } } },
      orderBy: { payoutFailedAt: "desc" },
      take: 30,
    }).catch(() => []),
    prisma.reconciliationCaseV4.findMany({ orderBy: { createdAt: "desc" }, take: 20 }).catch(() => []),
  ]);
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">Exceptions first. Opening a row does not move money.</p>
      <section className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-border bg-white p-4"><p className="text-xs text-muted">Payout failed</p><p className="font-display text-2xl font-bold">{failed.length}</p></div>
        <div className="rounded-2xl border border-border bg-white p-4"><p className="text-xs text-muted">Restricted cases</p><p className="font-display text-2xl font-bold">{cases.length}</p></div>
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-xl font-bold">Payout failed or returned</h2>
        {failed.length === 0 ? <p className="text-sm text-muted">No failed payouts.</p> : failed.map((row) => (
          <article key={row.id} className="rounded-2xl border border-border bg-white p-4 text-sm">
            <p className="font-semibold">{row.funding.title}</p>
            <p>{row.title} · {row.funding.businessName}</p>
            <p>Amount <MoneyAmount cents={row.amountCents} currency={row.funding.currency} /></p>
            <p className="text-xs text-muted">Query status before another payout. Do not create a second transfer from this screen.</p>
          </article>
        ))}
      </section>
      <section className="space-y-2">
        <h2 className="font-display text-xl font-bold">Restricted cases</h2>
        <p className="text-xs text-muted">Money held back for review, such as a fee that can&apos;t be kept until a case is settled.</p>
        {cases.length === 0 ? <p className="text-sm text-muted">No restricted cases.</p> : cases.map((row) => (
          <article key={row.id} className="rounded-2xl border border-border bg-white p-4 text-sm">
            <p className="font-semibold">
              {row.kind.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())} · {row.status}
            </p>
            <p>{row.reason || "No reason recorded."}</p>
            {row.restrictedFeeCents > 0 ? (
              <p>Restricted fee <MoneyAmount cents={row.restrictedFeeCents} currency="USD" /></p>
            ) : null}
            <p className="text-xs text-muted">
              Opened {row.createdAt.toLocaleDateString()} ·{" "}
              <Link href={`/admin/marketplace/${row.fundingId}`} className="font-semibold text-violet">Open funding</Link>
            </p>
          </article>
        ))}
      </section>
      <HeldCancellationsPanel session={session} />
    </div>
  );
}

/** Money operations → Refunds: accepted settlement refunds, each sent to the provider from here. */
export async function MoneyRefunds({ session, settlementId }: { session: AdminSession; settlementId?: string }) {
  const canExecute = hasPermission(session, "collab_finance.manage");
  const accepted = await prisma.fundingSettlement.findMany({
    where: { status: "accepted" },
    orderBy: { updatedAt: "desc" },
    take: 20,
  }).catch(() => []);
  const open = settlementId ? accepted.find((row) => row.id === settlementId) : null;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Customer allocations, fees, taxes, and refunds stay separate. Submitting only queues the provider refund.</p>
      <section className="space-y-2">
        <h2 className="font-display text-xl font-bold">Accepted refunds</h2>
        {accepted.length === 0 ? <p className="text-sm text-muted">No accepted refunds.</p> : null}
        {accepted.map((row) => {
          const proposal = row.proposalJson as { businessRefundCents?: number };
          return (
            <article key={row.id} className="rounded-2xl border border-border bg-white p-4 text-sm">
              <p>Version {row.versionNumber} · {row.status}</p>
              <p>{Number.isInteger(proposal.businessRefundCents) ? formatMinor(Number(proposal.businessRefundCents), "USD") : "Amount on the accepted version"}</p>
              <Link href={`${MONEY_OPS_PATH}?tab=refunds&settlement=${row.id}`} className="font-semibold text-violet">View settlement</Link>
            </article>
          );
        })}
      </section>
      {open && canExecute ? (
        <form action={actionExecuteApprovedRefund} className="rounded-2xl border border-border bg-white p-4">
          <input type="hidden" name="fundingId" value={open.fundingId} />
          <p className="text-sm">Execute only queues the provider refund. The case is not marked refunded here.</p>
          <button type="submit" className="mt-3 h-11 rounded-full bg-violet px-4 text-sm font-semibold text-white">Submit refund</button>
        </form>
      ) : null}
    </div>
  );
}
