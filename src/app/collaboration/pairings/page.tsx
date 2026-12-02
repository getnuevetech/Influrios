import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { actionRespondToPairing } from "@/app/collaboration/pairings/actions";
import { getAccountSession } from "@/lib/accounts";
import { listPairingsForUser } from "@/lib/influencer-pairing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Suggested collaborations" };

type Props = { searchParams: Promise<{ answered?: string; error?: string }> };

export default async function PairingsPage({ searchParams }: Props) {
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/collaboration/pairings");
  const params = await searchParams;
  const { slug, pairings } = await listPairingsForUser(account.id);

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="font-display text-[2rem] font-bold leading-none text-[#1B1464]">Suggested collaborations</h1>
        <p className="mt-1 text-sm text-muted">
          Influencers whose audience and content fit well with yours. Tell us if you&apos;re interested. Your answer
          stays private until you both say yes, then either of you can send a proposal.
        </p>
      </div>

      {params.error ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{params.error}</div>
      ) : params.answered === "connected" ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          You&apos;re both interested. Send a proposal when you&apos;re ready.
        </div>
      ) : params.answered === "notified" ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Thanks. We&apos;ll let you know if they&apos;re interested too.
        </div>
      ) : params.answered === "declined" ? (
        <div className="rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted">
          Got it. We won&apos;t suggest this pair again.
        </div>
      ) : null}

      {!slug ? (
        <p className="card-surface p-6 text-sm text-muted">Suggested collaborations are for influencer accounts.</p>
      ) : pairings.length === 0 ? (
        <div className="card-surface p-6 text-sm text-muted">
          <p>No suggestions yet. Influrios looks for good pairs every day among influencers who are open to collaboration.</p>
          <p className="mt-2">
            Keep your specialties, offers and needs up to date on{" "}
            <Link href="/dashboard/details" className="font-semibold text-violet hover:underline">
              your profile
            </Link>{" "}
            to get better suggestions.
          </p>
        </div>
      ) : (
        <ul className="space-y-4">
          {pairings.map((p) => (
            <li key={p.id} className="card-surface p-5">
              <div className="flex flex-wrap items-start gap-4">
                {p.other.image ? (
                  <Image
                    src={p.other.image}
                    alt=""
                    width={56}
                    height={56}
                    className="h-14 w-14 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-lavender font-display text-lg font-bold text-violet">
                    {p.other.displayName.slice(0, 1)}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-indigo">
                    <Link href={`/c/${p.other.slug}`} className="hover:underline">
                      {p.other.displayName}
                    </Link>
                    <span className="ml-2 rounded-full bg-lavender px-2 py-0.5 text-xs font-semibold text-violet">
                      {p.score}% match
                    </span>
                  </p>
                  <p className="text-sm text-muted">{[p.other.title, p.other.city].filter(Boolean).join(" · ")}</p>
                  <p className="mt-2 text-sm text-ink">{p.explanation}</p>
                  {p.reasons.length ? (
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted">
                      {p.reasons.slice(0, 4).map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {p.status === "connected" ? (
                      <>
                        <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                          You&apos;re both interested
                        </span>
                        <Link href={p.proposeHref} className="btn-primary !py-1.5 text-sm">
                          Send a proposal
                        </Link>
                      </>
                    ) : p.status === "declined" ? (
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">Closed</span>
                    ) : p.myResponse === "interested" ? (
                      <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
                        You&apos;re interested · waiting for {p.other.displayName.split(" ")[0]}
                      </span>
                    ) : (
                      <>
                        <form action={actionRespondToPairing}>
                          <input type="hidden" name="id" value={p.id} />
                          <input type="hidden" name="response" value="interested" />
                          <button type="submit" className="btn-primary !py-1.5 text-sm">
                            I&apos;m interested
                          </button>
                        </form>
                        <form action={actionRespondToPairing}>
                          <input type="hidden" name="id" value={p.id} />
                          <input type="hidden" name="response" value="not_now" />
                          <button type="submit" className="btn-secondary !py-1.5 text-sm">
                            Not now
                          </button>
                        </form>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
