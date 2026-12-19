import { startValue, type LandingView } from "@/lib/marketing/landing-pages";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { CountrySelect } from "@/components/country-select";
import { BRIEF_FIELDS, BUDGET_RANGES, CAMPAIGN_GOALS, TIMINGS, type Brief } from "@/lib/marketing/brief";
import { briefFitPartners, briefFor, draftForOwner, fitCities, reviewRequestFor, type FitFilters } from "@/lib/marketing/brief-store";
import type { PossiblePartner } from "@/lib/marketing/demo";
import { IDEAS_PLATFORMS } from "@/lib/marketing/ideas";
import { daysLeft } from "@/lib/marketing/lifecycle";
import { currentMarketingAccount, guestKeyHash, returnEmail } from "@/lib/marketing/request";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { formatFollowers, specialtyLabel } from "@/lib/seed-data";
import { getSpecialtyCatalog } from "@/lib/specialty-catalog";
import { resolveCountry } from "@/lib/countries";
import { photoPicker } from "@/lib/marketing/result-photos";
import { whyBadges } from "@/lib/marketing/pairing-visual";
import { VisualIconSvg } from "@/components/marketing/pairing-card";
import { activeDemoProfiles } from "@/lib/marketing/demo-store";
import { briefHeroSlides, campaignCard, demoBriefExamples, influencerPhotoFor, ownBriefHeroSlides, type BriefExample } from "@/lib/marketing/examples";
import { SlideImages, SlideSwitch, SliderControls, SliderGroup } from "@/components/marketing/hero-slider";
import { introFormHref, introHref, showIntro } from "@/lib/marketing/intro";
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
import { renderWording } from "@/lib/wording/render";
import { getWording } from "@/lib/wording/store";


type Params = Record<string, string | string[] | undefined>;

function one(params: Params, key: string) {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}


/* Petrol-teal design (approved 2026-12-11): teal bands with an amber sweep, mint page, amber actions. */
const INK = "text-[#0B2E33]";
const AMBER = "rounded-xl bg-[#F8C146] px-6 py-3 font-bold text-[#0B2E33] shadow-sm transition hover:bg-[#FAD06B]";
const field = "mt-1.5 w-full rounded-xl border border-[#B9DCD5] bg-white px-3.5 py-2.5 text-base text-[#0B2E33] outline-none placeholder:text-[#6B8C8A] focus:border-[#12A391] focus:ring-2 focus:ring-[#12A391]/25";
const label = `block text-[15px] font-bold ${INK}`;
const BAND = "bg-[radial-gradient(55%_90%_at_78%_10%,#18B39D_0%,transparent_60%),linear-gradient(135deg,#062F34_0%,#0B5257_50%,#0E6F69_100%)]";
const NOTES_COOKIE = "mb_brief_notes";

function ErrorNote({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
      {message}
    </p>
  );
}

/** The amber sweep at the right edge of every teal band. */
function AmberSweep({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute inset-y-0 right-0 w-[38%] ${className}`}
      style={{ background: "linear-gradient(160deg, transparent 0%, transparent 52%, #F8C146 52.2%, #F6B23A 100%)", clipPath: "ellipse(70% 95% at 100% 100%)", opacity: 0.95 }}
    />
  );
}

const STEPS = ["Build a brief", "Review influencer fit", "Request introductions"] as const;

function Check() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Build a brief → Review influencer fit → Request introductions. */
function Stepper({ current, done = current - 1, stacked = false }: { current: 1 | 2 | 3; done?: number; stacked?: boolean }) {
  return (
    <ol className="flex flex-wrap items-start gap-x-3 gap-y-3 text-white" aria-label="Steps">
      {STEPS.map((step, index) => {
        const n = index + 1;
        const isDone = n <= done;
        const isCurrent = n === current && !isDone;
        return (
          <li key={step} className={`flex items-center gap-3 ${stacked ? "flex-col text-center" : ""}`} aria-current={isCurrent ? "step" : undefined}>
            <span className="flex items-center gap-3">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-bold ${isDone ? "bg-white text-[#0B5257]" : isCurrent ? "bg-[#F8C146] text-[#0B2E33]" : "border-2 border-white/80 text-white"}`}
              >
                {isDone ? <Check /> : n}
              </span>
              {!stacked ? <span className={`font-semibold ${isCurrent ? "text-[#F8C146]" : ""}`}>{step}</span> : null}
              {!stacked && n < 3 ? <span className="hidden h-0.5 w-16 bg-white/70 sm:block" aria-hidden /> : null}
            </span>
            {stacked ? <span className={`max-w-[9rem] text-sm leading-tight ${isCurrent ? "font-bold" : "text-white/90"}`}>{step}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** Shown only when no demo partners are available. */
const FALLBACK_BRIEF: BriefExample = {
  key: "fallback",
  title: "Ivory Lane Devices: new tech launch",
  specialty: "tech",
  rows: [
    ["Goal", "Build launch awareness in Mombasa."],
    ["Influencer fit", "Tech reviewers and demo specialists."],
    ["Deliverables", "Short videos, Stories and one review."],
    ["Budget and timing", "Example budget · 4 weeks"],
  ],
};

/** The headline with its last word in amber, as on the approved design, unless admin set an accent line. */
function Headline({ headline, accent }: { headline: string; accent: string }) {
  if (accent)
    return (
      <>
        {headline} <span className="text-[#F8C146]">{accent}</span>
      </>
    );
  const at = headline.lastIndexOf(" ");
  if (at < 0) return <>{headline}</>;
  return (
    <>
      {headline.slice(0, at)} <span className="text-[#F8C146]">{headline.slice(at + 1)}</span>
    </>
  );
}

const formHref = (landing: LandingView, params: Params) => introFormHref(landing.path, params);
const introBackHref = (landing: LandingView, params: Params) => introHref(landing.path, params);

/** Step icons from the approved design, in order; admin edits the step text. */
const INTRO_ICONS: { icon: React.ReactNode }[] = [
  {
    icon: (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden>
        <rect x="6" y="6" width="40" height="50" rx="8" stroke="#0E7C70" strokeWidth="4" />
        <path d="M15 20h22M15 29h22M15 38h12" stroke="#0E7C70" strokeWidth="4" strokeLinecap="round" />
        <path d="M34 52l3-10 16-16a4.2 4.2 0 0 1 6 6L43 48z" fill="#F8C146" stroke="#F6B23A" strokeWidth="2" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    icon: (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden>
        <circle cx="18" cy="19" r="7" fill="#0E7C70" />
        <path d="M4 46c0-9 6-15 14-15 5 0 9 2 11 5-3 3-5 6-5 10z" fill="#0E7C70" />
        <circle cx="35" cy="14" r="8" fill="#0E7C70" />
        <path d="M22 44c1-11 7-18 15-18 6 0 10 3 12 7-7 1-12 6-13 11z" fill="#0E7C70" />
        <circle cx="47" cy="43" r="9" stroke="#F6B23A" strokeWidth="4.5" />
        <path d="M54 50l7 7" stroke="#F6B23A" strokeWidth="5" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    icon: (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden>
        <path d="M58 6L6 27l20 9 9 21z" stroke="#0E7C70" strokeWidth="4.5" strokeLinejoin="round" />
        <path d="M58 6L26 36" stroke="#0E7C70" strokeWidth="4.5" strokeLinecap="round" />
      </svg>
    ),
  },
];

/**
 * The hero photos and, index for index, the example brief beside each. The built-in page pairs each brief with
 * a photo of its own field (or an admin photo tagged with that field). A page made in Marketing > Landing pages
 * shows its own photos, every one in the admin's order, each with a brief of its tagged field or the next one.
 */
function heroPairs(landing: LandingView, briefs: BriefExample[], photoFor?: (specialty: string) => string) {
  if (landing.pageId) {
    const own = ownBriefHeroSlides(briefs, landing.content.slides);
    if (own.slides.length) return { heroSlides: own.slides, examples: own.briefs };
  }
  return { heroSlides: briefHeroSlides(briefs, landing.content.slides, photoFor), examples: briefs };
}

/** The intro before the form (approved design): an auto-playing photo hero with a matching example campaign, then the three steps. */
async function Intro({ params, landing }: { landing: LandingView; params: Params }) {
  const content = landing.content;
  const intro = content.intro;
  const briefs = demoBriefExamples(await activeDemoProfiles().catch(() => []), 4);
  // Each photo shows an influencer of its own example campaign's field, so the two always slide together and match.
  const { heroSlides, examples } = heroPairs(landing, briefs.length ? briefs : [FALLBACK_BRIEF], influencerPhotoFor);
  return (
    <>
      <SliderGroup count={heroSlides.length} intervalSeconds={content.intervalSeconds} className="relative overflow-hidden bg-[#062F34] text-white">
        {/* Photo: below the text on phones, filling the right of the hero on wide screens. */}
        <div className="relative aspect-[4/3] w-full sm:aspect-[16/9] lg:absolute lg:inset-y-0 lg:right-0 lg:aspect-auto lg:w-[58%]">
          <SlideImages slides={heroSlides} className="absolute inset-0" imgClassName="object-[50%_22%]" />
        </div>
        {/* The teal panel with its curved edge, over the photo's left side. */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 hidden w-[53%] bg-[#0B5257] lg:block"
          style={{ clipPath: "ellipse(100% 140% at 0% 40%)" }}
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 hidden w-[50%] bg-[linear-gradient(160deg,#062F34_0%,#073B3F_60%,#0A4A4C_100%)] lg:block"
          style={{ clipPath: "ellipse(100% 140% at 0% 40%)" }}
        />
        <div className="relative mx-auto grid max-w-[90rem] px-4 sm:px-6 lg:min-h-[36rem] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div className="order-first space-y-6 py-10 lg:py-20">
            <h1 className="font-display text-5xl font-extrabold leading-[1.02] tracking-tight drop-shadow sm:text-6xl xl:text-[4rem]">
              {intro.headlineAccent ? (
                <>
                  {intro.headline}
                  <br />
                  <span className="text-[#F8C146]">{intro.headlineAccent}</span>
                </>
              ) : (
                <Headline headline={intro.headline} accent="" />
              )}
            </h1>
            <p className="max-w-xl text-xl leading-snug text-white/90 sm:text-2xl">{intro.subheading}</p>
            <div className="flex flex-wrap items-center gap-x-8 gap-y-4 pt-2">
              <Link href={formHref(landing, params)} className={`inline-flex items-center gap-2 text-xl ${AMBER} !px-8 !py-4`}>
                {intro.ctaLabel}
                <span aria-hidden>→</span>
              </Link>
              {intro.secondaryLabel ? (
                <Link href={`${landing.path}?step=return`} className="text-lg font-semibold text-white underline decoration-2 underline-offset-[6px]">
                  {intro.secondaryLabel}
                </Link>
              ) : null}
            </div>
          </div>
          <div className="relative hidden items-end justify-end pb-10 lg:flex">
            <div className="w-full max-w-md rounded-2xl bg-[#FFF8EA] px-6 py-4 text-[#0B2E33] shadow-2xl shadow-black/30">
              <SlideSwitch
                items={examples.map((brief, index) => {
                  const card = campaignCard(brief);
                  return (
                    <div key={`${brief.key}-${index}`}>
                      <p className="flex items-center gap-2 font-bold">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#F8C146]">
                          <VisualIconSvg name="spark" size={14} />
                        </span>
                        {intro.exampleLabel}
                      </p>
                      <p className="mt-1 font-display text-2xl font-extrabold leading-tight">{card.campaign}</p>
                      <p className="mt-1 text-[#2B4A4E]">{card.tags.join(" · ")}</p>
                    </div>
                  );
                })}
              />
            </div>
          </div>
        </div>
        <div className="relative mx-auto max-w-[90rem] px-4 pb-8 sm:px-6 lg:hidden">
          <div className="rounded-2xl bg-[#FFF8EA] px-5 py-4 text-[#0B2E33] shadow-2xl shadow-black/30">
            <SlideSwitch
              items={examples.map((brief, index) => {
                const card = campaignCard(brief);
                return (
                  <div key={`${brief.key}-${index}`}>
                    <p className="font-bold">{intro.exampleLabel}</p>
                    <p className="mt-1 font-display text-xl font-extrabold leading-tight">{card.campaign}</p>
                    <p className="mt-1 text-sm text-[#2B4A4E]">{card.tags.join(" · ")}</p>
                  </div>
                );
              })}
            />
          </div>
        </div>
        <SliderControls labels={heroSlides.map((slide) => slide.alt)} className="absolute right-4 top-4 rounded-full bg-black/35 px-3 py-1.5" />
      </SliderGroup>
      <section className="bg-[#FBF3E4] text-[#0B2E33]">
        <div className="mx-auto max-w-[90rem] px-4 py-14 sm:px-6">
          {intro.stepsTitle ? (
            <h2 id="brief-how" className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
              {intro.stepsTitle}
            </h2>
          ) : null}
          <ol className={`grid gap-8 md:gap-0 ${intro.stepsTitle ? "mt-10" : ""} ${intro.steps.length === 4 ? "md:grid-cols-4" : intro.steps.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"}`} aria-label={intro.stepsTitle || "How it works"}>
            {intro.steps.map((step, index) => (
              <li key={index} className={`flex items-center gap-5 ${index ? "md:border-l md:border-[#E7D3AE] md:pl-8" : ""} md:pr-6`}>
                <span className="shrink-0">{INTRO_ICONS[index % INTRO_ICONS.length]!.icon}</span>
                <span>
                  <span className="block font-display text-2xl font-bold">{step.title}</span>
                  <span className="mt-1 block text-lg text-[#2B4A4E]">{step.line}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}

async function Entry({ error, params, landing }: { landing: LandingView; error: string; params: Params }) {
  const content = landing.content;
  const briefs = demoBriefExamples(await activeDemoProfiles().catch(() => []), 4);
  // Each photo is paired with its own example brief, so the two always slide together and match.
  const { heroSlides, examples } = heroPairs(landing, briefs.length ? briefs : [FALLBACK_BRIEF]);
  return (
    <SliderGroup count={heroSlides.length} intervalSeconds={content.intervalSeconds} className={`relative overflow-hidden text-white ${BAND}`}>
      <AmberSweep className="top-[30%]" />
      <div className="relative mx-auto grid max-w-[90rem] items-start gap-10 px-4 pb-8 pt-10 sm:px-6 lg:grid-cols-2 lg:pt-12">
        <div className="space-y-5">
          <Link href={introBackHref(landing, params)} className="inline-flex items-center gap-1.5 font-semibold text-white/90 underline-offset-4 hover:underline">
            <span aria-hidden>←</span> Back
          </Link>
          <h1 className="font-display text-5xl font-extrabold leading-[1.02] tracking-tight drop-shadow sm:text-6xl">
            {landing.pageId ? <Headline headline={content.headline} accent={content.headlineAccent} /> : <Headline headline="Build your influencer" accent="campaign" />}
          </h1>
          <p className="text-xl text-white/90 sm:text-2xl">{landing.pageId ? content.subheading : "Turn your goals into a brief you can review and share."}</p>
          <BriefEntryForm landing={landing} params={params} error={error} ctaLabel={content.ctaLabel} />
        </div>
        <div className="relative space-y-4">
          <div className="relative aspect-[712/420] w-full overflow-hidden rounded-3xl shadow-2xl shadow-black/30">
            {/* One photo per example brief: an admin slide tagged with the brief's field, else that field's photo. */}
            <SlideImages slides={heroSlides} className="absolute inset-0" imgClassName="object-center" />
            <SliderControls labels={heroSlides.map((slide) => slide.alt)} className="absolute bottom-3 right-4 rounded-full bg-black/35 px-3 py-1.5" />
          </div>
          <div className="rounded-3xl bg-white p-6 text-[#0B2E33] shadow-2xl shadow-black/25">
            <SlideSwitch
              items={examples.map((brief, index) => (
                <div key={`${brief.key}-${index}`} className="space-y-3">
                  <span className="inline-block rounded-lg bg-[#CDEFE7] px-3 py-1 text-base font-bold text-[#0B2E33]">Example brief</span>
                  <h2 className="font-display text-3xl font-bold leading-tight">{brief.title}</h2>
                  <dl className="divide-y divide-[#DCE7E5] border-t border-[#DCE7E5]">
                    {brief.rows.map(([term, text]) => (
                      <div key={term} className="grid gap-1 py-2.5 sm:grid-cols-[11rem_1fr]">
                        <dt className="font-bold">{term}</dt>
                        <dd className="text-[#2B4A4E]">{text}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            />
          </div>
        </div>
      </div>
      <nav className="relative border-t border-white/10 bg-[#062A2E]" aria-label="How it works">
        <ol className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-10 gap-y-2 px-4 py-4 text-lg font-bold sm:text-xl">
          {STEPS.map((step, index) => (
            <li key={step} className="flex items-center gap-10">
              {step}
              {index < 2 ? <span className="hidden h-7 w-px bg-white/60 sm:block" aria-hidden /> : null}
            </li>
          ))}
        </ol>
      </nav>
    </SliderGroup>
  );
}

type Draft = NonNullable<Awaited<ReturnType<typeof draftForOwner>>>;

function placeOf(draft: Pick<Draft, "city" | "country">) {
  return [draft.city, resolveCountry(draft.country)?.name ?? draft.country].filter(Boolean).join(", ");
}

/** Brief title, place and the three steps, on the teal band (request design). */
function BriefBand({ brief, place, current, done, title, line }: { brief: Brief; place: string; current: 1 | 2 | 3; done?: number; title: string; line: string }) {
  return (
    <section className={`relative overflow-hidden text-white ${BAND}`}>
      <AmberSweep />
      <div className="relative mx-auto max-w-[90rem] space-y-5 px-4 py-10 sm:px-6">
        <div className="border-l-4 border-[#F8C146] pl-5">
          <p className="text-sm font-bold uppercase tracking-wider text-white/90">Business campaign brief</p>
          <p className="text-2xl font-bold">{brief.title}</p>
          {place ? (
            <p className="mt-0.5 flex items-center gap-1.5 text-white/90">
              <VisualIconSvg name="pin" size={18} />
              {place}
            </p>
          ) : null}
        </div>
        <Stepper current={current} done={done} />
        <div>
          <h1 className="font-display text-5xl font-extrabold tracking-tight sm:text-6xl">{title}</h1>
          <p className="mt-2 text-xl text-white/90 sm:text-2xl">{line}</p>
        </div>
      </div>
    </section>
  );
}

/** Step 2 (approved design): the campaign context, filters and the example shortlist. */
async function FitView({ draft, params, landing }: { landing: LandingView; draft: Draft; params: Params }) {
  const specialtyCatalog = await getSpecialtyCatalog();
  const brief = briefFor(draft);
  const filtered = one(params, "filter") === "1";
  let filters: FitFilters = filtered
    ? { specialty: one(params, "fs"), country: one(params, "fc"), city: one(params, "fcity"), platform: one(params, "fp") }
    : { specialty: draft.specialty, country: draft.country, city: draft.city, platform: "" };
  let partners: PossiblePartner[] = await briefFitPartners(draft, filters);
  let widened = "";
  if (!filtered) {
    // First visit: the brief's own field and place, widened step by step until a few examples show.
    const wider: [FitFilters, string][] = [
      [{ ...filters, city: "" }, `all of ${resolveCountry(draft.country)?.name ?? draft.country}`],
      [{ ...filters, city: "", country: "" }, "every country"],
    ];
    for (const [next, text] of wider) {
      if (partners.length >= 2) break;
      filters = next;
      widened = text;
      partners = await briefFitPartners(draft, filters);
    }
  }
  const cities = await fitCities(filters.country);
  if (filters.city && !cities.some((city) => city.toLowerCase() === filters.city.toLowerCase())) cities.unshift(filters.city);
  const demos = await activeDemoProfiles().catch(() => []);
  const photo = photoPicker(demos, draft.specialty);
  const byId = new Map(demos.map((demo) => [demo.id, demo]));
  const base = `${landing.path}?r=${draft.id}`;

  return (
    <div className="bg-[#E3F5F1] pb-12">
      <section className={`relative overflow-hidden text-white ${BAND}`}>
        <AmberSweep className="top-[62%]" />
        <div className="relative mx-auto flex max-w-[90rem] flex-wrap items-start justify-between gap-8 px-4 py-10 sm:px-6">
          <div>
            <h1 className="font-display text-5xl font-extrabold tracking-tight sm:text-6xl">Review influencer fit</h1>
            <p className="mt-2 text-2xl text-white/95">
              {draft.brandName}
              {placeOf(draft) ? ` · ${placeOf(draft)}` : ""}
            </p>
            <Link href={`${base}&view=edit`} className="mt-3 inline-block text-lg font-semibold underline underline-offset-4">
              Edit brief
            </Link>
          </div>
          <Stepper current={2} stacked />
        </div>
      </section>

      <div className="mx-auto max-w-[90rem] space-y-6 px-4 pt-6 sm:px-6">
        {widened && partners.length ? (
          <p className="rounded-xl bg-white px-4 py-2.5 text-[#2B4A4E]">
            Few example profiles match {draft.city || "your city"} yet, so this shortlist includes {widened}.
          </p>
        ) : null}
        {one(params, "edited") ? <p className="rounded-xl bg-emerald-50 px-4 py-2.5 font-semibold text-emerald-800">Your brief changes are saved.</p> : null}
        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-[#A9D6CD] bg-[#C9EAE3] px-5 py-3.5 text-[#0B2E33]">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v6M12 7.5v.5" />
          </svg>
          <span className="hidden h-7 w-px bg-[#0B2E33]/40 sm:block" aria-hidden />
          <p className="text-lg font-bold">Example shortlist</p>
          <p className="text-[#2B4A4E]">Profiles shown here illustrate how matching works. Matches with real influencers open up as influencers join Influrios.</p>
        </div>

        <div className="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <form method="get" action={landing.path} className="space-y-4 rounded-3xl bg-white p-6 shadow-sm lg:sticky lg:top-24">
            <input type="hidden" name="r" value={draft.id} />
            <input type="hidden" name="filter" value="1" />
            <h2 className={`font-display text-3xl font-bold ${INK}`}>Filters</h2>
            <label className={label}>
              Specialty
              <select name="fs" defaultValue={filters.specialty} className={field}>
                <option value="">Any specialty</option>
                {specialtyCatalog.map((row) => (
                  <option key={row.slug} value={row.slug}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              Country
              <CountrySelect name="fc" valueKind="code" placeholder="Any country" defaultValue={filters.country} className={field} />
            </label>
            <label className={label}>
              City
              <select name="fcity" defaultValue={filters.city} className={field}>
                <option value="">Any city</option>
                {cities.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              Platform
              <select name="fp" defaultValue={filters.platform} className={field}>
                <option value="">Any platform</option>
                {IDEAS_PLATFORMS.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={`w-full ${AMBER}`}>
              Show influencers
            </button>
            <Link href={`${base}&filter=1`} className="inline-block font-semibold text-[#0B6F67] underline underline-offset-4">
              Clear filters
            </Link>
          </form>

          <div className="rounded-3xl bg-white p-6 shadow-sm">
            <h2 className={`font-display text-3xl font-bold ${INK}`}>Suggested influencer fit</h2>
            {partners.length ? (
              <ul className="mt-5 grid gap-5 md:grid-cols-2">
                {partners.map((partner) => {
                  const demo = byId.get(partner.id);
                  const real = partner.image && !partner.image.startsWith("data:");
                  const platforms = demo?.socials.map((social) => IDEAS_PLATFORMS.find(([value]) => value === social.platform)?.[1] ?? social.platform) ?? [];
                  return (
                    <li key={partner.id} className="overflow-hidden rounded-2xl border border-[#DCE7E5] bg-white">
                      <div className="relative h-60 overflow-hidden">
                        {real ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={partner.image} alt="" className="absolute inset-0 h-full w-full object-cover" />
                        ) : (
                          <>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={photo(partner.id)} alt="" className="absolute inset-0 h-full w-full object-cover" />
                            <span className="absolute inset-0 bg-gradient-to-t from-[#062F34]/70 via-[#062F34]/10 to-transparent" />
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={partner.image} alt="" width={132} height={132} className="absolute bottom-4 left-1/2 h-32 w-32 -translate-x-1/2 rounded-full border-4 border-white bg-white shadow-xl" />
                          </>
                        )}
                      </div>
                      <div className="space-y-1.5 p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className={`font-display text-2xl font-bold ${INK}`}>{partner.displayName}</h3>
                          <span className="rounded-full bg-[#CDEFE7] px-3 py-1 text-sm font-semibold text-[#0B2E33]">Example profile</span>
                        </div>
                        <p className="text-[#2B4A4E]">{partner.title || `${partner.field} creator`}</p>
                        <p className="text-sm text-[#4B6B69]">
                          {[partner.field, partner.place, partner.followers ? `${formatFollowers(partner.followers)} followers` : ""].filter(Boolean).join(" · ")}
                        </p>
                        <details className="group pt-1">
                          <summary className="cursor-pointer list-none font-semibold text-[#0B6F67] underline underline-offset-4 [&::-webkit-details-marker]:hidden">
                            <span className="group-open:hidden">View example</span>
                            <span className="hidden group-open:inline">Hide example</span>
                          </summary>
                          <dl className="mt-3 space-y-2 rounded-xl bg-[#F0FAF7] p-4 text-sm text-[#2B4A4E]">
                            <div>
                              <dt className="font-bold text-[#0B2E33]">Example fee per post</dt>
                              <dd>{partner.money && partner.money.high > 0 ? `$${partner.money.low.toLocaleString("en-US")} to $${partner.money.high.toLocaleString("en-US")}` : "Agreed with the influencer"}</dd>
                            </div>
                            {platforms.length ? (
                              <div>
                                <dt className="font-bold text-[#0B2E33]">Platforms</dt>
                                <dd>{platforms.join(", ")}</dd>
                              </div>
                            ) : null}
                            <div>
                              <dt className="font-bold text-[#0B2E33]">Why they fit this brief</dt>
                              <dd className="mt-1 flex flex-wrap gap-1.5">
                                {whyBadges(partner.reasons, 4).map((badge) => (
                                  <span key={badge.text} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-semibold text-[#0B6F67] ring-1 ring-[#CDEFE7]">
                                    <VisualIconSvg name={badge.icon} size={14} />
                                    {badge.text}
                                  </span>
                                ))}
                              </dd>
                            </div>
                          </dl>
                        </details>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="mt-5 rounded-2xl bg-[#F0FAF7] p-6 text-[#2B4A4E]">
                No example profiles match these filters yet.{" "}
                <Link href={`${base}&filter=1`} className="font-semibold text-[#0B6F67] underline">
                  Clear filters
                </Link>{" "}
                to see more.
              </div>
            )}
            <p className="mt-4 text-sm text-[#4B6B69]">
              Shortlist for: {brief.title} · {specialtyLabel(draft.specialty)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-white px-6 py-5 shadow-sm">
          <p className={`text-xl font-bold ${INK}`}>Request introductions from your campaign brief</p>
          <Link href={`${base}&view=request`} className={`${AMBER} text-lg`}>
            Continue to request
          </Link>
        </div>
        <Link href={landing.path} className="inline-block text-sm text-[#4B6B69] underline">
          Build another brief
        </Link>
      </div>
    </div>
  );
}

/** Step 3 (approved design): notes, email verification, Submit request, then Request received for review. */
async function RequestView({ draft, params, saved, landing }: { landing: LandingView; draft: Draft; params: Params; saved: boolean }) {
  const [settings, wording] = await Promise.all([getIntakeSettings(), getWording()]);
  const account = await currentMarketingAccount();
  const brief = briefFor(draft);
  const review = saved && account ? await reviewRequestFor(draft.id, account.id) : null;
  const step = one(params, "step");
  const error = one(params, "error");
  const base = `${landing.path}?r=${draft.id}`;
  let notes = "";
  try {
    const raw = (await cookies()).get(NOTES_COOKIE)?.value;
    const parsed = raw ? (JSON.parse(raw) as { id?: string; notes?: string }) : null;
    if (parsed?.id === draft.id) notes = String(parsed.notes ?? "");
  } catch {
    notes = "";
  }
  const goal = CAMPAIGN_GOALS.find(([value]) => value === draft.goal)?.[1] ?? brief.goal;

  return (
    <div className="bg-[#E3F5F1] pb-12">
      <BriefBand brief={brief} place={placeOf(draft)} current={3} done={review ? 3 : 2} title="Request introductions" line="Send your campaign brief to Influrios for review." />
      <div className="mx-auto grid max-w-[90rem] items-start gap-6 px-4 pt-8 sm:px-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div id="save" className="scroll-mt-24 space-y-5 rounded-3xl bg-white p-7 shadow-sm">
          <h2 className={`border-b border-[#DCE7E5] pb-4 font-display text-3xl font-bold ${INK}`}>{review ? "Request received for review" : "Your request"}</h2>
          <ErrorNote message={error} />
          {review ? (
            <div className="space-y-4">
              <p className="flex items-start gap-3 rounded-2xl bg-[#E3F5F1] p-4 text-[#0B2E33]">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#12A391] text-white">
                  <Check />
                </span>
                <span>
                  <span className="block text-lg font-bold">Request received for review</span>
                  Influrios reviews your brief before contacting any influencer. We will email you when there are introductions to approve.
                </span>
              </p>
              {account ? (
                <p className="text-sm text-[#4B6B69]">Your brief is saved for {Math.max(0, daysLeft(account.endsAt, new Date()))} more days in a temporary account.</p>
              ) : null}
              {one(params, "later") ? null : (
                <div className="flex flex-wrap items-center gap-4">
                  <form action={actionBriefFinishSignup}>
                    <button type="submit" className={AMBER}>
                      Finish signup
                    </button>
                  </form>
                  <Link href={`${base}&view=request&later=1#save`} className="font-semibold text-[#0B6F67] underline">
                    Maybe later
                  </Link>
                </div>
              )}
            </div>
          ) : saved && account ? (
            <div className="space-y-4">
              {step === "saved" ? (
                <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 font-semibold text-emerald-800">
                  <Check /> Email verified. Your brief is saved.
                </p>
              ) : null}
              {settings.businessReviewEnabled ? (
                <form action={actionRequestIntroductions} className="space-y-4">
                  <input type="hidden" name="r" value={draft.id} />
                  <label className={label}>
                    Notes for Influrios <span className="font-normal">(optional)</span>
                    <textarea name="notes" rows={4} defaultValue={notes} maxLength={1000} placeholder="Share any timing or audience requirements." className={field} />
                  </label>
                  <button type="submit" className={`${AMBER} text-lg`}>
                    Submit request
                  </button>
                </form>
              ) : (
                <>
                  <p className="text-[#2B4A4E]">Introductions open soon. Finish signup to run this campaign on Influrios.</p>
                  <form action={actionBriefFinishSignup}>
                    <button type="submit" className={AMBER}>
                      Finish signup
                    </button>
                  </form>
                </>
              )}
              <form action={actionBriefSignOut}>
                <button type="submit" className="text-xs text-[#4B6B69] underline">
                  Sign out of this page
                </button>
              </form>
            </div>
          ) : one(params, "member") ? (
            <p className="rounded-xl border border-[#B9DCD5] p-4 text-[#0B2E33]">
              This email already has an Influrios account.{" "}
              <Link href="/login" className="font-semibold text-[#0B6F67] underline">
                Sign in
              </Link>{" "}
              to plan campaigns there.
            </p>
          ) : step === "code" ? (
            <form action={actionSaveBrief} className="space-y-4">
              <input type="hidden" name="r" value={draft.id} />
              <p className="flex items-center gap-2 text-[#0B2E33]">
                <VisualIconSvg name="chat" size={20} className="text-[#0B6F67]" />
                We sent a 6-digit code to your work email.
              </p>
              <label className={label}>
                Verification code
                <input name="code" inputMode="numeric" autoComplete="one-time-code" required placeholder="6-digit code" className={`${field} max-w-xs tracking-[0.3em]`} />
              </label>
              <button type="submit" className={`${AMBER} text-lg`}>
                Verify email
              </button>
              <Link href={`${base}&view=request#save`} className="block text-sm text-[#4B6B69] underline">
                Send a new code
              </Link>
            </form>
          ) : (
            <form action={actionSendBriefCode} className="space-y-4">
              <input type="hidden" name="r" value={draft.id} />
              <label className={label}>
                Work email
                <input name="email" type="email" autoComplete="email" required placeholder="you@yourbusiness.com" className={field} />
              </label>
              <label className={label}>
                Notes for Influrios <span className="font-normal">(optional)</span>
                <textarea name="notes" rows={4} maxLength={1000} defaultValue={notes} placeholder="Share any timing or audience requirements." className={field} />
              </label>
              <p className="flex items-center gap-2 text-[#0B4A4E]">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="M3 7l9 6 9-6" />
                </svg>
                {renderWording(wording["marketing.briefKept"], { days: settings.temporaryDays })}
              </p>
              <button type="submit" className={`${AMBER} text-lg`}>
                Email me a verification code
              </button>
            </form>
          )}
          <Link href={base} className="inline-flex items-center gap-2 font-semibold text-[#0B6F67] underline underline-offset-4">
            <span aria-hidden>←</span> Back to influencer fit
          </Link>
        </div>

        <div className="space-y-5">
          <div className="rounded-3xl bg-[#F0FAF7] p-7 shadow-sm ring-1 ring-[#CDEFE7]">
            <h2 className={`border-b border-[#CDEFE7] pb-3 font-display text-2xl font-bold ${INK}`}>Campaign brief</h2>
            <p className={`mt-4 font-display text-2xl font-bold ${INK}`}>{brief.title}</p>
            {placeOf(draft) ? (
              <p className="mt-1 flex items-center gap-1.5 text-[#0B2E33]">
                <VisualIconSvg name="pin" size={18} />
                {placeOf(draft)}
              </p>
            ) : null}
            <dl className="mt-4 space-y-2 border-t border-[#CDEFE7] pt-4 text-[#0B2E33]">
              {(
                [
                  ["Goal", goal],
                  ["Influencer fit", brief.influencerFit],
                  ["Deliverables", brief.deliverables],
                  ["Budget", brief.budget],
                ] as const
              ).map(([term, text]) => (
                <div key={term}>
                  <dt className="inline font-bold">{term}</dt>
                  <dd className="inline"> · {text}</dd>
                </div>
              ))}
            </dl>
            <Link href={`${base}&view=edit`} className="mt-4 inline-block text-sm font-semibold text-[#0B6F67] underline">
              Edit brief
            </Link>
          </div>
          <div className="flex gap-4 rounded-3xl border-2 border-[#0B6F67] bg-white/60 p-6">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#0B6F67" strokeWidth="1.8" aria-hidden className="shrink-0">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v6M12 7.5v.5" />
            </svg>
            <div className="border-l border-[#0B6F67]/30 pl-4">
              <p className={`text-xl font-bold ${INK}`}>What happens next</p>
              <p className="mt-1 text-[#2B4A4E]">Influrios reviews your brief before making any introduction.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** "Edit brief": the full text of the brief, then back to the fit review. */
function EditView({ draft, landing }: { landing: LandingView; draft: Draft }) {
  const brief = briefFor(draft);
  return (
    <div className="bg-[#E3F5F1] pb-12">
      <BriefBand brief={brief} place={placeOf(draft)} current={1} done={0} title="Edit your brief" line="Change anything, then save to update the influencer fit." />
      <div className="mx-auto max-w-4xl px-4 pt-8 sm:px-6">
        <form id="brief" action={actionEditBrief} className="space-y-4 rounded-3xl bg-white p-7 shadow-sm">
          <input type="hidden" name="r" value={draft.id} />
          {BRIEF_FIELDS.map(([key, text]) => (
            <label key={key} className={label}>
              {text}
              {key === "title" ? (
                <input name={key} defaultValue={brief[key]} className={field} />
              ) : (
                <textarea name={key} defaultValue={brief[key]} rows={key === "openQuestions" || key === "deliverables" || key === "influencerFit" ? 3 : 2} className={field} />
              )}
            </label>
          ))}
          <div className="flex flex-wrap items-center gap-4">
            <button type="submit" className={AMBER}>
              Save changes
            </button>
            <Link href={`${landing.path}?r=${draft.id}`} className="font-semibold text-[#0B6F67] underline">
              Back to influencer fit
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}

export async function CampaignBriefView({ searchParams, landing }: { searchParams: Promise<Params>; landing: LandingView }) {
  const settings = await getIntakeSettings();
  if (!settings.businessIntakeEnabled) notFound();
  const params = await searchParams;
  const step = one(params, "step");
  const error = one(params, "error");

  if (step === "return" || step === "return-code") {
    const email = step === "return-code" ? await returnEmail() : "";
    return (
      <section className={`relative overflow-hidden text-white ${BAND}`}>
        <AmberSweep />
        <div className="relative mx-auto max-w-xl space-y-5 px-4 py-16 sm:px-6">
          <h1 className="font-display text-4xl font-extrabold">Open your saved brief</h1>
          <div className="space-y-3 rounded-3xl bg-white p-7 text-[#0B2E33] shadow-2xl shadow-black/25">
            <ErrorNote message={error} />
            {step === "return-code" && email ? (
              <form action={actionBriefReturnSignIn} className="space-y-3">
                <p>If {email} has a saved brief, we sent it a 6-digit code.</p>
                <label className={label}>
                  Code
                  <input name="code" inputMode="numeric" autoComplete="one-time-code" required className={field} />
                </label>
                <button type="submit" className={`w-full ${AMBER}`}>
                  Open my brief
                </button>
                <Link href={`${landing.path}?step=return`} className="block text-center text-sm text-[#4B6B69] underline">
                  Use another email
                </Link>
              </form>
            ) : (
              <form action={actionSendBriefReturnCode} className="space-y-3">
                <label className={label}>
                  Email
                  <input name="email" type="email" autoComplete="email" required className={field} />
                </label>
                <button type="submit" className={`w-full ${AMBER}`}>
                  Email me a verification code
                </button>
              </form>
            )}
          </div>
        </div>
      </section>
    );
  }

  const id = one(params, "r");
  const account = await currentMarketingAccount();
  const draft = id ? await draftForOwner(id, { guestKeyHash: await guestKeyHash(), accountId: account?.id ?? null }) : null;
  if (!draft) {
    // The intro comes first; "Build my campaign brief" (?step=form), a form error or a lost brief opens the form.
    if (showIntro(params)) return <Intro landing={landing} params={params} />;
    return <Entry landing={landing} error={id ? "This brief has expired or belongs to another browser. Build it again." : error} params={params} />;
  }
  const saved = Boolean(draft.accountId && account && draft.accountId === account.id);

  const view = one(params, "view");
  if (view === "request") return <RequestView landing={landing} draft={draft} params={params} saved={saved} />;
  if (view === "edit") return <EditView landing={landing} draft={draft} />;
  return <FitView landing={landing} draft={draft} params={params} />;
}

/**
 * The page's sign-up form and its "open a saved one" link. Used by this page's form step and by the sign-up
 * form section of landing pages made in Marketing > Landing pages.
 */
export async function BriefEntryForm({ landing, params, error, ctaLabel }: { landing: LandingView; params: Params; error: string; ctaLabel: string }) {
  const specialtyCatalog = await getSpecialtyCatalog();
  return (
    <>
      <form action={actionBuildBrief} className="space-y-4 rounded-3xl bg-[#E3F5F1] p-6 shadow-2xl shadow-black/25">
        {["utm_source", "utm_campaign", "utm_medium"].map((key) => (
          <input key={key} type="hidden" name={key} value={one(params, key)} />
        ))}
        <ErrorNote message={error} />
        <label className={label}>
          Website or social handle
          <span className="relative block">
            <svg className="absolute left-3.5 top-1/2 mt-[3px] -translate-y-1/2 text-[#4B6B69]" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
            </svg>
            <input name="website" required placeholder="e.g. yourbrand.com or @yourbrand" className={`${field} pl-11`} />
          </span>
        </label>
        <label className={label}>
          Industry
          <select name="specialty" required defaultValue={startValue(params, landing, "specialty")} className={field}>
            <option value="" disabled>
              Select your industry
            </option>
            {specialtyCatalog.map((row) => (
              <option key={row.slug} value={row.slug}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={label}>
            Business location
            <CountrySelect name="country" valueKind="code" required placeholder="Select location" defaultValue={startValue(params, landing, "country")} className={field} />
          </label>
          <label className={label}>
            City (optional)
            <input name="city" placeholder="e.g. Mombasa" defaultValue={startValue(params, landing, "city")} className={field} />
          </label>
        </div>
        <label className={label}>
          Campaign goal
          <select name="goal" required defaultValue="" className={field}>
            <option value="" disabled>
              Select a campaign goal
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
            <select name="budget" defaultValue="" className={field}>
              {BUDGET_RANGES.map(([value, text]) => (
                <option key={value} value={value}>
                  {value ? `${text} per influencer` : "Select budget range"}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Timing (optional)
            <select name="timing" defaultValue="" className={field}>
              {TIMINGS.map(([value, text]) => (
                <option key={value} value={value}>
                  {value ? text : "Select timing"}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button type="submit" className={`w-full text-xl ${AMBER} !py-4`}>
          {ctaLabel}
        </button>
      </form>
      <p className="text-center">
        <Link href={`${landing.path}?step=return`} className="font-semibold text-white underline underline-offset-4">
          Open a saved brief
        </Link>
      </p>
    </>
  );
}
