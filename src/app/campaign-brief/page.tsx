import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CountrySelect } from "@/components/country-select";
import { BRIEF_FIELDS, BUDGET_RANGES, CAMPAIGN_GOALS, TIMINGS, brandPairings, type BrandPairing, type CampaignGoal } from "@/lib/marketing/brief";
import { briefFor, briefPartners, draftForOwner, reviewRequestFor } from "@/lib/marketing/brief-store";
import { daysLeft } from "@/lib/marketing/lifecycle";
import { currentMarketingAccount, guestKeyHash, returnEmail } from "@/lib/marketing/request";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { SPECIALTY_TAXONOMY, formatFollowers, specialtyLabel } from "@/lib/seed-data";
import { PairingCard, PlanDetails, VisualIconSvg } from "@/components/marketing/pairing-card";
import { initialsOf } from "@/components/marketing/idea-pairing";
import { timelineSegments, whyBadges, type DeliverableTile, type VisualIcon } from "@/lib/marketing/pairing-visual";
import { resolveCountry } from "@/lib/countries";
import { photoPicker } from "@/lib/marketing/result-photos";
import { getLandingContent } from "@/lib/marketing/content";
import { activeDemoProfiles } from "@/lib/marketing/demo-store";
import { demoBriefExamples, type BriefExample } from "@/lib/marketing/examples";
import { SlideImages, SlideSwitch, SliderControls, SliderGroup } from "@/components/marketing/hero-slider";
import {
  actionBriefFinishSignup,
  actionBriefReturnSignIn,
  actionBriefSignOut,
  actionBuildBrief,
  actionEditBrief,
  actionRequestIntroductions,
  actionSaveBrief,
  actionSendBriefCode,
  actionSendBriefReturnCode,
} from "./actions";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

function one(params: Params, key: string) {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<Params> }): Promise<Metadata> {
  const params = await searchParams;
  const base = {
    title: "Build your influencer campaign · Influrios",
    description: "Turn your goals into an influencer campaign brief you can review and share, with influencers who fit it.",
  };
  return one(params, "r") || one(params, "step") ? { ...base, robots: { index: false, follow: false } } : base;
}

const NAVY = "text-[#1B1464]";
const PRIMARY = "rounded-xl bg-gradient-to-r from-[#2B1C9B] to-[#4B2BD6] px-6 py-3 font-semibold text-white shadow-sm hover:from-[#24178A] hover:to-[#4024C4]";
const input = "mt-1 w-full rounded-xl border border-[#D9DDEB] bg-white px-3 py-2.5 text-base font-normal text-[#1B1464] outline-none focus:border-[#4B2BD6] focus:ring-2 focus:ring-[#E4DDFF]";
const label = "block text-sm font-semibold text-[#1B1464]";

function ErrorNote({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
      {message}
    </p>
  );
}

/** Shown only when no demo partners are available. */
const FALLBACK_BRIEF: BriefExample = {
  key: "fallback",
  title: "Launch a new salon location",
  specialty: "beauty",
  rows: [
    ["Goal", "Build awareness for the new salon location."],
    ["Influencer fit", "Local lifestyle and beauty creators aligned with the brand and its audience."],
    ["Deliverables", "In-salon content, social posts and short-form video featuring the new location."],
    ["Budget and timing", "A defined budget range and campaign window to be confirmed."],
  ],
};

function Steps({ current }: { current: 1 | 2 | 3 }) {
  const steps = ["Build a brief", "Review influencer fit", "Request introductions"];
  return (
    <ol className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3 border-t border-[#E7EAF3] pt-6">
      {steps.map((step, index) => (
        <li key={step} className="flex items-center gap-3">
          <span className={`flex h-10 w-10 items-center justify-center rounded-full font-bold ${index + 1 <= current ? "bg-[#4B2BD6] text-white" : "bg-[#EEE9FF] text-[#2B1C9B]"}`}>{index + 1}</span>
          <span className={`text-lg font-semibold ${NAVY}`}>{step}</span>
        </li>
      ))}
    </ol>
  );
}

async function Entry({ error, params }: { error: string; params: Params }) {
  const content = await getLandingContent("brief");
  const briefs = demoBriefExamples(await activeDemoProfiles().catch(() => []), 4);
  const examples = briefs.length ? briefs : [FALLBACK_BRIEF];
  return (
    <SliderGroup count={content.slides.length} intervalSeconds={content.intervalSeconds} className="bg-white">
      <div className="mx-auto max-w-[90rem] space-y-10 px-4 py-12 sm:px-6">
        <div className="grid items-start gap-10 lg:grid-cols-2">
          <div className="space-y-6">
            <h1 className={`font-display text-5xl font-bold leading-[1.02] tracking-tight sm:text-6xl ${NAVY}`}>
              {content.headline}
              {content.headlineAccent ? <span className="block text-[#4B2BD6]">{content.headlineAccent}</span> : null}
            </h1>
            <p className="text-xl text-[#3F4668]">{content.subheading}</p>
            <form action={actionBuildBrief} className="space-y-4 rounded-3xl bg-[#F4F1FF] p-6">
              {["utm_source", "utm_campaign", "utm_medium"].map((key) => (
                <input key={key} type="hidden" name={key} value={one(params, key)} />
              ))}
              <ErrorNote message={error} />
              <label className={label}>
                Website or social handle
                <input name="website" required placeholder="e.g. yourbrand.com or @yourbrand" className={input} />
              </label>
              <label className={label}>
                Industry
                <select name="specialty" required defaultValue="" className={input}>
                  <option value="" disabled>
                    Select your industry
                  </option>
                  {SPECIALTY_TAXONOMY.map((row) => (
                    <option key={row.slug} value={row.slug}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={label}>
                  Business location
                  <CountrySelect name="country" valueKind="code" required placeholder="Select a location" className={input} />
                </label>
                <label className={label}>
                  City (optional)
                  <input name="city" placeholder="Your city" className={input} />
                </label>
              </div>
              <label className={label}>
                Campaign goal
                <select name="goal" required defaultValue="" className={input}>
                  <option value="" disabled>
                    Select a goal
                  </option>
                  {CAMPAIGN_GOALS.map(([value, text]) => (
                    <option key={value} value={value}>
                      {text}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={label}>
                  Budget range (optional)
                  <select name="budget" defaultValue="" className={input}>
                    {BUDGET_RANGES.map(([value, text]) => (
                      <option key={value} value={value}>
                        {value ? `${text} per influencer` : "Select a budget range"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={label}>
                  Timing (optional)
                  <select name="timing" defaultValue="" className={input}>
                    {TIMINGS.map(([value, text]) => (
                      <option key={value} value={value}>
                        {value ? text : "Select timing"}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button type="submit" className={`w-full text-lg ${PRIMARY}`}>
                {content.ctaLabel}
              </button>
            </form>
            <p className="text-sm text-[#5B6283]">
              Saved a brief before?{" "}
              <Link href="/campaign-brief?step=return" className="font-semibold text-[#4B2BD6] underline">
                Open it
              </Link>
            </p>
          </div>
          <div className="overflow-hidden rounded-3xl border border-[#E7EAF3] bg-white shadow-sm">
            {/* Board 04 photography; no text is baked into the image. */}
            <div className="relative aspect-[768/272] w-full">
              <SlideImages slides={content.slides} className="absolute inset-0" imgClassName="object-[center_25%]" />
              <SliderControls labels={content.slides.map((slide) => slide.alt)} className="absolute bottom-3 right-4 rounded-full bg-black/35 px-3 py-1.5" />
            </div>
            <SlideSwitch
              items={examples.map((brief) => (
                <div key={brief.key} className="space-y-4 p-6">
                  <span className="inline-block rounded-full bg-[#EEE9FF] px-3 py-1 text-sm font-semibold text-[#2B1C9B]">{content.examplesTitle}</span>
                  <h2 className={`font-display text-3xl font-bold ${NAVY}`}>{brief.title}</h2>
                  <dl className="divide-y divide-[#E7EAF3]">
                    {brief.rows.map(([term, text]) => (
                      <div key={term} className="grid gap-1 py-3 sm:grid-cols-[10rem_1fr]">
                        <dt className={`font-semibold ${NAVY}`}>{term}</dt>
                        <dd className="text-[#3F4668]">{text}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            />
          </div>
        </div>
        <Steps current={1} />
      </div>
    </SliderGroup>
  );
}

/** What each goal asks of an influencer, as icon tiles. */
const GOAL_TILES: Record<CampaignGoal, DeliverableTile[]> = {
  awareness: [
    { icon: "reel", count: "2", label: "Short videos" },
    { icon: "story", count: "3", label: "Stories" },
    { icon: "post", count: "1", label: "Post" },
  ],
  launch: [
    { icon: "video", count: "1", label: "First look" },
    { icon: "reel", count: "1", label: "Review" },
    { icon: "story", count: "3", label: "Launch stories" },
  ],
  sales: [
    { icon: "video", count: "1", label: "Review video" },
    { icon: "story", count: "3", label: "Stories + link" },
    { icon: "code", count: "1", label: "Promo code" },
  ],
  visits: [
    { icon: "event", count: "1", label: "Visit" },
    { icon: "reel", count: "1", label: "Reel" },
    { icon: "story", count: "3", label: "Stories" },
  ],
  content: [
    { icon: "post", count: "6", label: "Photos" },
    { icon: "video", count: "2", label: "Videos" },
    { icon: "rights", count: "30d", label: "Usage rights" },
  ],
};

const GOAL_SHORT: Record<CampaignGoal, string> = { awareness: "Awareness", launch: "Launch buzz", sales: "Sales", visits: "Foot traffic", content: "Brand content" };
const BRIEF_WEEKS = 4;

function goalOf(value: string): CampaignGoal {
  return (CAMPAIGN_GOALS.some(([key]) => key === value) ? value : "awareness") as CampaignGoal;
}

function PairingView({ card, image, brand, goal, action }: { card: BrandPairing; image: string; brand: string; goal: CampaignGoal; action: React.ReactNode }) {
  const first = card.partner.displayName.split(" ")[0] ?? card.partner.displayName;
  const city = card.partner.place.split(", ")[0] ?? "";
  return (
    <PairingCard
      tone="light"
      image={image}
      kind="Influencer fit"
      you={{ name: brand, field: "Your brand", initials: initialsOf(brand), brand: true }}
      partner={{ name: first, field: card.partner.field, image: card.partner.image }}
      title={city ? `${first} · ${city}` : card.partner.displayName}
      line={`${card.role}.`}
      deliverables={GOAL_TILES[goal]}
      timeline={{ text: `${BRIEF_WEEKS} weeks`, segments: timelineSegments(BRIEF_WEEKS, ["Brief", "Create", goal === "launch" ? "Launch" : "Post"]) }}
      money={card.partner.money && card.partner.money.high > 0 ? { label: "Example fee per post", low: card.partner.money.low, high: card.partner.money.high } : null}
      reach={[{ name: first, value: card.partner.followers }]}
      badges={whyBadges(card.why)}
      details={
        <PlanDetails
          rows={[
            ["Their part", card.role],
            ["Fee", card.fee],
            ["Audience", card.partner.followers ? `${formatFollowers(card.partner.followers)} followers` : "Growing"],
            ["Why they fit", card.why.join(" · ")],
            ["Where", card.partner.place],
          ]}
        />
      }
      action={action}
    />
  );
}

/** The brief at a glance (approved mockup): tiles and a week strip first, the editable text behind a toggle. */
function BriefGlance({
  brief,
  image,
  pill,
  brandLine,
  draftId,
  edited,
  goal,
  audience,
  matches,
  budget,
  timing,
}: {
  brief: Record<string, string>;
  image: string;
  pill: string;
  brandLine: string;
  draftId: string;
  edited: boolean;
  goal: CampaignGoal;
  audience: string;
  matches: number;
  budget: string;
  timing: string;
}) {
  const cell = "w-full resize-y rounded-lg border border-[#E7EAF3] bg-white px-3 py-2 text-base text-[#3F4668] outline-none transition focus:border-[#4B2BD6] focus:ring-2 focus:ring-[#E4DDFF]";
  const tiles: [VisualIcon, string, string][] = [
    ["rocket", "Goal", GOAL_SHORT[goal]],
    ["target", "Audience", audience],
    ["people", "Influencers", matches ? `${matches} matches` : "Lining up"],
    ["cash", "Budget", budget],
  ];
  return (
    <div className="overflow-hidden rounded-3xl border border-[#E7EAF3] bg-white shadow-[0_8px_24px_rgba(27,20,100,0.08)]">
      <div className="relative aspect-[768/220] w-full overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover object-[center_35%]" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/45 to-transparent" />
        <p className="absolute bottom-3 left-6 text-sm font-semibold text-white drop-shadow">{brandLine}</p>
      </div>
      <div className="space-y-5 p-6 sm:p-8">
        <span className="inline-block rounded-full bg-[#EEE9FF] px-3 py-1 text-sm font-semibold text-[#2B1C9B]">{pill}</span>
        <h2 className={`font-display text-3xl font-bold sm:text-4xl ${NAVY}`}>{brief.title}</h2>
        {edited ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">Changes saved.</p> : null}
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {tiles.map(([icon, term, text]) => (
            <li key={term} className="flex flex-col gap-1 rounded-2xl bg-[#F6F4FD] p-4">
              <VisualIconSvg name={icon} size={28} className="text-[#4B2BD6]" />
              <span className="text-xs font-semibold uppercase tracking-wider text-[#5B6283]">{term}</span>
              <span className={`font-bold ${NAVY}`}>{text}</span>
            </li>
          ))}
        </ul>
        <div className="grid items-center gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <ul className="grid grid-cols-3 gap-3" aria-label="Deliverables per influencer">
            {GOAL_TILES[goal].map((tile) => (
              <li key={tile.label} className="flex flex-col items-center rounded-2xl bg-[#F1EDFF] px-1.5 py-3 text-center text-[#4B2BD6]">
                <VisualIconSvg name={tile.icon} size={26} />
                <span className={`font-display text-2xl font-bold ${NAVY}`}>{tile.count}</span>
                <span className="text-xs font-semibold text-[#3F4668]">{tile.label}</span>
              </li>
            ))}
          </ul>
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#5B6283]">
              <VisualIconSvg name="clock" size={15} />
              Timeline · {BRIEF_WEEKS} weeks{timing ? ` · starts ${timing.toLowerCase()}` : ""}
            </p>
            <div className="flex h-8 gap-[3px] overflow-hidden rounded-xl text-xs font-bold text-[#1E0B2B]">
              {timelineSegments(BRIEF_WEEKS, ["Brief", "Create", goal === "launch" ? "Launch" : "Post"]).map((segment, index) => (
                <span key={segment.label} className={`flex items-center justify-center ${["bg-[#A78BFA]", "bg-[#D7F53A]", "bg-[#FF8FB1]"][index]}`} style={{ flex: segment.weeks }}>
                  {segment.label}
                </span>
              ))}
            </div>
          </div>
        </div>
        <details className="group rounded-2xl border border-[#E7EAF3]" open={edited}>
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-semibold text-[#4B2BD6] [&::-webkit-details-marker]:hidden">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M4 20h4L19 9l-4-4L4 16z" />
            </svg>
            <span className="group-open:hidden">Edit brief text</span>
            <span className="hidden group-open:inline">Close the brief text</span>
          </summary>
          <form action={actionEditBrief} className="space-y-3 border-t border-[#E7EAF3] p-4">
            <input type="hidden" name="r" value={draftId} />
            {BRIEF_FIELDS.map(([key, text]) => (
              <label key={key} className={label}>
                {text}
                {key === "title" ? (
                  <input name={key} defaultValue={brief[key]} className={`${cell} mt-1`} />
                ) : (
                  <textarea name={key} defaultValue={brief[key]} rows={key === "openQuestions" || key === "deliverables" || key === "influencerFit" ? 3 : 2} className={`${cell} mt-1`} />
                )}
              </label>
            ))}
            <button type="submit" className={`${PRIMARY} !px-5 !py-2.5`}>
              Save changes
            </button>
          </form>
        </details>
      </div>
    </div>
  );
}

export default async function CampaignBriefPage({ searchParams }: { searchParams: Promise<Params> }) {
  const settings = await getIntakeSettings();
  if (!settings.businessIntakeEnabled) notFound();
  const params = await searchParams;
  const step = one(params, "step");
  const error = one(params, "error");

  if (step === "return" || step === "return-code") {
    const email = step === "return-code" ? await returnEmail() : "";
    return (
      <section className="mx-auto max-w-xl space-y-5 px-4 py-16 sm:px-6">
        <h1 className={`font-display text-4xl font-bold ${NAVY}`}>Open your saved brief</h1>
        <ErrorNote message={error} />
        {step === "return-code" && email ? (
          <form action={actionBriefReturnSignIn} className="space-y-3">
            <p className="text-[#3F4668]">If {email} has a saved brief, we sent it a 6-digit code.</p>
            <label className={label}>
              Code
              <input name="code" inputMode="numeric" autoComplete="one-time-code" required className={input} />
            </label>
            <button type="submit" className={`w-full ${PRIMARY}`}>
              Open my brief
            </button>
            <Link href="/campaign-brief?step=return" className="block text-center text-sm text-[#5B6283] underline">
              Use another email
            </Link>
          </form>
        ) : (
          <form action={actionSendBriefReturnCode} className="space-y-3">
            <label className={label}>
              Email
              <input name="email" type="email" autoComplete="email" required className={input} />
            </label>
            <button type="submit" className={`w-full ${PRIMARY}`}>
              Email me a verification code
            </button>
          </form>
        )}
      </section>
    );
  }

  const id = one(params, "r");
  const account = await currentMarketingAccount();
  const draft = id ? await draftForOwner(id, { guestKeyHash: await guestKeyHash(), accountId: account?.id ?? null }) : null;
  if (!draft) return <Entry error={id ? "This brief has expired or belongs to another browser. Build it again." : error} params={params} />;

  const brief = briefFor(draft);
  const result = await briefPartners(draft);
  const goal = goalOf(draft.goal);
  const cards = brandPairings(goal, result.influencers);
  const saved = Boolean(draft.accountId && account && draft.accountId === account.id);
  const review = saved && account ? await reviewRequestFor(draft.id, account.id) : null;
  const photo = photoPicker(await activeDemoProfiles().catch(() => []), draft.specialty);
  const heroImage = photo("", [draft.specialty]);

  return (
    <section className="bg-[radial-gradient(60%_40%_at_85%_0%,#EEE9FF_0%,transparent_70%)] bg-white">
      <div className="mx-auto max-w-[90rem] space-y-10 px-4 py-12 sm:px-6">
        {/* Board 04 layout: heading and steps, the brief as the example-brief card, the save panel beside it. */}
        <div className="space-y-3">
          <h1 className={`font-display text-5xl font-bold leading-[1.02] tracking-tight sm:text-6xl ${NAVY}`}>
            Your campaign <span className="text-[#4B2BD6]">brief</span>
          </h1>
          <p className="text-xl text-[#3F4668]">Review it, edit anything, and see the influencers who fit.</p>
        </div>
        <Steps current={saved ? (review ? 3 : 2) : 2} />
        <div id="brief" className="scroll-mt-24 grid items-start gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <BriefGlance
            brief={brief}
            image={heroImage}
            pill={saved ? "Saved brief" : "Private draft"}
            brandLine={`For ${draft.brandName} · ${specialtyLabel(draft.specialty)}`}
            draftId={draft.id}
            edited={Boolean(one(params, "edited"))}
            goal={goal}
            audience={[specialtyLabel(draft.specialty), draft.city || resolveCountry(draft.country)?.name || draft.country].filter(Boolean).join(" · ")}
            matches={cards.length}
            budget={draft.budgetMax > 0 ? `$${draft.budgetMin.toLocaleString("en-US")}–$${draft.budgetMax.toLocaleString("en-US")} each` : "Open"}
            timing={TIMINGS.find(([value]) => value && value === draft.timing)?.[1] ?? ""}
          />

          <div id="save" className="scroll-mt-24 h-fit space-y-4 rounded-3xl bg-[#F4F1FF] p-7 lg:sticky lg:top-24">
            {saved && account ? (
              <>
                {step === "saved" ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">Your brief is saved.</p> : null}
                <h2 className={`font-display text-3xl font-bold ${NAVY}`}>Run this campaign on Influrios</h2>
                <p className="text-[#3F4668]">
                  Your brief is saved for {Math.max(0, daysLeft(account.endsAt, new Date()))} more days. Return before your temporary account expires.
                </p>
                <ErrorNote message={error} />
                {one(params, "later") ? null : (
                  <>
                    <form action={actionBriefFinishSignup}>
                      <button type="submit" className={`w-full text-lg ${PRIMARY}`}>
                        Finish signup
                      </button>
                    </form>
                    <Link href={`/campaign-brief?r=${draft.id}&later=1#save`} className="block text-center text-sm font-semibold text-[#4B2BD6] underline">
                      Maybe later
                    </Link>
                  </>
                )}
                {settings.businessReviewEnabled ? (
                  review ? (
                    <p className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-[#2B1C9B]">Request received for review.</p>
                  ) : (
                    <form action={actionRequestIntroductions} className="space-y-1 border-t border-[#E0DAF7] pt-4">
                      <input type="hidden" name="r" value={draft.id} />
                      <button type="submit" className="w-full rounded-xl border-2 border-[#4B2BD6] bg-white px-6 py-3 font-semibold text-[#2B1C9B] hover:bg-[#EEE9FF]">
                        Request introductions
                      </button>
                      <p className="text-xs text-[#5B6283]">The Influrios team reviews your brief and suggests influencers. Nobody is contacted until you agree.</p>
                    </form>
                  )
                ) : null}
                <form action={actionBriefSignOut}>
                  <button type="submit" className="text-xs text-[#5B6283] underline">
                    Sign out of this page
                  </button>
                </form>
              </>
            ) : (
              <>
                <h2 className={`font-display text-3xl font-bold ${NAVY}`}>Save my brief</h2>
                <p className="text-[#3F4668]">Free. We keep it for {settings.temporaryDays} days in a temporary account and email you a link back.</p>
                <ErrorNote message={step === "code" || one(params, "member") ? error : ""} />
                {one(params, "member") ? (
                  <p className="rounded-xl bg-white p-4 text-sm text-[#1B1464]">
                    This email already has an Influrios account.{" "}
                    <Link href="/login" className="font-semibold text-[#4B2BD6] underline">
                      Sign in
                    </Link>{" "}
                    to plan campaigns there.
                  </p>
                ) : step === "code" ? (
                  <form action={actionSaveBrief} className="space-y-3">
                    <input type="hidden" name="r" value={draft.id} />
                    <label className={label}>
                      Code from your email
                      <input name="code" inputMode="numeric" autoComplete="one-time-code" required className={input} />
                    </label>
                    <button type="submit" className={`w-full text-lg ${PRIMARY}`}>
                      Verify email
                    </button>
                    <Link href={`/campaign-brief?r=${draft.id}#save`} className="block text-center text-sm text-[#5B6283] underline">
                      Send a new code
                    </Link>
                  </form>
                ) : (
                  <form action={actionSendBriefCode} className="space-y-3">
                    <input type="hidden" name="r" value={draft.id} />
                    <label className={label}>
                      Email
                      <input name="email" type="email" autoComplete="email" required placeholder="you@yourbrand.com" className={input} />
                    </label>
                    <button type="submit" className={`w-full text-lg ${PRIMARY}`}>
                      Email me a verification code
                    </button>
                  </form>
                )}
              </>
            )}
            <ul className="space-y-2 border-t border-[#E0DAF7] pt-4 text-sm text-[#3F4668]">
              {["Your brief stays private until you share it", "Influencers are matched to your industry and market", "Nobody is contacted until you agree"].map((line) => (
                <li key={line} className="flex gap-2">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#4B2BD6" strokeWidth="2.4" aria-hidden className="mt-0.5 shrink-0">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                  {line}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="space-y-6">
          <div>
            <h2 className={`font-display text-4xl font-bold tracking-tight ${NAVY}`}>{result.title}</h2>
            <p className="mt-1 text-lg text-[#3F4668]">{result.line}</p>
          </div>
          <ErrorNote message={error && !step && !one(params, "member") ? error : ""} />
          {cards.length ? (
            <ul className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
              {cards.map((card) => (
                <PairingView
                  key={card.partner.id}
                  card={card}
                  image={photo(card.partner.id)}
                  brand={draft.brandName}
                  goal={goal}
                  action={
                    <a href="#save" className={`block w-full text-center ${PRIMARY}`}>
                      {saved && settings.businessReviewEnabled ? "Request introductions" : "Shortlist"}
                    </a>
                  }
                />
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl bg-[#F4F1FF] p-5 text-[#3F4668]">
              We are lining up influencers for {specialtyLabel(draft.specialty).toLowerCase()}. Save your brief and we will email you when they are ready.
            </p>
          )}
          <p className="text-sm text-[#5B6283]">Matches with real influencers open up as influencers join Influrios.</p>
        </div>
        <Link href="/campaign-brief" className="inline-block text-sm text-[#5B6283] underline">
          Build another brief
        </Link>
      </div>
    </section>
  );
}
