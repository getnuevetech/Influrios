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
import { SlideImages, SlideSwitch, SliderControls, SliderGroup } from "@/components/marketing/hero-slider";
import {
  actionFindIdeas,
  actionIdeasFinishSignup,
  actionIdeasReturnSignIn,
  actionIdeasSignOut,
  actionSaveIdeas,
  actionSendIdeasCode,
  actionSendIdeasReturnCode,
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
    title: "Find your next collaborator · Influrios",
    description: "Get campaign ideas built around what you do: brand deals and creator collaborations matched to your specialty.",
  };
  // Results and sign-in steps are private to the visitor.
  return one(params, "r") || one(params, "step") ? { ...base, robots: { index: false, follow: false } } : base;
}

const LIME = "bg-[#D7F53A] text-[#1E0B2B] hover:bg-[#E3FA6B]";
const CANVAS = "bg-[radial-gradient(120%_80%_at_80%_0%,#7A1E8C_0%,#3A0B4D_45%,#1E0B2B_100%)] text-white";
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

function IdeaCardView({ card, visitor, saved, intakeId }: { card: IdeaCard; visitor: string; saved: boolean; intakeId: string }) {
  return (
    <li className="flex flex-col rounded-3xl bg-white p-5 text-[#2A1240] shadow-lg">
      <div className="flex items-center gap-2">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#2A1240] text-sm font-bold text-[#D7F53A]" aria-hidden>
          {initials(visitor)}
        </span>
        <span className="text-lg font-bold text-[#8B2BE2]" aria-hidden>
          ×
        </span>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={card.partner.image} alt="" width={48} height={48} className="h-12 w-12 rounded-full" />
        <div className="min-w-0 pl-1">
          <p className="truncate font-semibold">{card.pairing}</p>
          <p className="truncate text-xs text-[#6B5A80]">
            {card.partner.field} · {card.partner.place}
          </p>
        </div>
      </div>
      <h3 className="mt-4 font-display text-xl font-bold leading-snug">{card.title}</h3>
      <p className="mt-1 text-sm">{card.idea}</p>
      <dl className="mt-3 space-y-2 text-sm">
        <div>
          <dt className="font-semibold">Deliverables</dt>
          <dd>
            <ul className="list-inside list-disc text-[#3D2A55]">
              {card.deliverables.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Timeline</dt>
          <dd className="text-[#3D2A55]">{card.timeline}</dd>
        </div>
        <div>
          <dt className="font-semibold">Budget</dt>
          <dd className="text-[#3D2A55]">{card.budget}</dd>
        </div>
        {card.why.length ? (
          <div>
            <dt className="font-semibold">Why it fits</dt>
            <dd className="text-[#3D2A55]">{card.why.join(" · ")}</dd>
          </div>
        ) : null}
      </dl>
      <div className="mt-auto pt-4">
        {saved ? (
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
        )}
      </div>
    </li>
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
  const settings = await getIntakeSettings();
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
  if (!intake) return <Entry error={id ? "These ideas have expired or belong to another browser. Search again." : error} params={params} />;

  const input: IdeasInput = { platform: intake.platform as IdeasInput["platform"], handle: intake.handle, specialty: intake.specialty, country: intake.country, city: intake.city };
  const { result, report } = await ideasResult(intake);
  const cards = ideaCards(input, result, report);
  const saved = Boolean(intake.accountId && account && intake.accountId === account.id);
  const members = saved ? await memberMatchesFor(intake) : [];
  const visitor = `@${intake.handle}`;
  const cardHref = `/get-your-card?${new URLSearchParams({ platform: intake.platform, handle: intake.handle, specialty: intake.specialty, country: intake.country, city: intake.city }).toString()}`;

  return (
    <section className={CANVAS}>
      <div className="mx-auto max-w-[90rem] space-y-8 px-4 py-12 sm:px-6">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-wider text-[#D7F53A]">
            {visitor} · {specialtyLabel(intake.specialty)}
          </p>
          <h1 className="font-display text-4xl font-extrabold sm:text-5xl">{result.title}</h1>
          <p className="text-lg text-white/85">{result.line}</p>
        </div>
        <ErrorNote message={error && !one(params, "step") ? error : ""} />
        {cards.length ? (
          <ul className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {cards.map((card) => (
              <IdeaCardView key={card.partner.id} card={card} visitor={visitor} saved={saved} intakeId={intake.id} />
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl bg-white/10 p-5 text-white/85">
            We are lining up partners for {specialtyLabel(intake.specialty).toLowerCase()}. Save your search and we will email you when they are ready.
          </p>
        )}
        <Members members={members} />

        <div id="save" className="max-w-2xl scroll-mt-24 space-y-4 rounded-3xl bg-white p-6 text-[#2A1240] shadow-xl">
          {saved && account ? (
            <>
              {step === "saved" ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">Your ideas are saved.</p> : null}
              <h2 className="font-display text-2xl font-bold">Make these collaborations real</h2>
              <p className="text-sm text-[#4B3A60]">
                Your ideas are saved for {Math.max(0, daysLeft(account.endsAt, new Date()))} more days. Return before your temporary account expires.
              </p>
              {one(params, "later") ? null : (
                <div className="flex flex-wrap items-center gap-3">
                  <form action={actionIdeasFinishSignup}>
                    <input type="hidden" name="r" value={intake.id} />
                    <button type="submit" className="btn-primary">
                      Finish signup
                    </button>
                  </form>
                  <Link href={`/collab-ideas?r=${intake.id}&later=1#save`} className="btn-secondary">
                    Maybe later
                  </Link>
                </div>
              )}
              {account.card ? (
                <p className="text-sm">
                  <Link href={`/card-preview?name=${account.card.name}`} className="font-semibold text-violet underline">
                    See my Influrios Card
                  </Link>
                </p>
              ) : settings.cardIntakeEnabled ? (
                <p className="text-sm">
                  Want one link for all your socials?{" "}
                  <Link href={cardHref} className="font-semibold text-violet underline">
                    Create my Card
                  </Link>
                </p>
              ) : null}
              <form action={actionIdeasSignOut}>
                <button type="submit" className="text-xs text-[#6B5A80] underline">
                  Sign out of this page
                </button>
              </form>
            </>
          ) : (
            <>
              <h2 className="font-display text-2xl font-bold">Save my ideas</h2>
              <p className="text-sm text-[#4B3A60]">
                Free. We keep them for {settings.temporaryDays} days in a temporary account, and email you a link back.
              </p>
              <ErrorNote message={one(params, "step") || one(params, "member") ? error : ""} />
              {one(params, "member") ? (
                <p className="rounded-xl border border-border p-4 text-sm">
                  This email already has an Influrios account.{" "}
                  <Link href="/login" className="font-semibold text-violet underline">
                    Sign in
                  </Link>{" "}
                  to find collaborators there.
                </p>
              ) : step === "code" ? (
                <form action={actionSaveIdeas} className="space-y-3">
                  <input type="hidden" name="r" value={intake.id} />
                  <label htmlFor="ci-save-code" className="block text-sm font-semibold">
                    Code from your email
                  </label>
                  <input id="ci-save-code" name="code" inputMode="numeric" autoComplete="one-time-code" required className="w-full rounded-xl border border-border px-3 py-2" />
                  <button type="submit" className={`w-full rounded-xl px-4 py-3 font-bold ${LIME}`}>
                    Verify email
                  </button>
                  <Link href={`/collab-ideas?r=${intake.id}#save`} className="block text-center text-sm text-[#6B5A80] underline">
                    Send a new code
                  </Link>
                </form>
              ) : (
                <form action={actionSendIdeasCode} className="space-y-3">
                  <input type="hidden" name="r" value={intake.id} />
                  <label htmlFor="ci-save-email" className="block text-sm font-semibold">
                    Email
                  </label>
                  <input id="ci-save-email" name="email" type="email" autoComplete="email" required className="w-full rounded-xl border border-border px-3 py-2" />
                  <button type="submit" className={`w-full rounded-xl px-4 py-3 font-bold ${LIME}`}>
                    Email me a verification code
                  </button>
                </form>
              )}
            </>
          )}
        </div>
        <Link href="/collab-ideas" className="inline-block text-sm text-white/80 underline">
          Search again
        </Link>
      </div>
    </section>
  );
}
