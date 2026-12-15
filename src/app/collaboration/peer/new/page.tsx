import Link from "next/link";
import { redirect } from "next/navigation";
import { actionStartPeerCollaboration } from "@/app/collaboration/peer/actions";
import { getAccountSession } from "@/lib/accounts";
import { peerAllowanceFor, peerMoney, previewPeerCollaboration } from "@/lib/peer-collaboration";
import { prisma } from "@/lib/db";
import { renderWording } from "@/lib/wording/render";
import { getWording } from "@/lib/wording/store";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up the collaboration" };

type Props = { searchParams: Promise<{ pairing?: string; error?: string }> };

const SPLIT_LABEL: Record<string, string> = {
  audience: "by audience size (bigger audiences pay more, but nobody pays under half an equal share)",
  equal: "equally",
  members: "as you all agreed",
};

export default async function NewPeerCollaborationPage({ searchParams }: Props) {
  const params = await searchParams;
  const pairingId = params.pairing ?? "";
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(`/collaboration/peer/new?pairing=${pairingId}`)}`);
  const preview = await previewPeerCollaboration({ userId: account.id, pairingId });
  if (preview.ok && preview.existingId) redirect(`/collaboration/peer/${preview.existingId}`);
  const mine = await prisma.creator.findUnique({ where: { userId: account.id }, select: { slug: true } }).catch(() => null);
  const allowance = mine ? await peerAllowanceFor(mine.slug).catch(() => null) : null;
  const wording = await getWording();

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link href="/collaboration/pairings" className="text-sm font-semibold text-violet hover:underline">
          ← Suggested collaborations
        </Link>
        <h1 className="mt-2 font-display text-[2rem] font-bold leading-none text-[#1B1464]">Set up the collaboration</h1>
        <p className="mt-1 text-sm text-muted">
          No business pays for this collaboration. It is given a value only to work out the Influrios fees, and each of you
          pays your share of the fees when you sign.
        </p>
      </div>
      {params.error ? <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{params.error}</div> : null}
      {allowance ? (
        <p className="text-xs font-semibold text-muted" data-plan-allowance="peer">
          {allowance.limit <= 0
            ? "Paired collaborations are not included on your plan."
            : renderWording(wording["peer.usage"], { used: Math.min(allowance.used, allowance.limit), limit: allowance.limit })}{" "}
          {allowance.used >= allowance.limit ? (
            <Link href="/billing" className="text-violet hover:underline">
              See plans
            </Link>
          ) : null}
        </p>
      ) : null}
      {!preview.ok ? (
        <p className="card-surface p-6 text-sm text-muted">{preview.error}</p>
      ) : (
        <>
          <section className="card-surface space-y-3 p-5 text-sm">
            <h2 className="font-display text-lg font-bold text-indigo">Value and fees</h2>
            <p>
              Valued at <span className="font-semibold text-indigo">{peerMoney(preview.value.valueCents, preview.value.currency)}</span>{" "}
              <span className="text-muted">
                ({preview.value.basis === "minimum" ? "the minimum value for a paired collaboration" : "the low end of your opportunity report's estimate"}). Valued only: nobody is charged this amount.
              </span>
            </p>
            <ul className="space-y-1">
              {preview.fees.map((fee) => (
                <li key={fee.kind}>
                  {fee.label}: <span className="font-semibold">{peerMoney(fee.totalCents)}</span>
                  {fee.totalCents === 0 ? <span className="text-muted"> (none set)</span> : null}
                </li>
              ))}
            </ul>
            <p className="text-muted">Shared {SPLIT_LABEL[preview.split.source] ?? preview.split.source}:</p>
            <ul className="space-y-1">
              {preview.members.map((member) => (
                <li key={member.slug}>
                  {member.displayName}: {(member.shareBps / 100).toFixed(2)}% · <span className="font-semibold">{peerMoney(member.chargeCents)}</span>
                  <span className="text-muted"> · audience {member.audience.toLocaleString("en-US")}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted">Tax on the fees, where your country charges it, is added when the contract is issued.</p>
          </section>

          <form action={actionStartPeerCollaboration} className="card-surface space-y-4 p-5">
            <input type="hidden" name="pairingId" value={pairingId} />
            <label className="block text-sm font-semibold text-indigo">
              Title
              <input name="title" required minLength={3} maxLength={160} className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-normal" placeholder="e.g. 30-day fitness and nutrition series" />
            </label>
            <label className="block text-sm font-semibold text-indigo">
              What you&apos;ll make together
              <textarea name="scope" required minLength={20} rows={4} className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-normal" placeholder="The content, where it's published, and when." />
            </label>
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-indigo">Who does what</legend>
              {preview.members.map((member) => (
                <label key={member.slug} className="block text-sm">
                  <input type="hidden" name="memberSlug" value={member.slug} />
                  <span className="font-semibold">{member.displayName}</span>
                  <input name={`role_${member.slug}`} maxLength={500} className="mt-1 w-full rounded-lg border border-border px-3 py-2" placeholder="Their part" />
                </label>
              ))}
            </fieldset>
            <details className="rounded-xl border border-border p-3 text-sm">
              <summary className="cursor-pointer font-semibold text-violet">Propose a different fee split</summary>
              <p className="mt-2 text-muted">Every member must accept it. If anyone doesn&apos;t, the split above applies. Each share is at least 5%; they add up to 100%.</p>
              <label className="mt-2 flex items-center gap-2">
                <input type="checkbox" name="customSplit" className="accent-violet" /> Use my split
              </label>
              {preview.members.map((member) => (
                <label key={member.slug} className="mt-2 flex items-center gap-2">
                  <span className="w-48">{member.displayName}</span>
                  <input name={`share_${member.slug}`} type="number" min={5} max={95} step={0.01} defaultValue={(member.shareBps / 100).toFixed(2)} className="w-24 rounded-lg border border-border px-2 py-1" />%
                </label>
              ))}
            </details>
            <button type="submit" className="btn-primary">
              Create the contract
            </button>
          </form>
        </>
      )}
    </div>
  );
}
