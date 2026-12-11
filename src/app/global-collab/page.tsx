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
import { getLandingContent } from "@/lib/marketing/content";
import { CollabPhotoCard } from "@/components/marketing/collab-photo-card";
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

async function Entry({ error, params }: { error: string; params: Params }) {
  const content = await getLandingContent("global");
  const phrases = content.examples.length ? content.examples.map((example) => example.title) : ["One dish, three cities"];
  return (
    <SliderGroup count={content.slides.length} intervalSeconds={content.intervalSeconds} className="relative overflow-hidden text-white" style={{ background: PLUM }}>
      <Brush className="-left-10 top-16 w-72" />
      <Brush className="-right-10 bottom-10 w-80" />
      <div className="relative mx-auto grid max-w-[90rem] gap-10 px-4 py-12 sm:px-8 lg:grid-cols-[minmax(0,32rem)_1fr] lg:py-14">
        <div className="relative z-10 space-y-5">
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

/** Board 05's slanted photo strip: one panel per place, joined by the dashed route. */
function RouteStrip({ stops }: { stops: { name: string; image: string }[] }) {
  const n = stops.length;
  return (
    <div className="relative aspect-[1852/1060] w-full overflow-hidden">
      {stops.map((stop, index) => {
        const left = (index / n) * 100;
        const right = ((index + 1) / n) * 100;
        const slant = 6;
        const clip = `polygon(${index === 0 ? left + slant : left + slant}% 0, ${right + (index === n - 1 ? 0 : slant)}% 0, ${right}% 100%, ${left}% 100%)`;
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={stop.name} src={stop.image} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ clipPath: clip, objectPosition: `${(index / Math.max(1, n - 1)) * 100}% 40%` }} />
        );
      })}
      {stops.slice(1).map((stop, index) => {
        const x = ((index + 1) / n) * 100;
        return <span key={stop.name} aria-hidden className="absolute inset-y-0 w-2 bg-[#24093A]" style={{ left: `${x}%`, transform: "skewX(-3.4deg) translateX(-50%)", transformOrigin: "bottom" }} />;
      })}
      <div className="absolute inset-0 bg-gradient-to-t from-[#24093A]/70 via-transparent to-transparent" />
      <svg className="absolute inset-x-[10%] bottom-[18%] h-16 w-[80%]" viewBox="0 0 600 60" fill="none" preserveAspectRatio="none" aria-hidden>
        <path d="M0 30 C 80 0, 150 60, 230 30 S 380 0, 460 30 S 560 55, 600 25" stroke="#A78BFA" strokeWidth="5" strokeDasharray="12 10" strokeLinecap="round" />
      </svg>
      {stops.map((stop, index) => (
        <CityTag key={stop.name} name={stop.name} className="bottom-[5%] -translate-x-1/2" style={{ left: `${((index + 0.5) / n) * 100}%` }} />
      ))}
    </div>
  );
}

function RoleCard({ tag, partner, you, idea, image, business }: { tag: string; partner: PossiblePartner | null; you: string; idea: string; image: string; business?: boolean }) {
  if (!partner)
    return (
      <li className="flex min-h-[20rem] flex-col items-start justify-center gap-4 rounded-3xl border-2 border-dashed border-white/25 p-6">
        <span className="-rotate-3 px-3 py-0.5 font-display text-lg font-extrabold text-[#24093A]" style={{ background: CORAL }}>
          {tag}
        </span>
        <p className="text-white/80">This role is still open. Partners in {tag} appear here as influencers there join Influrios.</p>
      </li>
    );
  return (
    <CollabPhotoCard
      image={image}
      kind={business ? "Brand partner" : "Creator partner"}
      tag={tag}
      title={business ? partner.displayName : `${partner.displayName.split(" ")[0]} in ${partner.place.split(", ")[0]}`}
      pairing={`You × ${business ? partner.displayName : partner.handle}`}
      meta={[partner.field, partner.place].filter(Boolean).join(" · ")}
      you={{ initials: initials(you) }}
      partnerImage={partner.image}
      idea={idea}
      why={partner.reasons.join(" · ")}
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
  if (!concept) return <Entry error={id ? "This concept has expired or belongs to another browser. Start again." : error} params={params} />;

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
  const stops = [{ name: home, image: homeImage }, ...plan.roles.map((role, index) => ({ name: role.countryName, image: roleImages[index]! }))];

  return (
    <section className="relative overflow-hidden text-white" style={{ background: PLUM }}>
      <Brush className="-left-10 top-16 w-72" />
      <Brush className="-right-10 top-[42rem] w-80" />
      <div className="relative mx-auto max-w-[90rem] space-y-12 px-4 py-12 sm:px-8">
        {/* Board 05 layout: the concept as the headline, the countries as a slanted photo route. */}
        <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,34rem)_1fr]">
          <div className="relative z-10 space-y-5">
            <p className="text-sm font-semibold uppercase tracking-wider text-[#D7F53A]">
              {home} → {plan.roles.map((role) => role.countryName).join(" + ")} · {specialtyLabel(concept.specialty)}
            </p>
            <span className="inline-block rounded-full bg-[#4C1D95] px-5 py-1.5 text-lg font-bold">{saved ? "Your saved concept" : "Your concept"}</span>
            <ConceptTitle text={plan.title} />
            <p className="text-xl text-white/85">{plan.summary}</p>
            {report?.source === "provider" && report.contentIdeas[0] ? <p className="text-white/80">{report.contentIdeas[0]}</p> : null}
            <ul className="flex flex-wrap gap-2">
              {[concept.language, formatLabel(concept.format), plan.timeline].map((chip) => (
                <li key={chip} className="rounded-full bg-white/10 px-4 py-1.5 text-sm font-semibold ring-1 ring-white/20">
                  {chip}
                </li>
              ))}
            </ul>
          </div>
          <RouteStrip stops={stops} />
        </div>
        <ErrorNote message={error && !step ? error : ""} />

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_26rem]">
          <div className="space-y-10">
            <div className="rounded-3xl bg-white/[0.06] p-6 ring-1 ring-white/15 sm:p-8">
              <h2 className="font-display text-2xl font-bold">What everyone makes</h2>
              <ol className="mt-5 grid gap-4 sm:grid-cols-3">
                {plan.deliverables.map((item, index) => (
                  <li key={item} className="flex gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display font-extrabold text-[#24093A]" style={{ background: CORAL }}>
                      {index + 1}
                    </span>
                    <span className="pt-1.5 text-white/90">{item}</span>
                  </li>
                ))}
              </ol>
            </div>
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
                    image={roleImages[index]!}
                    idea={
                      index === 0 && report?.source === "provider" && report.contentIdeas[1]
                        ? report.contentIdeas[1]
                        : `You film the ${field} story in ${home}; ${role.partner?.displayName.split(" ")[0] ?? "your partner"} films the same idea in ${role.countryName}, as ${format}.`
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
                    image={businessImage}
                    idea={`${plan.business.displayName} could back the series and share it with its customers across borders.`}
                  />
                ) : null}
              </ul>
            </div>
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
