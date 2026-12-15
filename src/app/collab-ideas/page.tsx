import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CountrySelect } from "@/components/country-select";
import { daysLeft } from "@/lib/marketing/lifecycle";
import { ideaCards, IDEAS_PLATFORMS, type IdeaCard, type IdeasInput } from "@/lib/marketing/ideas";
import { ideasResult, intakeForOwner, memberMatchesFor, type MemberMatch } from "@/lib/marketing/ideas-store";
import { currentMarketingAccount, guestKeyHash, returnEmail } from "@/lib/marketing/request";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { SPECIALTY_TAXONOMY, specialtyLabel } from "@/lib/seed-data";
import { getLandingContent } from "@/lib/marketing/content";
import { activeDemoProfiles } from "@/lib/marketing/demo-store";
import { demoExamples } from "@/lib/marketing/examples";
import { PairingCard } from "@/components/marketing/pairing-card";
import { ideaPairingProps } from "@/components/marketing/idea-pairing";
import { photoPicker } from "@/lib/marketing/result-photos";
import { resolveCountry } from "@/lib/countries";
import { SlideImages, SlideSwitch, SliderControls, SliderGroup } from "@/components/marketing/hero-slider";
import { introFormHref, introHref, showIntro } from "@/lib/marketing/intro";
import {
  actionFindIdeas,
  actionIdeasFinishSignup,
  actionIdeasReturnSignIn,
  actionIdeasSignOut,
  actionSaveIdeas,
  actionSendIdeasCode,
  actionSendIdeasReturnCode,
} from "./actions";
import { renderWording } from "@/lib/wording/render";
import { getWording } from "@/lib/wording/store";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

function one(params: Params, key: string) {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<Params> }): Promise<Metadata> {
  const params = await searchParams;
  const base = {
    title: "Find your next collaborator · Influrios",
    description: "Get campaign ideas built around what you do: brand deals and creator collaborations matched to your specialty.",
  };
  // Results and sign-in steps are private to the visitor.
  return one(params, "r") || one(params, "step") ? { ...base, robots: { index: false, follow: false } } : base;
}

const LIME = "bg-[#D7F53A] text-[#1E0B2B] hover:bg-[#E3FA6B]";
const CANVAS = "bg-[radial-gradient(120%_80%_at_80%_0%,#7A1E8C_0%,#3A0B4D_45%,#1E0B2B_100%)] text-white";
/** Board 02's glow, in board 03's magenta. */
const RESULT_CANVAS =
  "bg-[radial-gradient(70%_55%_at_12%_8%,#8E1F9E_0%,transparent_60%),radial-gradient(70%_55%_at_92%_12%,#6D28D9_0%,transparent_55%),linear-gradient(180deg,#3A0B4D_0%,#25093A_55%,#1A0629_100%)] text-white";
const LIGHT_INPUT = "w-full rounded-xl border border-[#C9C2DA] bg-white px-4 py-3 text-base text-[#2A1240] outline-none placeholder:text-[#7C6A91] focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/25";
const fieldBox = "flex items-center gap-3 rounded-2xl bg-white/95 px-4 py-2.5 text-[#2A1240] shadow-sm focus-within:ring-2 focus-within:ring-[#D7F53A]";
const control = "w-full bg-transparent text-base font-medium text-[#2A1240] outline-none placeholder:text-[#7C6A91]";

function Icon({ name }: { name: "platform" | "at" | "spark" | "pin" | "city" }) {
  const common = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, "aria-hidden": true } as const;
  if (name === "platform")
    return (
      <svg {...common}>
        <rect x="3" y="5" width="18" height="14" rx="3" />
        <path d="M10 9.5v5l4.5-2.5z" />
      </svg>
    );
  if (name === "at")
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1" />
      </svg>
    );
  if (name === "spark")
    return (
      <svg {...common}>
        <path d="M12 3l2 6.5L20.5 12 14 14l-2 7-2-7-6.5-2L10 9.5z" />
      </svg>
    );
  return (
    <svg {...common}>
      <path d="M12 21s-6-5.5-6-11a6 6 0 1 1 12 0c0 5.5-6 11-6 11z" />
      <circle cx="12" cy="10" r="2.2" />
    </svg>
  );
}

function Field({ label, icon, children, htmlFor }: { label: string; icon: Parameters<typeof Icon>[0]["name"]; children: React.ReactNode; htmlFor: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-semibold text-white/90">
        {label}
      </label>
      <div className={fieldBox}>
        <span className="shrink-0 text-[#5B2A86]">
          <Icon name={icon} />
        </span>
        {children}
      </div>
    </div>
  );
}

function ErrorNote({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
      {message}
    </p>
  );
}

type Ticket = { key: string; label: string; title: string; line: string; image: string };

function ExampleTicket({ ticket }: { ticket: Ticket }) {
  return (
    <div className="relative flex max-w-xl rotate-[-4deg] items-stretch rounded-2xl bg-[#F3E8FF] text-[#2A1240] shadow-2xl shadow-black/40">
      <span className="absolute inset-y-3 left-3 w-2.5 rounded bg-[#8B2BE2]" aria-hidden />
      <div className="min-w-0 flex-1 py-6 pl-10 pr-5">
        <p className="text-lg font-semibold text-[#8B2BE2]">{ticket.label}</p>
        <p className="mt-1 font-display text-3xl font-extrabold leading-tight tracking-tight">{ticket.title}</p>
        <p className="mt-1 text-lg">{ticket.line}</p>
      </div>
      <div className="hidden w-44 shrink-0 border-l-2 border-dashed border-[#8B2BE2]/40 p-3 sm:block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={ticket.image} alt="" className="h-full w-full rounded-xl object-cover" />
      </div>
    </div>
  );
}

const WINE = "#8E1C4F";

/**
 * The intro before the form (approved design 2026-12-13): cream page, photo hero cut on a diagonal, then an
 * example collaboration whose photo and partner roles change with the hero photo.
 */
async function Intro({ params }: { params: Params }) {
  const content = await getLandingContent("collab");
  const intro = content.intro;
  const slides = content.slides;
  return (
    <SliderGroup count={slides.length} intervalSeconds={content.intervalSeconds} className="bg-[#FDF4EC] text-[#14101A]">
      <div className="relative overflow-hidden">
        {/* Photo: under the text on phones, the right of the hero on wide screens, its left edge cut on a diagonal. */}
        <div className="relative aspect-[4/3] w-full sm:aspect-[16/9] lg:absolute lg:inset-y-0 lg:right-0 lg:aspect-auto lg:w-[64%]">
          <SlideImages slides={slides} className="absolute inset-0 lg:[clip-path:polygon(24%_0,100%_0,100%_100%,0_100%)]" imgClassName="object-[center_30%]" />
          <span aria-hidden className="absolute bottom-0 right-0 h-28 w-24 bg-[#F79A3E] sm:h-40 sm:w-32" style={{ clipPath: "polygon(100% 0, 100% 100%, 0 100%)" }} />
          <SliderControls labels={slides.map((slide) => slide.alt)} className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/35 px-3 py-1.5 lg:left-auto lg:right-36 lg:translate-x-0" />
        </div>
        <div className="relative mx-auto max-w-[90rem] px-4 sm:px-6 lg:min-h-[36rem]">
          <div className="max-w-[44rem] space-y-6 py-10 lg:py-20">
            <h1 className="font-display text-5xl font-extrabold leading-[1] tracking-tight sm:text-6xl xl:text-[4rem]">
              {intro.headline}
              {intro.headlineAccent ? (
                <span className="block" style={{ color: WINE }}>
                  {intro.headlineAccent}
                </span>
              ) : null}
            </h1>
            <p className="max-w-xl text-xl leading-snug text-[#2B2430] sm:text-2xl">{intro.subheading}</p>
            <div className="flex flex-wrap items-center gap-x-8 gap-y-4 pt-2">
              <Link href={introFormHref("/collab-ideas", params)} className="inline-flex items-center rounded-full px-10 py-4 text-xl font-bold text-white shadow-lg shadow-[#8E1C4F]/25 transition hover:brightness-110" style={{ background: WINE }}>
                {intro.ctaLabel}
              </Link>
              {intro.secondaryLabel ? (
                <Link href="/collab-ideas?step=return" className="text-lg font-semibold underline decoration-2 underline-offset-[6px]" style={{ color: WINE }}>
                  {intro.secondaryLabel}
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto max-w-[90rem] px-4 py-10 sm:px-6 lg:py-12">
        <SlideSwitch
          items={intro.examples.map((example, index) => (
            <div key={index} className="grid items-center gap-8 md:grid-cols-[minmax(0,34rem)_1fr]">
              {example.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={example.image} alt="" className="aspect-[2/1] w-full rounded-2xl object-cover shadow-md" />
              ) : (
                <span className="hidden md:block" />
              )}
              <div>
                <span className="inline-block rounded-full bg-[#FDDCBD] px-5 py-1.5 text-lg font-bold text-[#B4410F]">{intro.exampleLabel}</span>
                <p className="mt-3 font-display text-4xl font-extrabold tracking-tight sm:text-5xl" style={{ color: WINE }}>
                  {example.title}
                </p>
                <dl className="mt-5 space-y-3 text-lg sm:text-xl">
                  {example.lines.map((line, row) => (
                    <div key={row} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      {line.label ? <dt className="font-display font-bold">{line.label}</dt> : null}
                      {line.label ? <span aria-hidden className="h-6 w-0.5 self-center bg-[#F79A3E]" /> : null}
                      <dd className="text-[#2B2430]">{line.text}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          ))}
        />
        {intro.footnote ? <p className="mt-10 text-center text-lg text-[#2B2430]">{intro.footnote}</p> : null}
      </div>
    </SliderGroup>
  );
}

async function Entry({ error, params }: { error: string; params: Params }) {
  const content = await getLandingContent("collab");
  const tickets: Ticket[] = content.examples.length
    ? content.examples.map((example, index) => ({ key: `admin-${index}`, label: content.examplesTitle, title: example.title, line: example.line, image: example.image || "/demo/categories/cat-lifestyle.jpg" }))
    : demoExamples(await activeDemoProfiles().catch(() => []), 6).map((example) => ({ key: example.key, label: content.examplesTitle, title: example.title, line: example.line, image: example.image }));
  return (
    <SliderGroup count={content.slides.length} intervalSeconds={content.intervalSeconds} className="relative overflow-hidden bg-[#3A0B4D] text-white">
      {/* Board 03: the photo fills the hero; a magenta wash from the left keeps the type readable. */}
      <SlideImages slides={content.slides} className="absolute inset-y-0 right-0 h-full w-full lg:w-[66%]" imgClassName="object-[center_30%]" />
      <div
        className="absolute inset-0"
        aria-hidden
        style={{ background: "linear-gradient(90deg, #4A0F5C 0%, rgba(74,15,92,0.96) 36%, rgba(110,20,110,0.4) 56%, rgba(120,20,120,0.1) 75%, rgba(60,10,70,0.25) 100%)" }}
      />
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-[#3A0B4D]/70 to-transparent" aria-hidden />
      <div className="relative mx-auto grid max-w-[90rem] items-end gap-10 px-4 py-12 sm:px-6 lg:min-h-[40rem] lg:grid-cols-[minmax(0,44rem)_1fr] lg:py-16">
        <div className="relative z-10 space-y-6">
          <Link href={introHref("/collab-ideas", params)} className="inline-flex items-center gap-1.5 font-semibold text-white/90 underline-offset-4 hover:underline">
            <span aria-hidden>←</span> Back
          </Link>
          <h1 className="font-display text-5xl font-extrabold leading-[0.92] tracking-tight drop-shadow-lg sm:text-6xl lg:text-[4.75rem]">
            {content.headline}
            {content.headlineAccent ? <span className="block text-[#D7F53A]">{content.headlineAccent}</span> : null}
          </h1>
          <p className="text-2xl text-white/90">{content.subheading}</p>
          <form action={actionFindIdeas} className="max-w-lg space-y-3 rounded-3xl bg-[#E9D5FF]/80 p-6 text-[#2A1240] shadow-2xl shadow-black/30 ring-1 ring-white/60 backdrop-blur-md [&_label]:text-[#3D1A5B]">
            {["utm_source", "utm_campaign", "utm_medium"].map((key) => (
              <input key={key} type="hidden" name={key} value={one(params, key)} />
            ))}
            <ErrorNote message={error} />
            <Field label="Social platform" icon="platform" htmlFor="ci-platform">
              <select id="ci-platform" name="platform" required defaultValue={IDEAS_PLATFORMS.some(([value]) => value === one(params, "platform")) ? one(params, "platform") : ""} className={control}>
                <option value="" disabled>
                  Choose a platform
                </option>
                {IDEAS_PLATFORMS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Social handle" icon="at" htmlFor="ci-handle">
              <input id="ci-handle" name="handle" required placeholder="@yourname" autoComplete="off" defaultValue={one(params, "handle")} className={control} />
            </Field>
            <Field label="Specialty" icon="spark" htmlFor="ci-specialty">
              <select id="ci-specialty" name="specialty" required defaultValue={SPECIALTY_TAXONOMY.some((row) => row.slug === one(params, "specialty")) ? one(params, "specialty") : ""} className={control}>
                <option value="" disabled>
                  Choose your specialty
                </option>
                {SPECIALTY_TAXONOMY.map((row) => (
                  <option key={row.slug} value={row.slug}>
                    {row.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Country" icon="pin" htmlFor="ci-country">
                <CountrySelect id="ci-country" name="country" valueKind="code" required defaultValue={one(params, "country")} className={control} />
              </Field>
              <Field label="City (optional)" icon="pin" htmlFor="ci-city">
                <input id="ci-city" name="city" placeholder="Your city" defaultValue={one(params, "city")} className={control} />
              </Field>
            </div>
            <button type="submit" className={`w-full rounded-2xl px-6 py-4 text-lg font-bold transition ${LIME}`}>
              {content.ctaLabel}
            </button>
          </form>
          <p className="text-sm text-white/75">
            Saved ideas before?{" "}
            <Link href="/collab-ideas?step=return" className="font-semibold text-white underline">
              Open them
            </Link>
          </p>
        </div>
        <div className="relative space-y-6 pb-6 lg:flex lg:flex-col lg:items-end">
          <SlideSwitch items={tickets.map((ticket) => <ExampleTicket key={ticket.key} ticket={ticket} />)} className="w-full max-w-xl lg:justify-items-end" />
          <SliderControls labels={content.slides.map((slide) => slide.alt)} className="lg:pr-4" />
        </div>
      </div>
    </SliderGroup>
  );
}

function initials(handle: string) {
  return handle.replace(/^@/, "").slice(0, 2).toUpperCase();
}

function IdeaCardView({ card, visitor, specialty, image, saved, intakeId }: { card: IdeaCard; visitor: string; specialty: string; image: string; saved: boolean; intakeId: string }) {
  const action = saved ? (
    <form action={actionIdeasFinishSignup}>
      <input type="hidden" name="r" value={intakeId} />
      <button type="submit" className={`w-full rounded-xl px-4 py-2.5 font-bold ${LIME}`}>
        Make this real
      </button>
    </form>
  ) : (
    <a href="#save" className={`block w-full rounded-xl px-4 py-2.5 text-center font-bold ${LIME}`}>
      Make this real
    </a>
  );
  return <PairingCard {...ideaPairingProps(card, { image, you: { name: "You", field: specialty, initials: initials(visitor) } })} action={action} />;
}

/** Board 02's Card, worded for this page: who the ideas are for. */
function ProfileCard({ handle, specialty, place, platform }: { handle: string; specialty: string; place: string; platform: string }) {
  return (
    <div className="w-full max-w-[16rem] shrink-0 rounded-3xl bg-gradient-to-b from-[#5B21B6] via-[#3B0F7A] to-[#1E0B3B] p-6 text-center shadow-2xl shadow-black/40 ring-2 ring-[#A78BFA]/60">
      <p className="text-sm font-semibold tracking-wide text-white/80">Your profile</p>
      <span className="mx-auto mt-4 flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-[#D7F53A] to-[#A3E635] font-display text-3xl font-extrabold text-[#1E0B2B] ring-4 ring-[#A78BFA]/70" aria-hidden>
        {initials(handle)}
      </span>
      <p className="mt-4 truncate font-display text-2xl font-bold">{handle}</p>
      <p className="mt-1 text-sm text-white/80">{platform}</p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-white/90">
        <span className="inline-flex items-center gap-1 [&_svg]:h-4 [&_svg]:w-4">
          <Icon name="spark" />
          {specialty}
        </span>
        {place ? (
          <span className="inline-flex items-center gap-1 [&_svg]:h-4 [&_svg]:w-4">
            <Icon name="pin" />
            {place}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function Members({ members }: { members: MemberMatch[] }) {
  if (!members.length) return null;
  return (
    <div className="space-y-3">
      <h3 className="font-display text-2xl font-bold">Influrios members open to collaborations</h3>
      <ul className="grid gap-3 sm:grid-cols-3">
        {members.map((member) => (
          <li key={member.slug}>
            <Link href={`/c/${member.slug}`} className="flex items-center gap-3 rounded-2xl bg-white/10 p-3 ring-1 ring-white/20 hover:bg-white/15">
              {member.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={member.image} alt="" width={44} height={44} className="h-11 w-11 rounded-full object-cover" />
              ) : null}
              <span className="min-w-0">
                <span className="block truncate font-semibold">{member.displayName}</span>
                <span className="block truncate text-xs text-white/75">
                  {member.field} · {member.place}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default async function CollabIdeasPage({ searchParams }: { searchParams: Promise<Params> }) {
  const [settings, wording] = await Promise.all([getIntakeSettings(), getWording()]);
  if (!settings.influencerIntakeEnabled) notFound();
  const params = await searchParams;
  const step = one(params, "step");
  const error = one(params, "error");

  if (step === "return" || step === "return-code") {
    const email = step === "return-code" ? await returnEmail() : "";
    return (
      <section className={`${CANVAS} min-h-[70vh]`}>
        <div className="mx-auto max-w-xl space-y-5 px-4 py-16 sm:px-6">
          <h1 className="font-display text-4xl font-extrabold">Open your saved ideas</h1>
          <ErrorNote message={error} />
          {step === "return-code" && email ? (
            <form action={actionIdeasReturnSignIn} className="space-y-3">
              <p className="text-white/85">If {email} has saved ideas, we sent it a 6-digit code.</p>
              <Field label="Code" icon="spark" htmlFor="ci-code">
                <input id="ci-code" name="code" inputMode="numeric" autoComplete="one-time-code" required className={control} />
              </Field>
              <button type="submit" className={`w-full rounded-2xl px-6 py-3 font-bold ${LIME}`}>
                Open my ideas
              </button>
              <Link href="/collab-ideas?step=return" className="block text-center text-sm text-white/80 underline">
                Use another email
              </Link>
            </form>
          ) : (
            <form action={actionSendIdeasReturnCode} className="space-y-3">
              <Field label="Email" icon="at" htmlFor="ci-email">
                <input id="ci-email" name="email" type="email" autoComplete="email" required className={control} />
              </Field>
              <button type="submit" className={`w-full rounded-2xl px-6 py-3 font-bold ${LIME}`}>
                Email me a verification code
              </button>
            </form>
          )}
        </div>
      </section>
    );
  }

  const id = one(params, "r");
  const account = await currentMarketingAccount();
  const intake = id ? await intakeForOwner(id, { guestKeyHash: await guestKeyHash(), accountId: account?.id ?? null }) : null;
  if (!intake) {
    // The intro comes first; its button (?step=form), a form error, prefilled values or a lost result open the form.
    if (showIntro(params)) return <Intro params={params} />;
    return <Entry error={id ? "These ideas have expired or belong to another browser. Search again." : error} params={params} />;
  }

  const input: IdeasInput = { platform: intake.platform as IdeasInput["platform"], handle: intake.handle, specialty: intake.specialty, country: intake.country, city: intake.city };
  const { result, report } = await ideasResult(intake);
  const cards = ideaCards(input, result, report);
  const saved = Boolean(intake.accountId && account && intake.accountId === account.id);
  const members = saved ? await memberMatchesFor(intake) : [];
  const visitor = `@${intake.handle}`;
  const query = new URLSearchParams({ platform: intake.platform, handle: intake.handle, specialty: intake.specialty, country: intake.country, city: intake.city }).toString();
  const cardHref = `/get-your-card?${query}`;
  const photo = photoPicker(await activeDemoProfiles().catch(() => []), intake.specialty);
  // Brand deals and creator collaborations alternate, as on the Card result (board 02).
  const brands = cards.filter((card) => card.partner.kind === "business");
  const creators = cards.filter((card) => card.partner.kind !== "business");
  const ordered = Array.from({ length: Math.max(brands.length, creators.length) }, (_, index) => [brands[index], creators[index]])
    .flat()
    .filter((card): card is IdeaCard => Boolean(card));
  const place = [intake.city, resolveCountry(intake.country)?.name ?? intake.country].filter(Boolean).join(", ");
  const platformName = IDEAS_PLATFORMS.find(([value]) => value === intake.platform)?.[1] ?? intake.platform;

  return (
    <section className={`${RESULT_CANVAS} relative overflow-hidden`}>
      <div className="relative mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-6">
        {/* Board 02 layout: title with its pill, the profile card beside the save panel, then photo ideas. */}
        <div className="flex flex-wrap items-center justify-center gap-4 text-center">
          <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">Collaboration ideas for {visitor}</h1>
          <span className="rounded-full bg-[#F3E8FF] px-4 py-1.5 text-sm font-bold text-[#3A0B4D]">{saved ? "Saved" : "Private preview"}</span>
        </div>
        <ErrorNote message={error && !one(params, "step") ? error : ""} />

        <div className="mt-8 flex flex-col items-center justify-center gap-8 md:flex-row md:items-start">
          <ProfileCard handle={visitor} specialty={specialtyLabel(intake.specialty)} place={place} platform={platformName} />
          <div id="save" className="w-full max-w-md scroll-mt-24 space-y-4 rounded-3xl bg-[#F4F1FB] p-7 text-[#2A1240] shadow-2xl shadow-black/30 sm:p-9">
            {saved && account ? (
              <>
                {step === "saved" ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">Your ideas are saved.</p> : null}
                <h2 className="font-display text-3xl font-bold">Make these real</h2>
                <p className="text-sm text-[#4B3A60]">
                  Your ideas are saved for {Math.max(0, daysLeft(account.endsAt, new Date()))} more days. Return before your temporary account expires.
                </p>
                {one(params, "later") ? null : (
                  <>
                    <form action={actionIdeasFinishSignup}>
                      <input type="hidden" name="r" value={intake.id} />
                      <button type="submit" className={`w-full rounded-2xl px-6 py-3.5 text-lg font-bold ${LIME}`}>
                        Finish signup
                      </button>
                    </form>
                    <Link href={`/collab-ideas?r=${intake.id}&later=1#save`} className="block text-center text-sm font-semibold text-[#6D28D9] underline">
                      Maybe later
                    </Link>
                  </>
                )}
                {account.card ? (
                  <p className="text-center text-sm">
                    <Link href={`/card-preview?name=${account.card.name}`} className="font-semibold text-[#6D28D9] underline">
                      See my Influrios Card
                    </Link>
                  </p>
                ) : settings.cardIntakeEnabled ? (
                  <p className="text-center text-sm">
                    Want one link for all your socials?{" "}
                    <Link href={cardHref} className="font-semibold text-[#6D28D9] underline">
                      Create my Card
                    </Link>
                  </p>
                ) : null}
                <form action={actionIdeasSignOut} className="text-center">
                  <button type="submit" className="text-xs text-[#6B5A80] underline">
                    Sign out of this page
                  </button>
                </form>
              </>
            ) : (
              <>
                <h2 className="font-display text-3xl font-bold">Save my ideas</h2>
                <ErrorNote message={one(params, "step") || one(params, "member") ? error : ""} />
                {one(params, "member") ? (
                  <p className="rounded-xl border border-[#C9C2DA] bg-white p-4 text-sm">
                    This email already has an Influrios account.{" "}
                    <Link href="/login" className="font-semibold text-[#6D28D9] underline">
                      Sign in
                    </Link>{" "}
                    to find collaborators there.
                  </p>
                ) : step === "code" ? (
                  <form action={actionSaveIdeas} className="space-y-3">
                    <input type="hidden" name="r" value={intake.id} />
                    <p className="text-sm text-[#4B3A60]">We sent a 6-digit code to your email.</p>
                    <input id="ci-save-code" name="code" inputMode="numeric" autoComplete="one-time-code" required placeholder="6-digit code" aria-label="Code from your email" className={LIGHT_INPUT} />
                    <button type="submit" className={`w-full rounded-2xl px-6 py-3.5 text-lg font-bold ${LIME}`}>
                      Verify email
                    </button>
                    <Link href={`/collab-ideas?r=${intake.id}#save`} className="block text-center text-sm text-[#6B5A80] underline">
                      Send a new code
                    </Link>
                  </form>
                ) : (
                  <form action={actionSendIdeasCode} className="space-y-3">
                    <input type="hidden" name="r" value={intake.id} />
                    <input id="ci-save-email" name="email" type="email" autoComplete="email" required placeholder="Email address" aria-label="Email" className={LIGHT_INPUT} />
                    <button type="submit" className={`w-full rounded-2xl px-6 py-3.5 text-lg font-bold ${LIME}`}>
                      Email me a verification code
                    </button>
                  </form>
                )}
                <p className="text-center text-sm text-[#4B3A60]">{renderWording(wording["marketing.temporaryAccount"], { days: settings.temporaryDays })}</p>
              </>
            )}
          </div>
        </div>

        <div className="mt-14">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{result.title}</h2>
              <p className="mt-1 text-white/75">{result.line}</p>
            </div>
            <Link href={`/collab-ideas?${query}`} className="inline-flex items-center justify-center rounded-2xl border-2 border-white/60 px-5 py-3 text-base font-semibold text-white hover:bg-white/10">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden className="mr-2">
                <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
                <circle cx="16" cy="7" r="2" />
                <circle cx="10" cy="17" r="2" />
              </svg>
              Refine ideas
            </Link>
          </div>
          {ordered.length ? (
            <ul className="mt-6 grid gap-6 md:grid-cols-2 xl:grid-cols-3">
              {ordered.map((card) => (
                <IdeaCardView key={card.partner.id} card={card} visitor={visitor} specialty={specialtyLabel(intake.specialty)} image={photo(card.partner.id)} saved={saved} intakeId={intake.id} />
              ))}
            </ul>
          ) : (
            <p className="mt-6 rounded-2xl bg-white/10 p-5 text-white/85">
              We are lining up partners for {specialtyLabel(intake.specialty).toLowerCase()}. Save your search and we will email you when they are ready.
            </p>
          )}
        </div>
        <div className="mt-10">
          <Members members={members} />
        </div>
        <Link href="/collab-ideas" className="mt-10 inline-block text-sm text-white/80 underline">
          Search again
        </Link>
      </div>
    </section>
  );
}
