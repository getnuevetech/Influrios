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
          Groups of 2–3 influencers whose fields and audiences fit with yours, with a report on what the collaboration
          could bring each of you. Your answer stays private until everyone says yes; then any of you can set it up.
        </p>
      </div>

      {params.error ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{params.error}</div>
      ) : params.answered === "connected" ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Everyone is interested. Set up the collaboration when you&apos;re ready.
        </div>
      ) : params.answered === "notified" ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Thanks. We&apos;ll let you know when the others answer.
        </div>
      ) : params.answered === "declined" ? (
        <div className="rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted">
          Got it. We won&apos;t suggest this group again.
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
          {pairings.map((p) => {
            const waitingFor = p.others.filter((other) => !other.answered).map((other) => other.displayName.split(" ")[0]);
            const report = p.report;
            return (
              <li key={p.id} className="card-surface p-5">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex -space-x-3">
                    {p.others.map((other) =>
                      other.image ? (
                        <Image key={other.slug} src={other.image} alt="" width={48} height={48} className="h-12 w-12 rounded-full border-2 border-white object-cover" />
                      ) : (
                        <div key={other.slug} className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-white bg-lavender font-display font-bold text-violet">
                          {other.displayName.slice(0, 1)}
                        </div>
                      ),
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-indigo">
                      You and{" "}
                      {p.others.map((other, index) => (
                        <span key={other.slug}>
                          {index > 0 ? (index === p.others.length - 1 ? " and " : ", ") : ""}
                          <Link href={`/c/${other.slug}`} className="hover:underline">
                            {other.displayName}
                          </Link>
                        </span>
                      ))}
                      <span className="ml-2 rounded-full bg-lavender px-2 py-0.5 text-xs font-semibold text-violet">{p.score}% match</span>
                    </p>
                    <p className="text-sm text-muted">{p.others.map((other) => [other.title, other.city].filter(Boolean).join(" · ")).join(" | ")}</p>
                  </div>
                </div>
                <p className="mt-3 text-sm text-ink">{report?.summary ?? p.explanation}</p>
                {report ? (
                  <details className="group mt-3 rounded-xl border border-border bg-white p-3 text-sm">
                    <summary className="cursor-pointer list-none font-semibold text-violet [&::-webkit-details-marker]:hidden">
                      <span className="group-open:hidden">See the opportunity report</span>
                      <span className="hidden group-open:inline">Hide the opportunity report</span>
                    </summary>
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">
                      <div>
                        <p className="font-semibold text-indigo">What&apos;s in it for you</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
                          {(report.memberBenefits[slug ?? ""] ?? []).map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="font-semibold text-indigo">Combined audience</p>
                        <p className="text-muted">
                          About {report.combinedAudience.toLocaleString("en-US")} followers. {report.audienceOverlap}
                        </p>
                      </div>
                      <div>
                        <p className="font-semibold text-indigo">Content you could make together</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
                          {report.contentIdeas.map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="font-semibold text-indigo">Business opportunities</p>
                        <p className="text-muted">
                          {report.industries.length ? `Industries: ${report.industries.join(", ")}.` : ""}{" "}
                          {report.brandTypes.length ? `Brands that hire groups like yours: ${report.brandTypes.join("; ")}.` : ""}
                        </p>
                        {report.earningRange.high > 0 ? (
                          <p className="mt-1 text-muted">
                            One joint brand deal could be worth about{" "}
                            <span className="font-semibold text-indigo">
                              {report.earningRange.low.toLocaleString("en-US")}–{report.earningRange.high.toLocaleString("en-US")} {report.earningRange.currency}
                            </span>
                            . <span className="text-xs">{report.earningRange.basis}</span>
                          </p>
                        ) : null}
                      </div>
                      <div>
                        <p className="font-semibold text-indigo">Why collaborate</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
                          {report.whyCollaborate.map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="font-semibold text-indigo">Things to agree first</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
                          {report.risks.map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </details>
                ) : p.reasons.length ? (
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted">
                    {p.reasons.slice(0, 4).map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {p.status === "connected" ? (
                    <>
                      <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">Everyone is interested</span>
                      <Link href={`/collaboration/peer/new?pairing=${p.id}`} className="btn-primary !py-1.5 text-sm">
                        Set up the collaboration
                      </Link>
                    </>
                  ) : p.status === "declined" || p.status === "expired" ? (
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">Closed</span>
                  ) : p.myResponse === "interested" ? (
                    <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
                      You&apos;re interested · waiting for {waitingFor.join(" and ") || "the others"}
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
                      {p.expiresAt ? <span className="text-xs text-muted">Open until {p.expiresAt.toISOString().slice(0, 10)}</span> : null}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
