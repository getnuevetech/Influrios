import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CountrySelect } from "@/components/country-select";
import { CONCEPT_LANGUAGES, CONTENT_FORMATS, countryLabel, formatLabel } from "@/lib/marketing/concept";
import { conceptForOwner, conceptResult } from "@/lib/marketing/concept-store";
import { POSSIBLE_COLLABORATIONS_LINE, POSSIBLE_COLLABORATIONS_TITLE, type PossiblePartner } from "@/lib/marketing/demo";
import { IDEAS_PLATFORMS } from "@/lib/marketing/ideas";
import { daysLeft } from "@/lib/marketing/lifecycle";
import { currentMarketingAccount, guestKeyHash, returnEmail } from "@/lib/marketing/request";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { SPECIALTY_TAXONOMY, specialtyLabel } from "@/lib/seed-data";
import { fillCities, getLandingContent } from "@/lib/marketing/content";
import { introFormHref, introHref, showIntro } from "@/lib/marketing/intro";
import { PairingCard, PlanDetails, VisualIconSvg } from "@/components/marketing/pairing-card";
import { initialsOf } from "@/components/marketing/idea-pairing";
import { compactCount, deliverableTiles, timelineSegments, timelineWeeks, whyBadges, type DeliverableTile } from "@/lib/marketing/pairing-visual";
import { activeDemoProfiles } from "@/lib/marketing/demo-store";
import { photoPicker } from "@/lib/marketing/result-photos";
import { SlideImages, SlideSwitch, SliderControls, SliderGroup } from "@/components/marketing/hero-slider";
import {
  actionConceptFinishSignup,
  actionConceptReturnSignIn,
  actionConceptSignOut,
  actionExploreGlobal,
  actionSaveConcept,
  actionSendConceptCode,
  actionSendConceptReturnCode,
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
    title: "Create across borders · Influrios",
    description: "Plan a collaboration with influencers in two or three countries.",
  };
  // Results and sign-in steps are private to the visitor.
  return one(params, "r") || one(params, "step") ? { ...base, robots: { index: false, follow: false } } : base;
}

const LIME = "bg-[#D7F53A] text-[#1E0B2B] hover:bg-[#E3FA6B]";
const CORAL = "#FF6B6B";
const PLUM = "#24093A";
const CANVAS = "bg-[radial-gradient(80%_60%_at_85%_0%,#4C1677_0%,transparent_60%),linear-gradient(180deg,#2A0B44_0%,#1E0832_100%)] text-white";
const darkControl =
  "mt-1.5 w-full rounded-xl border border-white/30 bg-[#2E1047] px-4 py-2.5 text-base text-white outline-none focus:border-[#D7F53A] [&>option]:text-[#1B1464]";
const lightInput = "w-full rounded-xl border border-[#C9C2DA] bg-white px-4 py-3 text-base text-[#1B1464] outline-none focus:border-[#7C3AED]";

function ErrorNote({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
      {message}
    </p>
  );
}

function Label({ text, htmlFor, children }: { text: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-base font-semibold text-white">
        {text}
      </label>
      {children}
    </div>
  );
}

/** Board 05's coral brush strokes, drawn in CSS. */
function Brush({ className }: { className: string }) {
  return <span aria-hidden className={`pointer-events-none absolute hidden h-6 lg:block -rotate-[28deg] rounded-full opacity-90 ${className}`} style={{ background: `linear-gradient(90deg, transparent, ${CORAL} 30%, ${CORAL} 70%, transparent)` }} />;
}

function CityTag({ name, className, style }: { name: string; className: string; style?: React.CSSProperties }) {
  return (
    <span className={`absolute flex flex-col items-center ${className}`} style={style} aria-hidden>
      <span className="flex h-6 w-6 items-center sm:h-8 sm:w-8 justify-center rounded-full bg-[#8B5CF6] ring-4 ring-white/80">
        <span className="h-2.5 w-2.5 rounded-full bg-white" />
      </span>
      <span className="mt-1 -rotate-3 px-2 py-0.5 font-display text-sm sm:px-4 sm:py-1 sm:text-2xl font-extrabold text-[#24093A] shadow-lg" style={{ background: CORAL }}>
        {name}
      </span>
    </span>
  );
}

/** "One dish, three cities", with the word "three" underlined as on board 05. */
function ExamplePhrase({ text }: { text: string }) {
  const parts = text.split(/(\bthree\b)/i);
  return (
    <p className="mt-3 font-display text-5xl font-extrabold tracking-tight xl:text-6xl">
      {parts.map((part, index) =>
        /^three$/i.test(part) ? (
          <span key={index} className="underline decoration-[6px] underline-offset-[10px]" style={{ textDecorationColor: CORAL }}>
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </p>
  );
}

const TAG_SPOTS = ["bottom-[4%] left-[10%]", "bottom-[6%] left-[44%]", "bottom-[6%] right-[8%]"];

const ROYAL = "#1F2BD3";
const NAVY = "#0E1440";
/** City labels on the intro photos: the top-left of each third. */
const PIN_SPOTS = ["left-[1.5%]", "left-[34.8%]", "left-[68.2%]"];

/** The three step icons from the approved design: a camera, a bowl, a chef's hat. */
const STEP_ICONS = [
  <svg key="camera" width="40" height="40" viewBox="0 0 40 40" fill="none" stroke={NAVY} strokeWidth="2.6" strokeLinejoin="round" aria-hidden>
    <rect x="5" y="11" width="21" height="18" rx="3" />
    <path d="M26 17l9-5v16l-9-5z" />
  </svg>,
  <svg key="bowl" width="40" height="40" viewBox="0 0 40 40" fill="none" stroke={NAVY} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M6 20h28a14 14 0 0 1-28 0z" />
    <path d="M15 8c-1.5 2 1.5 3.5 0 6M20 7c-1.5 2 1.5 3.5 0 6M25 8c-1.5 2 1.5 3.5 0 6" />
  </svg>,
  <svg key="hat" width="40" height="40" viewBox="0 0 40 40" fill="none" stroke={NAVY} strokeWidth="2.6" strokeLinejoin="round" aria-hidden>
    <path d="M12 24c-4 0-7-3-7-7s3-7 7-7c1-3 4-5 8-5s7 2 8 5c4 0 7 3 7 7s-3 7-7 7v8H12z" />
    <path d="M12 27h16" />
  </svg>,
];

function Pin() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 2a7 7 0 0 0-7 7c0 5.3 7 13 7 13s7-7.7 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" />
    </svg>
  );
}

/**
 * The intro before the form (approved design 2026-12-13): a royal-blue band, three cities on the hero photo,
 * then the example collaboration. The example title and the cities in its steps change with each slide.
 */
async function Intro({ params }: { params: Params }) {
  const content = await getLandingContent("global");
  const intro = content.intro;
  const slides = content.slides;
  return (
    <SliderGroup count={slides.length} intervalSeconds={content.intervalSeconds} className="bg-[#FBF5EE] text-[#0E1440]">
      <div className="px-4 pb-8 pt-10 text-center text-white sm:px-6 sm:pt-12" style={{ background: ROYAL }}>
        <h1 className="font-display text-5xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl xl:text-7xl">
          {intro.headline}
          {intro.headlineAccent ? <span className="block text-[#FFC48A]">{intro.headlineAccent}</span> : null}
        </h1>
        <p className="mx-auto mt-4 max-w-5xl text-lg leading-snug text-white/90 sm:text-xl">{intro.subheading}</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
          <Link href={introFormHref("/global-collab", params)} className="inline-flex items-center rounded-full bg-[#FFB878] px-10 py-4 text-xl font-bold shadow-lg shadow-black/20 transition hover:bg-[#FFC793]" style={{ color: NAVY }}>
            {intro.ctaLabel}
          </Link>
          {intro.secondaryLabel ? (
            <Link href="/global-collab?step=return" className="text-lg font-semibold text-white underline decoration-2 underline-offset-[6px]">
              {intro.secondaryLabel}
            </Link>
          ) : null}
        </div>
      </div>
      <div className="relative aspect-[16/9] w-full sm:aspect-[2.4/1] xl:aspect-[3.2/1]">
        <SlideImages slides={slides} className="absolute inset-0" imgClassName="object-[center_30%]" />
        <SlideSwitch
          className="absolute inset-0"
          items={slides.map((slide, index) => (
            <div key={index} className="relative h-full w-full" aria-hidden>
              {slide.tags.map((tag, spot) => (
                <span key={tag} className={`absolute top-3 flex items-center gap-1.5 rounded-lg bg-black/55 px-2 py-1 text-sm font-bold text-white backdrop-blur-sm sm:top-5 sm:px-3 sm:text-xl ${PIN_SPOTS[spot] ?? ""}`}>
                  <Pin />
                  {tag}
                </span>
              ))}
            </div>
          ))}
        />
        <SliderControls labels={slides.map((slide) => slide.alt)} className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/40 px-3 py-1.5" />
      </div>
      <div className="mx-auto max-w-6xl px-4 py-10 text-center sm:px-6">
        <p className="text-lg font-bold uppercase tracking-[0.12em]" style={{ color: ROYAL }}>
          {intro.exampleLabel}
        </p>
        <SlideSwitch
          items={slides.map((slide, index) => {
            const example = intro.examples.length ? intro.examples[index % intro.examples.length]! : null;
            return (
              <div key={index}>
                {example ? <p className="mt-2 font-display text-4xl font-extrabold tracking-tight sm:text-6xl">{example.title}</p> : null}
                {intro.steps.length ? (
                  <ol className="mt-8 flex flex-col items-center justify-center gap-5 md:flex-row md:gap-4">
                    {intro.steps.map((step, position) => (
                      <li key={position} className="flex items-center gap-4">
                        {position ? (
                          <span aria-hidden className="hidden px-4 text-3xl md:block" style={{ color: ROYAL }}>
                            →
                          </span>
                        ) : null}
                        <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-[#FDD8B5]">{STEP_ICONS[position % STEP_ICONS.length]}</span>
                        <span className="text-left text-xl font-semibold leading-tight sm:text-2xl">
                          <span className="block">{fillCities(step.title, slide.tags)}</span>
                          {step.line ? <span className="block">{fillCities(step.line, slide.tags)}</span> : null}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : null}
              </div>
            );
          })}
        />
        {intro.footnote ? <p className="mt-8 text-xl text-[#1E2550]">{intro.footnote}</p> : null}
      </div>
    </SliderGroup>
  );
}

async function Entry({ error, params }: { error: string; params: Params }) {
  const content = await getLandingContent("global");
  const phrases = content.examples.length ? content.examples.map((example) => example.title) : ["One dish, three cities"];
  return (
    <SliderGroup count={content.slides.length} intervalSeconds={content.intervalSeconds} className="relative overflow-hidden text-white" style={{ background: PLUM }}>
      <Brush className="-left-10 top-16 w-72" />
      <Brush className="-right-10 bottom-10 w-80" />
      <div className="relative mx-auto grid max-w-[90rem] gap-10 px-4 py-12 sm:px-8 lg:grid-cols-[minmax(0,32rem)_1fr] lg:py-14">
        <div className="relative z-10 space-y-5">
          <Link href={introHref("/global-collab", params)} className="inline-flex items-center gap-1.5 font-semibold text-white/90 underline-offset-4 hover:underline">
            <span aria-hidden>←</span> Back
          </Link>
          <h1 className="font-display text-5xl font-extrabold leading-[0.92] tracking-tight sm:text-6xl lg:text-7xl">
            {content.headline}
            {content.headlineAccent ? (
              <span className="block" style={{ color: CORAL }}>
                {content.headlineAccent}
              </span>
            ) : null}
          </h1>
          <p className="text-2xl leading-snug text-white/90">{content.subheading}</p>
          <form action={actionExploreGlobal} className="space-y-3 rounded-3xl bg-white/[0.06] p-6 ring-1 ring-white/15 backdrop-blur">
            {["utm_source", "utm_campaign", "utm_medium"].map((key) => (
              <input key={key} type="hidden" name={key} value={one(params, key)} />
            ))}
            <ErrorNote message={error} />
            <Label text="Home country" htmlFor="gc-home">
              <CountrySelect id="gc-home" name="homeCountry" valueKind="code" required placeholder="Select country" defaultValue={one(params, "homeCountry")} className={darkControl} />
            </Label>
            <fieldset>
              <legend className="text-base font-semibold text-white">Target countries</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <label htmlFor="gc-target1" className="sr-only">First target country</label>
                <CountrySelect id="gc-target1" name="target1" valueKind="code" required placeholder="First country" defaultValue={one(params, "target1")} className={darkControl} />
                <label htmlFor="gc-target2" className="sr-only">Second target country (optional)</label>
                <CountrySelect id="gc-target2" name="target2" valueKind="code" placeholder="Second (optional)" defaultValue={one(params, "target2")} className={darkControl} />
              </div>
            </fieldset>
            <Label text="Specialty" htmlFor="gc-specialty">
              <select id="gc-specialty" name="specialty" required defaultValue={SPECIALTY_TAXONOMY.some((row) => row.slug === one(params, "specialty")) ? one(params, "specialty") : ""} className={darkControl}>
                <option value="" disabled>
                  Select specialty
                </option>
                {SPECIALTY_TAXONOMY.map((row) => (
                  <option key={row.slug} value={row.slug}>
                    {row.name}
                  </option>
                ))}
              </select>
            </Label>
            <Label text="Working language" htmlFor="gc-language">
              <select id="gc-language" name="language" required defaultValue="" className={darkControl}>
                <option value="" disabled>
                  Select language
                </option>
                {CONCEPT_LANGUAGES.map((language) => (
                  <option key={language} value={language}>
                    {language}
                  </option>
                ))}
              </select>
            </Label>
            <Label text="Content format" htmlFor="gc-format">
              <select id="gc-format" name="format" required defaultValue="" className={darkControl}>
                <option value="" disabled>
                  Select content format
                </option>
                {CONTENT_FORMATS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Label>
            <button type="submit" className={`mt-2 w-full rounded-2xl px-6 py-4 text-lg font-bold transition ${LIME}`}>
              {content.ctaLabel}
            </button>
          </form>
          <p className="text-sm text-white/70">
            Saved a concept before?{" "}
            <Link href="/global-collab?step=return" className="font-semibold text-[#D7F53A] underline">
              Open it
            </Link>
          </p>
        </div>
        <div className="relative flex flex-col justify-center">
          <div className="relative aspect-[1852/1060] w-full">
            {/* Board 05 photography: three cities, no text baked in. */}
            <SlideImages slides={content.slides} className="absolute inset-0" imgStyle={{ clipPath: "polygon(8% 0, 100% 0, 100% 100%, 0 100%)" }} />
            <svg className="absolute inset-x-[12%] bottom-[16%] hidden h-16 w-[76%] sm:block" viewBox="0 0 600 60" fill="none" preserveAspectRatio="none" aria-hidden>
              <path d="M0 30 C 80 0, 150 60, 230 30 S 380 0, 460 30 S 560 55, 600 25" stroke="#A78BFA" strokeWidth="5" strokeDasharray="12 10" strokeLinecap="round" />
            </svg>
            <SlideSwitch
              className="absolute inset-0"
              items={content.slides.map((slide, index) => (
                <div key={index} className="relative h-full w-full" aria-hidden>
                  {slide.tags.map((tag, spot) => (
                    <CityTag key={tag} name={tag} className={TAG_SPOTS[spot] ?? ""} />
                  ))}
                </div>
              ))}
            />
          </div>
          <div className="mt-10 flex flex-wrap items-end justify-between gap-4 pl-[8%]">
            <div>
              <span className="inline-block rounded-full bg-[#4C1D95] px-5 py-1.5 text-lg font-bold">{content.examplesTitle}</span>
              <SlideSwitch items={phrases.map((phrase) => <ExamplePhrase key={phrase} text={phrase} />)} />
            </div>
            <SliderControls labels={content.slides.map((slide) => slide.alt)} />
          </div>
        </div>
      </div>
    </SliderGroup>
  );
}

function initials(name: string) {
  return name.startsWith("@") ? name.slice(1, 3).toUpperCase() : "Y";
}

/** The concept title with its count word underlined in coral, as board 05 does with "three". */
function ConceptTitle({ text }: { text: string }) {
  const parts = text.split(/(\b(?:two|three|one weekend)\b)/i);
  return (
    <h1 className="font-display text-5xl font-extrabold leading-[0.95] tracking-tight sm:text-6xl xl:text-7xl">
      {parts.map((part, index) =>
        /^(two|three|one weekend)$/i.test(part) ? (
          <span key={index} className="underline decoration-[6px] underline-offset-[10px]" style={{ textDecorationColor: CORAL }}>
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </h1>
  );
}

type Stop = { place: string; who: string; image: string; face?: string; initials: string };

/** Board 05 route (approved mockup): a slanted photo per place, the person there pinned under it, joined by the dashed path. */
function RoutePins({ stops }: { stops: Stop[] }) {
  return (
    <div className="relative">
      <svg className="absolute inset-x-[8%] top-[45%] hidden h-24 w-[84%] md:block" viewBox="0 0 1000 120" preserveAspectRatio="none" fill="none" aria-hidden>
        <path d="M0 70 C 140 0, 260 130, 380 60 S 640 0, 760 70 S 900 110, 1000 60" stroke="#A78BFA" strokeWidth="5" strokeDasharray="14 12" strokeLinecap="round" />
      </svg>
      <ol className={`relative grid gap-6 ${stops.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
        {stops.map((stop) => (
          <li key={stop.place + stop.who} className="flex flex-col items-center">
            <div className="aspect-[300/190] w-full max-w-sm bg-cover bg-center" style={{ backgroundImage: `url("${stop.image}")`, clipPath: "polygon(8% 0, 100% 0, 92% 100%, 0 100%)" }} aria-hidden />
            {stop.face ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={stop.face} alt="" width={96} height={96} className="relative z-10 -mt-14 h-24 w-24 rounded-full border-4 border-white bg-white object-cover shadow-xl shadow-black/40" />
            ) : (
              <span className="relative z-10 -mt-14 flex h-24 w-24 items-center justify-center rounded-full border-4 border-white bg-gradient-to-br from-[#D7F53A] to-[#A3E635] font-display text-3xl font-bold text-[#1E0B2B] shadow-xl shadow-black/40" aria-hidden>
                {stop.initials}
              </span>
            )}
            <span className="mt-2 -rotate-3 px-4 py-0.5 font-display text-2xl font-extrabold text-[#24093A] shadow-lg" style={{ background: CORAL }}>
              {stop.place}
            </span>
            <span className="mt-1 font-semibold text-white/85">{stop.who}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function RoleCard({ tag, partner, you, youField, home, idea, image, business, tiles, weeks, creatorsReach }: { tag: string; partner: PossiblePartner | null; you: string; youField: string; home: string; idea: string; image: string; business?: boolean; tiles: DeliverableTile[]; weeks: number; creatorsReach: number }) {
  if (!partner)
    return (
      <li className="flex min-h-[20rem] flex-col items-start justify-center gap-4 rounded-[28px] border-2 border-dashed border-white/25 p-6">
        <span className="-rotate-3 px-3 py-0.5 font-display text-lg font-extrabold text-[#24093A]" style={{ background: CORAL }}>
          {tag}
        </span>
        <p className="text-white/80">This role is still open. Partners in {tag} appear here as influencers there join Influrios.</p>
      </li>
    );
  const city = partner.place.split(", ")[0] ?? "";
  const first = partner.displayName.split(" ")[0] ?? partner.displayName;
  return (
    <PairingCard
      image={image}
      kind={business ? "Brand partner" : "Creator partner"}
      tag={tag}
      cross={CORAL}
      you={{ name: `You · ${home}`, field: youField, initials: initials(you) }}
      partner={{
        name: business ? partner.displayName : city ? `${first} · ${city}` : first,
        field: business ? `${partner.field} brand` : partner.field,
        image: business && partner.image.startsWith("data:") ? undefined : partner.image,
        initials: initialsOf(partner.displayName),
        brand: business,
      }}
      title={business ? `Backed by ${partner.displayName}` : `${first} in ${city || tag}`}
      line={idea}
      deliverables={tiles}
      timeline={{ text: `${weeks} weeks`, segments: timelineSegments(weeks, business ? ["Deal", "Series", "Wrap"] : ["Plan", "Film", "Post"]) }}
      money={business && partner.money && partner.money.high > 0 ? { label: "Example budget", low: partner.money.low, high: partner.money.high } : null}
      reach={business ? [{ name: "Creators", value: creatorsReach }, { name: first, value: partner.followers }] : [{ name: first, value: partner.followers }]}
      badges={whyBadges(partner.reasons)}
      action={
        <a href="#save" className={`block w-full rounded-xl px-4 py-3 text-center font-bold ${LIME}`}>
          Make this real
        </a>
      }
      details={
        <PlanDetails
          rows={[
            ["The idea", idea],
            ["Where", partner.place],
            ["Why it fits", partner.reasons.join(" · ")],
          ]}
        />
      }
    />
  );
}

export default async function GlobalCollabPage({ searchParams }: { searchParams: Promise<Params> }) {
  const settings = await getIntakeSettings();
  if (!settings.globalIntakeEnabled) notFound();
  const params = await searchParams;
  const step = one(params, "step");
  const error = one(params, "error");

  if (step === "return" || step === "return-code") {
    const email = step === "return-code" ? await returnEmail() : "";
    return (
      <section className={`${CANVAS} min-h-[70vh]`}>
        <div className="mx-auto max-w-md space-y-5 px-4 py-16 sm:px-6">
          <h1 className="font-display text-4xl font-extrabold">Open your saved concept</h1>
          <div className="space-y-4 rounded-3xl bg-[#F4F1FB] p-7 text-[#1B1464]">
            <ErrorNote message={error} />
            {step === "return-code" && email ? (
              <form action={actionConceptReturnSignIn} className="space-y-3">
                <p>If {email} has a saved concept, we sent it a 6-digit code.</p>
                <input name="code" inputMode="numeric" autoComplete="one-time-code" required placeholder="6-digit code" aria-label="Verification code" className={lightInput} />
                <button type="submit" className={`w-full rounded-xl px-4 py-3 font-bold ${LIME}`}>
                  Open my concept
                </button>
                <Link href="/global-collab?step=return" className="block text-center text-sm underline">
                  Use another email
                </Link>
              </form>
            ) : (
              <form action={actionSendConceptReturnCode} className="space-y-3">
                <input name="email" type="email" autoComplete="email" required placeholder="Email address" aria-label="Email address" className={lightInput} />
                <button type="submit" className={`w-full rounded-xl px-4 py-3 font-bold ${LIME}`}>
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
  const concept = id ? await conceptForOwner(id, { guestKeyHash: await guestKeyHash(), accountId: account?.id ?? null }) : null;
  if (!concept) {
    // The intro comes first; its button (?step=form), a form error, prefilled values or a lost result open the form.
    if (showIntro(params)) return <Intro params={params} />;
    return <Entry error={id ? "This concept has expired or belongs to another browser. Start again." : error} params={params} />;
  }

  const { plan, report } = await conceptResult(concept);
  const saved = Boolean(concept.accountId && account && concept.accountId === account.id);
  const you = concept.handle ? `@${concept.handle}` : "You";
  const home = countryLabel(concept.homeCountry);
  const field = specialtyLabel(concept.specialty).toLowerCase();
  const format = formatLabel(concept.format).toLowerCase();
  const photo = photoPicker(await activeDemoProfiles().catch(() => []), concept.specialty);
  const homeImage = photo("", [concept.specialty]);
  const roleImages = plan.roles.map((role) => (role.partner ? photo(role.partner.id) : photo("", ["travel"])));
  const businessImage = plan.business ? photo(plan.business.id) : "";
  const stops: Stop[] = [
    { place: home, who: you === "You" ? "You" : you, image: homeImage, initials: initials(you) },
    ...plan.roles.map((role, index) => ({
      place: role.countryName,
      who: role.partner?.displayName.split(" ")[0] ?? "Open role",
      image: roleImages[index]!,
      face: role.partner?.image,
      initials: role.partner ? initialsOf(role.partner.displayName) : "?",
    })),
  ];
  const weeks = timelineWeeks(plan.timeline);
  const planTiles = deliverableTiles(plan.deliverables);
  // Each creator makes one of the per-country pieces.
  const creatorTiles = planTiles.map((tile, index) => (index === 0 && /one (per|filmed)|each of/i.test(plan.deliverables[0] ?? "") ? { ...tile, count: tile.count.endsWith("d") ? "1d" : "1" } : tile));
  const creatorsReach = plan.roles.reduce((sum, role) => sum + (role.partner?.followers ?? 0), 0);
  const places = plan.roles.length + 1;
  const businessTiles: DeliverableTile[] = [
    { icon: "reel", count: "1", label: "Sponsored reel" },
    { icon: "code", count: "1", label: "Customer code" },
    { icon: "post", count: String(places), label: "Shares" },
  ];
  const stats: DeliverableTile[] = [
    ...planTiles.slice(0, 2),
    { icon: "globe", count: String(places), label: "Countries" },
    { icon: "chat", count: concept.language.slice(0, 2).toUpperCase(), label: concept.language },
    { icon: "clock", count: String(weeks), label: "Weeks" },
    ...(creatorsReach ? [{ icon: "people" as const, count: compactCount(creatorsReach), label: "Partner reach" }] : []),
  ];

  return (
    <section className="relative overflow-hidden text-white" style={{ background: PLUM }}>
      <Brush className="-left-16 -top-2 w-64" />
      <Brush className="-right-10 bottom-24 w-80" />
      <div className="relative mx-auto max-w-[90rem] space-y-10 px-4 py-12 sm:px-8">
        {/* Approved mockup: the concept as the headline, the people on a photo route, the plan as icon tiles. */}
        <div className="relative z-10 space-y-4">
          <p className="text-sm font-semibold uppercase tracking-wider text-[#D7F53A]">
            {home} → {plan.roles.map((role) => role.countryName).join(" + ")} · {specialtyLabel(concept.specialty)}
          </p>
          <span className="inline-block rounded-full bg-[#4C1D95] px-5 py-1.5 text-lg font-bold">{saved ? "Your saved concept" : "Your concept"}</span>
          <ConceptTitle text={plan.title} />
          <p className="max-w-3xl text-xl text-white/85">{plan.summary}</p>
          {report?.source === "provider" && report.contentIdeas[0] ? <p className="max-w-3xl text-white/80">{report.contentIdeas[0]}</p> : null}
        </div>
        <RoutePins stops={stops} />
        <ul className="grid grid-cols-3 gap-3 md:grid-cols-6" aria-label="The plan">
          {stats.map((tile) => (
            <li key={tile.label} className="flex flex-col items-center rounded-2xl bg-white/[0.08] px-2 py-4 text-center text-[#FF8F8F]">
              <VisualIconSvg name={tile.icon} size={26} />
              <span className="font-display text-3xl font-bold text-white">{tile.count}</span>
              <span className="text-xs font-semibold">{tile.label}</span>
            </li>
          ))}
        </ul>
        <ErrorNote message={error && !step ? error : ""} />

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_26rem]">
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-4xl font-bold tracking-tight">{POSSIBLE_COLLABORATIONS_TITLE}</h2>
              <p className="mt-1 text-white/75">{POSSIBLE_COLLABORATIONS_LINE}</p>
            </div>
            <ul className="grid gap-6 md:grid-cols-2">
              {plan.roles.map((role, index) => (
                <RoleCard
                  key={role.country}
                  tag={role.countryName}
                  partner={role.partner}
                  you={you}
                  youField={specialtyLabel(concept.specialty)}
                  home={home}
                  image={roleImages[index]!}
                  tiles={creatorTiles}
                  weeks={weeks}
                  creatorsReach={creatorsReach}
                  idea={
                    index === 0 && report?.source === "provider" && report.contentIdeas[1]
                      ? report.contentIdeas[1]
                      : `Same ${field} idea, filmed by ${role.partner?.displayName.split(" ")[0] ?? "your partner"} in ${role.countryName}, as ${format}.`
                  }
                />
              ))}
              {plan.business ? (
                <RoleCard
                  key={plan.business.id}
                  business
                  tag={`Brand in ${plan.business.place.split(", ").pop() ?? ""}`}
                  partner={plan.business}
                  you={you}
                  youField={specialtyLabel(concept.specialty)}
                  home={home}
                  image={businessImage}
                  tiles={businessTiles}
                  weeks={weeks}
                  creatorsReach={creatorsReach}
                  idea={`${plan.business.displayName} sponsors the series and shares it with its customers.`}
                />
              ) : null}
            </ul>
          </div>

          <div id="save" className="h-fit scroll-mt-24 space-y-4 rounded-3xl bg-[#F4F1FB] p-7 text-[#1B1464] shadow-2xl shadow-black/30 lg:sticky lg:top-24">
            {saved && account ? (
              <>
                {step === "saved" ? <p className="rounded-xl bg-emerald-100 px-3 py-2 text-sm font-semibold text-emerald-800">Your concept is saved.</p> : null}
                <h2 className="font-display text-2xl font-bold">Make this collaboration real</h2>
                <p className="text-sm text-[#3B3660]">Your concept is saved for {Math.max(0, daysLeft(account.endsAt, new Date()))} more days.</p>
                {one(params, "later") ? null : (
                  <>
                    <form action={actionConceptFinishSignup}>
                      <input type="hidden" name="r" value={concept.id} />
                      <button type="submit" className={`w-full rounded-xl px-4 py-3 text-lg font-bold ${LIME}`}>
                        Finish signup
                      </button>
                    </form>
                    <Link href={`/global-collab?r=${concept.id}&later=1#save`} className="block text-center text-sm font-semibold text-[#6D28D9] underline">
                      Maybe later
                    </Link>
                  </>
                )}
                <form action={actionConceptSignOut}>
                  <button type="submit" className="text-xs text-[#5B5675] underline">
                    Sign out of this page
                  </button>
                </form>
              </>
            ) : (
              <>
                <h2 className="font-display text-2xl font-bold">Save my concept</h2>
                <ErrorNote message={step || one(params, "member") ? error : ""} />
                {one(params, "member") ? (
                  <p className="rounded-xl border border-[#C9C2DA] bg-white p-4 text-sm">
                    This email already has an Influrios account.{" "}
                    <Link href="/login" className="font-semibold text-[#6D28D9] underline">
                      Sign in
                    </Link>{" "}
                    to find collaborators there.
                  </p>
                ) : step === "code" ? (
                  <form action={actionSaveConcept} className="space-y-3">
                    <input type="hidden" name="r" value={concept.id} />
                    <p className="text-sm text-[#3B3660]">We sent a 6-digit code to your email.</p>
                    <input name="code" inputMode="numeric" autoComplete="one-time-code" required placeholder="6-digit code" aria-label="Verification code" className={lightInput} />
                    <button type="submit" className={`w-full rounded-xl px-4 py-3 font-bold ${LIME}`}>
                      Verify email
                    </button>
                    <Link href={`/global-collab?r=${concept.id}#save`} className="block text-center text-sm text-[#5B5675] underline">
                      Send a new code
                    </Link>
                  </form>
                ) : (
                  <form action={actionSendConceptCode} className="space-y-3">
                    <input type="hidden" name="r" value={concept.id} />
                    <div className="grid grid-cols-[8rem_1fr] gap-2">
                      <select name="platform" required defaultValue={concept.platform || "INSTAGRAM"} aria-label="Social platform" className={lightInput}>
                        {IDEAS_PLATFORMS.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <input name="handle" required placeholder="@yourname" defaultValue={concept.handle} aria-label="Social handle" autoComplete="off" className={lightInput} />
                    </div>
                    <input name="email" type="email" autoComplete="email" required placeholder="Email address" aria-label="Email address" className={lightInput} />
                    <button type="submit" className={`w-full rounded-xl px-4 py-3 font-bold ${LIME}`}>
                      Email me a verification code
                    </button>
                    <p className="text-center text-sm text-[#3B3660]">Your temporary account lasts {settings.temporaryDays} days.</p>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
        <Link href="/global-collab" className="inline-block text-sm text-white/80 underline">
          Start again
        </Link>
      </div>
    </section>
  );
}
