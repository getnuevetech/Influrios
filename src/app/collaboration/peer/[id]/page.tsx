import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { actionAcceptSplit, actionDeclineSplit, actionSignAndPay } from "@/app/collaboration/peer/actions";
import { getAccountSession } from "@/lib/accounts";
import { loadPeerCollaboration, peerMoney } from "@/lib/peer-collaboration";
import type { PeerFeeLine } from "@/lib/peer-collaboration-pricing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Paired collaboration" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; paid?: string }> };

const STATUS: Record<string, string> = {
  agreeing_split: "Agreeing how to share the fees",
  signing: "Waiting for every member to sign and pay",
  active: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export default async function PeerCollaborationPage({ params, searchParams }: Props) {
  const { id } = await params;
  const query = await searchParams;
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=/collaboration/peer/${id}`);
  const row = await loadPeerCollaboration(id);
  if (!row) notFound();
  const me = row.members.find((member) => member.userId === account.id);
  if (!me) notFound();
  const fees = (Array.isArray(row.feesJson) ? row.feesJson : []) as PeerFeeLine[];
  const proposed = Array.isArray(row.proposedSplitJson) ? (row.proposedSplitJson as number[]) : null;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link href="/collaboration/pairings" className="text-sm font-semibold text-violet hover:underline">
          ← Suggested collaborations
        </Link>
        <h1 className="mt-2 font-display text-[2rem] font-bold leading-none text-[#1B1464]">{row.title}</h1>
        <p className="mt-1 text-sm font-semibold text-violet">{STATUS[row.status] ?? row.status}</p>
      </div>
      {query.error ? <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{query.error}</div> : null}
      {query.paid ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Thanks. Your payment is confirmed once the payment provider tells us, usually within a minute.
        </div>
      ) : null}

      <section className="card-surface space-y-2 p-5 text-sm">
        <p className="whitespace-pre-line">{row.scope}</p>
        <p className="text-muted">
          Valued at {peerMoney(row.valueCents, row.currency)} to work out the fees only. Nobody is charged this amount.
        </p>
      </section>

      <section className="card-surface p-5 text-sm">
        <h2 className="font-display text-lg font-bold text-indigo">Members</h2>
        <ul className="mt-2 space-y-2">
          {row.members.map((member, index) => (
            <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 first:border-0 first:pt-0">
              <div>
                <p className="font-semibold">
                  {member.displayName}
                  {member.id === me.id ? " (you)" : ""}
                </p>
                {member.role ? <p className="text-muted">{member.role}</p> : null}
              </div>
              <div className="text-right">
                <p>
                  {((proposed && row.status === "agreeing_split" ? proposed[index] : member.shareBps) ?? 0) / 100}% of the fees
                  {member.chargeCents > 0 ? ` · ${peerMoney(member.chargeCents + member.taxCents)}` : ""}
                </p>
                <p className="text-xs text-muted">
                  {row.status === "agreeing_split"
                    ? member.splitAccepted === null
                      ? "Not answered yet"
                      : member.splitAccepted
                        ? "Accepted the split"
                        : "Declined the split"
                    : member.paidAt
                      ? "Signed and paid"
                      : member.signedAt
                        ? "Signed, payment pending"
                        : "Not signed yet"}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {fees.length ? (
        <section className="card-surface p-5 text-sm">
          <h2 className="font-display text-lg font-bold text-indigo">Fees</h2>
          <ul className="mt-2 space-y-1">
            {fees.map((fee) => (
              <li key={fee.kind}>
                {fee.label}: {peerMoney(fee.totalCents, row.currency)}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-muted">
            Your share: {peerMoney(me.chargeCents, row.currency)}
            {me.taxCents > 0 ? ` plus ${peerMoney(me.taxCents, row.currency)} tax` : ""}.
          </p>
        </section>
      ) : null}

      {row.status === "agreeing_split" && me.splitAccepted === null ? (
        <section className="card-surface p-5 text-sm">
          <p>A member proposed sharing the fees differently from the default. Everyone must accept it; if anyone declines, the default split applies.</p>
          <div className="mt-3 flex gap-2">
            <form action={actionAcceptSplit}>
              <input type="hidden" name="id" value={row.id} />
              <button type="submit" className="btn-primary !py-1.5 text-sm">Accept the split</button>
            </form>
            <form action={actionDeclineSplit}>
              <input type="hidden" name="id" value={row.id} />
              <button type="submit" className="btn-secondary !py-1.5 text-sm">Use the default</button>
            </form>
          </div>
        </section>
      ) : null}

      {row.status === "signing" && !me.paidAt ? (
        <form action={actionSignAndPay} className="card-surface space-y-3 p-5 text-sm">
          <input type="hidden" name="id" value={row.id} />
          {row.contractId ? (
            <p>
              Read the{" "}
              <Link href={`/collaboration/contracts/${row.contractId}`} className="font-semibold text-violet hover:underline">
                contract
              </Link>{" "}
              first.
            </p>
          ) : null}
          {!me.signedAt ? (
            <label className="block font-semibold text-indigo">
              Type your legal name to sign
              <input name="typedName" required minLength={2} maxLength={160} className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-normal" />
            </label>
          ) : (
            <input type="hidden" name="typedName" value="signed" />
          )}
          <button type="submit" className="btn-primary">
            {me.signedAt ? "Pay my share" : me.chargeCents + me.taxCents > 0 ? `Sign and pay ${peerMoney(me.chargeCents + me.taxCents, row.currency)}` : "Sign"}
          </button>
        </form>
      ) : null}
    </div>
  );
}
