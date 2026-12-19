import Link from "next/link";
import { startValue, type LandingView } from "@/lib/marketing/landing-pages";
import { notFound } from "next/navigation";
import { TemporaryCard } from "@/components/marketing/temporary-card";
import { CountrySelect } from "@/components/country-select";
import { liveCountryOptions } from "@/lib/launch-countries";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { currentMarketingAccount, guestKeyHash, returnEmail } from "@/lib/marketing/request";
import { allocateCardName, cardLinkFor, getGuestDraft } from "@/lib/marketing/store";
import { daysLeft } from "@/lib/marketing/lifecycle";
import { categoryImageFor, specialtyLabel } from "@/lib/seed-data";
import { getSpecialtyCatalog } from "@/lib/specialty-catalog";
import { resolveCountry } from "@/lib/countries";
import { possibleCollaborations, POSSIBLE_COLLABORATIONS_LINE, POSSIBLE_COLLABORATIONS_TITLE, type MarketingVisitor } from "@/lib/marketing/demo";
import { activeDemoProfiles, cardIdeasReport } from "@/lib/marketing/demo-store";
import { ideaCards, type IdeaCard, type IdeasInput } from "@/lib/marketing/ideas";
import { PairingCard, type PairingFace } from "@/components/marketing/pairing-card";
import { ideaPairingProps } from "@/components/marketing/idea-pairing";
import { resolveDefaultAvatar } from "@/lib/profile-media";
import { type LandingContent } from "@/lib/marketing/content";
import { demoExamples } from "@/lib/marketing/examples";
import { SlideImages, SlideSwitch, SliderControls, SliderGroup } from "@/components/marketing/hero-slider";
import { introFormHref, introHref, showIntro } from "@/lib/marketing/intro";
import {
  actionBuildCard,
  actionConnectSocial,
  actionFinishSignup,
  actionReturnSignIn,
  actionSaveCard,
  actionSendReturnCode,
  actionSendSaveCode,
  actionSignOut,
  actionUnsubscribe,
} from "./actions";
import { renderWording } from "@/lib/wording/render";
import { getWording } from "@/lib/wording/store";


type Params = Record<string, string | string[] | undefined>;

const PLATFORMS = [
  ["INSTAGRAM", "Instagram"],
  ["TIKTOK", "TikTok"],
  ["YOUTUBE", "YouTube"],
  ["X", "X"],
  ["FACEBOOK", "Facebook"],
] as const;

function one(params: Params, key: string) {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

const LIME = "bg-[#D7F53A] text-[#1E0B2B] hover:bg-[#E3FA6B]";
const PLUM = "#1C042B";
const CANVAS = "bg-[radial-gradient(90%_70%_at_15%_10%,#5B1A9E_0%,transparent_60%),radial-gradient(80%_60%_at_90%_15%,#6D28D9_0%,transparent_55%),linear-gradient(180deg,#2A0B5C_0%,#1E0B3B_55%,#160829_100%)] text-white";
const darkInput =
  "mt-1.5 w-full rounded-xl border-2 border-[#8B5CF6]/70 bg-[#1C042B]/60 px-4 py-3 text-base font-medium text-white outline-none placeholder:text-white/45 focus:border-[#D7F53A]";
const lightInput =
  "mt-1.5 w-full rounded-xl border border-[#C9C2DA] bg-white px-4 py-3 text-base text-[#1B1464] outline-none placeholder:text-[#7C7796] focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/25";
const limeButton = `inline-flex w-full items-center justify-center rounded-2xl px-6 py-3.5 text-lg font-bold transition ${LIME}`;
const ghostButton = "inline-flex items-center justify-center rounded-2xl border-2 border-white/60 px-5 py-3 text-base font-semibold text-white hover:bg-white/10";

function field(label: string, input: React.ReactNode, hint?: string, tone: "dark" | "light" = "dark") {
  return (
    <label className={`block text-base font-semibold ${tone === "dark" ? "text-white" : "text-[#1B1464]"}`}>
      {label}
      {input}
      {hint ? <span className={`mt-1 block text-xs font-normal ${tone === "dark" ? "text-white/60" : "text-[#5B5675]"}`}>{hint}</span> : null}
    </label>
  );
}

function ErrorNote({ message }: { message: string }) {
  if (!message) return null;
  return <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{message}</p>;
}

/** Board 02 canvas: a centered column on the violet glow. */
function ResultShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={CANVAS}>
      <section className="mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-6">{children}</section>
    </div>
  );
}

function ResultHeading({ title, pill }: { title: string; pill?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-4 text-center">
      <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">{title}</h1>
      {pill ? <span className="rounded-full bg-[#E9D5FF] px-4 py-1.5 text-sm font-bold text-[#2A0B5C]">{pill}</span> : null}
    </div>
  );
}

/** The white panel beside the Card (board 02). */
function Panel({ children }: { children: React.ReactNode }) {
  return <div className="w-full max-w-md space-y-4 rounded-3xl bg-[#F4F1FB] p-7 text-[#1B1464] shadow-2xl shadow-black/30 sm:p-9">{children}</div>;
}

type IdeaPhoto = { key: string; image: string; avatar?: string; title: string; pairing: string; line: string; kind: string; href: string; detail?: string; card: IdeaCard; you: PairingFace; youFollowers: number };

const IMAGE_FALLBACK_FIELDS = ["lifestyle", "business", "photography", "entertainment", "education", "travel"];

/** Large photo cards for "Possible collaborations" (board 02). */
function PhotoIdeas({ heading, line, ideas, refineHref }: { heading: string; line: string; ideas: IdeaPhoto[]; refineHref: string }) {
  if (!ideas.length) return null;
  return (
    <div className="mt-14">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{heading}</h2>
          <p className="mt-1 text-white/75">{line}</p>
        </div>
        {refineHref ? (
          <Link href={refineHref} className={ghostButton}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden className="mr-2">
              <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
              <circle cx="16" cy="7" r="2" />
              <circle cx="10" cy="17" r="2" />
            </svg>
            Refine ideas
          </Link>
        ) : null}
      </div>
      <ul className="mt-6 grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        {ideas.map((idea) => {
          const props = ideaPairingProps(idea.detail ? { ...idea.card, idea: idea.detail } : idea.card, { image: idea.image, you: idea.you, youFollowers: idea.youFollowers });
          return (
            <PairingCard
              key={idea.key}
              {...props}
              action={idea.href ? <Link href={idea.href} className={`block w-full rounded-xl px-4 py-3 text-center font-bold ${LIME}`}>Explore idea</Link> : undefined}
            />
          );
        })}
      </ul>
    </div>
  );
}

function ideasHref(input: { platform: string; handle: string; specialty: string; country: string; city: string }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value) query.set(key, value);
  return `/collab-ideas?${query.toString()}`;
}

/**
 * Possible collaborations for a Card, from the main pairing engine over the demo partners, using the
 * Card's specialty: up to three brand deals and three creator collaborations, alternating.
 */
async function cardIdeas(
  card: { name: string; platform: string; handle: string; specialty: string; locationCountry: string; locationCity: string; avatarUrl?: string; followers?: number },
  ideasOn: boolean,
  owner?: { kind: "draft" | "card"; id: string; cached: unknown },
): Promise<IdeaPhoto[]> {
  const specialty = card.specialty || "lifestyle";
  const country = resolveCountry(card.locationCountry)?.code ?? "";
  const input = { platform: card.platform, handle: card.handle.replace(/^@/, ""), specialty, country, city: card.locationCity };
  const href = ideasOn ? ideasHref({ ...input, specialty: card.specialty }) : "";
  const demos = await activeDemoProfiles().catch(() => []);
  const visitor: MarketingVisitor = {
    key: `card:${card.name}`,
    kind: "influencer",
    displayName: `@${input.handle}`,
    specialties: [specialty],
    country,
    city: card.locationCity,
    socials: [{ platform: (card.platform || "INSTAGRAM") as "INSTAGRAM", followers: 0 }],
  };
  const result = possibleCollaborations(visitor, demos, { limit: 3 });
  const cards = ideaCards({ ...input, platform: input.platform as IdeasInput["platform"] }, result);
  const brands = cards.filter((idea) => idea.partner.kind === "business");
  const creators = cards.filter((idea) => idea.partner.kind === "influencer");
  const picks = Array.from({ length: Math.max(brands.length, creators.length) }, (_, index) => [brands[index], creators[index]])
    .flat()
    .filter((idea): idea is NonNullable<typeof idea> => Boolean(idea))
    .slice(0, 6);
  const byId = new Map(demos.map((demo) => [demo.id, demo]));
  const mine = specialtyLabel(specialty);
  // A different photo per card: the partner's fields first, then nearby general ones.
  const usedImages = new Set<string>();
  const imageFor = (partnerId: string) => {
    const fields = [...(byId.get(partnerId)?.specialties ?? []), specialty, ...IMAGE_FALLBACK_FIELDS];
    const image = fields.map((field) => categoryImageFor(field)).find((src) => src && !usedImages.has(src)) ?? categoryImageFor(specialty);
    usedImages.add(image);
    return image;
  };
  // The creator idea gets its words from the main AI pipeline when the Card AI switch is on.
  const creator = picks.find((idea) => idea.partner.kind === "influencer");
  const report = owner && creator ? await cardIdeasReport(owner, visitor, creator.partner.id) : null;
  return picks.map((idea) => {
    const business = idea.partner.kind === "business";
    return {
      detail: report && idea === creator ? report.contentIdeas[0] : undefined,
      key: idea.partner.id,
      image: imageFor(idea.partner.id),
      avatar: idea.partner.image,
      title: idea.title,
      pairing: `You × ${business ? idea.partner.displayName : `${idea.partner.displayName} (${idea.partner.handle})`}`,
      line: `${mine} influencer + ${idea.partner.field.toLowerCase()} ${business ? "business" : "influencer"}${idea.partner.place ? ` in ${idea.partner.place}` : ""}`,
      kind: business ? "Brand deal" : "Creator collab",
      href,
      card: idea,
      you: { name: "You", field: mine, image: resolveDefaultAvatar({ socialImage: card.avatarUrl || null, gender: "unspecified", seed: card.name }) },
      youFollowers: card.followers ?? 0,
    };
  });
}

function SaveDetails({ days, template }: { days: number; template: string }) {
  return <p className="text-center text-sm text-[#3B3660]">{renderWording(template, { days })}</p>;
}

export async function GetYourCardView({ searchParams, landing }: { searchParams: Promise<Params>; landing: LandingView }) {
  const [settings, wording] = await Promise.all([getIntakeSettings(), getWording()]);
  const params = await searchParams;
  const step = one(params, "step");
  // Unsubscribe links keep working even while the page is switched off.
  if (!settings.cardIntakeEnabled && step !== "unsubscribe" && step !== "unsubscribed") notFound();
  const error = one(params, "error");
  const { primaryShortHost } = await import("@/lib/short-link");
  const shortHost = await primaryShortHost().catch(() => "inflr.me");

  if (step === "unsubscribe" || step === "unsubscribed") {
    return (
      <ResultShell>
        <div className="flex flex-col items-center gap-8">
          <ResultHeading title="Signup reminders" />
          <Panel>
            {step === "unsubscribed" ? (
              <p>Done. You will not get signup reminders. Notices about your Card going offline still arrive.</p>
            ) : (
              <form action={actionUnsubscribe} className="space-y-4">
                <ErrorNote message={error} />
                <input type="hidden" name="t" value={one(params, "t")} />
                <p>Stop the signup reminder emails for your temporary Card?</p>
                <button type="submit" className={limeButton}>Stop reminders</button>
              </form>
            )}
          </Panel>
        </div>
      </ResultShell>
    );
  }

  const account = await currentMarketingAccount();

  // Signed in on the marketing pages: the person's own temporary Card.
  if (account?.card && step !== "return" && step !== "return-code") {
    const card = account.card;
    const link = await cardLinkFor(card.name);
    const live = account.stage === "temporary" && card.status === "live";
    const ideas = await cardIdeas(card, settings.influencerIntakeEnabled, { kind: "card", id: card.id, cached: card.ideasReport });
    return (
      <ResultShell>
        <ResultHeading title="Your Influrios Card" pill={live ? "Live" : "Offline"} />
        <div className="mt-8 flex flex-col items-center justify-center gap-8 md:flex-row md:items-start">
          <div className="w-full max-w-[300px] shrink-0">
            <TemporaryCard card={card} shortHost={shortHost} compact />
          </div>
          <Panel>
            {step === "saved" ? (
              <p className="rounded-xl bg-emerald-100 px-3 py-2 text-sm font-semibold text-emerald-800">Your Card is saved and live.</p>
            ) : null}
            <h2 className="font-display text-3xl font-bold">{live ? "Your Card is live" : "Your Card is offline"}</h2>
            <ErrorNote message={error} />
            {live ? (
              <p className="text-[#3B3660]">
                Share <a href={link} className="font-semibold text-[#6D28D9] underline">{link.replace(/^https:\/\//, "")}</a> or the QR code.
                It stays live for {daysLeft(account.endsAt, new Date())} more days.
              </p>
            ) : (
              <p className="text-[#3B3660]">Finish signup to bring back the same Card, link and QR code.</p>
            )}
            <form action={actionFinishSignup}>
              <button type="submit" className={limeButton}>Finish signup</button>
            </form>
            <div className="flex items-center justify-between text-sm">
              <Link href={`/card-preview?name=${card.name}`} className="font-semibold text-[#6D28D9] underline">Maybe later</Link>
              <form action={actionSignOut}>
                <button type="submit" className="text-[#5B5675] underline">Sign out of this page</button>
              </form>
            </div>
          </Panel>
        </div>
        <PhotoIdeas
          heading={POSSIBLE_COLLABORATIONS_TITLE}
          line={POSSIBLE_COLLABORATIONS_LINE}
          ideas={ideas}
          refineHref={ideas[0]?.href ?? ""}
        />
      </ResultShell>
    );
  }

  if (step === "return" || step === "return-code") {
    const email = step === "return-code" ? await returnEmail() : "";
    return (
      <ResultShell>
        <div className="flex flex-col items-center gap-8">
          <ResultHeading title="Open your saved Card" />
          <Panel>
            <ErrorNote message={error} />
            {step === "return-code" && email ? (
              <form action={actionReturnSignIn} className="space-y-4">
                <p className="text-[#3B3660]">If {email} has a saved Card, we sent it a 6-digit code.</p>
                {field("Code", <input name="code" inputMode="numeric" autoComplete="one-time-code" required className={lightInput} />, undefined, "light")}
                <button type="submit" className={limeButton}>Open my Card</button>
                <Link href={`${landing.path}?step=return`} className="block text-center text-sm text-[#5B5675] underline">Use another email</Link>
              </form>
            ) : (
              <form action={actionSendReturnCode} className="space-y-4">
                <input name="email" type="email" autoComplete="email" required placeholder="Email address" aria-label="Email address" className={lightInput} />
                <button type="submit" className={limeButton}>Email me a code</button>
              </form>
            )}
          </Panel>
        </div>
      </ResultShell>
    );
  }

  const draftId = one(params, "d");
  const draft = draftId ? await getGuestDraft(draftId, await guestKeyHash()) : null;

  if (draft) {
    const preview = {
      name: await allocateCardName(draft.handle).catch(() => draft.handle.toLowerCase()),
      displayName: draft.displayName,
      platform: draft.platform,
      handle: draft.handle,
      avatarUrl: draft.avatarUrl,
      specialty: draft.specialty,
      locationCity: draft.locationCity,
      locationCountry: draft.locationCountry,
      followers: draft.followers,
    };
    const ideas = await cardIdeas(preview, settings.influencerIntakeEnabled, { kind: "draft", id: draft.id, cached: draft.ideasReport });
    return (
      <ResultShell>
        <ResultHeading title="Your Influrios Card" pill="Private preview" />
        <div className="mt-8 flex flex-col items-center justify-center gap-8 md:flex-row md:items-start">
          <div className="w-full max-w-[300px] shrink-0">
            <TemporaryCard card={preview} shortHost={shortHost} qrSrc={`/api/marketing-qr?d=${encodeURIComponent(draft.id)}`} compact />
            <p className="mt-3 text-center text-sm text-white/75">Your link and QR code go live when you save your Card.</p>
          </div>
          <Panel>
            <h2 className="font-display text-3xl font-bold">Save your card</h2>
            <ErrorNote message={error} />
            {one(params, "member") ? (
              <div className="rounded-xl border border-[#C9C2DA] bg-white p-4 text-sm">
                This email already has an Influrios account. <Link href="/login" className="font-semibold text-[#6D28D9] underline">Sign in</Link> to edit your Card there.
              </div>
            ) : step === "code" ? (
              <form action={actionSaveCard} className="space-y-4">
                <input type="hidden" name="draftId" value={draft.id} />
                <p className="text-[#3B3660]">We sent a 6-digit code to your email.</p>
                <input name="code" inputMode="numeric" autoComplete="one-time-code" required placeholder="6-digit code" aria-label="Verification code" className={lightInput} />
                <button type="submit" className={limeButton}>Verify email</button>
                <Link href={`${landing.path}?d=${draft.id}`} className="block text-center text-sm text-[#5B5675] underline">Send a new code</Link>
              </form>
            ) : (
              <form action={actionSendSaveCode} className="space-y-4">
                <input type="hidden" name="draftId" value={draft.id} />
                <input name="email" type="email" autoComplete="email" required placeholder="Email address" aria-label="Email address" className={lightInput} />
                <button type="submit" className={limeButton}>Email me a verification code</button>
                <SaveDetails days={settings.temporaryDays} template={wording["marketing.temporaryAccount"]} />
              </form>
            )}
            <Link href={landing.path} className="block text-center text-sm text-[#5B5675] underline">Start again</Link>
          </Panel>
        </div>
        <PhotoIdeas
          heading={POSSIBLE_COLLABORATIONS_TITLE}
          line={POSSIBLE_COLLABORATIONS_LINE}
          ideas={ideas}
          refineHref={ideas[0]?.href ?? ""}
        />
      </ResultShell>
    );
  }

  // The intro comes first; its button (?step=form), a form error or prefilled values open the form.
  if (showIntro(params, ["member"])) return <Intro landing={landing} params={params} shortHost={shortHost} />;

  const ideasOn = settings.influencerIntakeEnabled;
  const content = landing.content;
  const examples = await landingExamples(content);
  const slides = content.slides;
  return (
    <div className="text-white" style={{ background: PLUM }}>
      <SliderGroup count={slides.length} intervalSeconds={content.intervalSeconds} className="relative overflow-hidden">
        {/* Board 01: photo behind a plum diagonal. The photo's own left edge is cut on the diagonal. */}
        <div className="pointer-events-none absolute inset-y-0 left-[26%] hidden aspect-[750/770] h-full lg:block">
          <SlideImages
            slides={slides}
            className="absolute inset-0"
            imgClassName="object-[center_20%]"
            imgStyle={{ clipPath: "polygon(46% 0, 100% 0, 100% 100%, 16% 100%)" }}
          />
          <div className="absolute inset-y-0 right-0 w-2/5" style={{ background: `linear-gradient(90deg, transparent, ${PLUM})` }} />
        </div>
        <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[30%] bg-[radial-gradient(60%_50%_at_60%_40%,#5B21B6_0%,transparent_70%)] opacity-70 lg:block" aria-hidden />
        <div className="relative mx-auto grid max-w-[90rem] items-center gap-10 px-4 pb-14 pt-10 sm:px-8 lg:min-h-[44rem] lg:grid-cols-[minmax(0,30rem)_1fr_19rem] lg:pb-16">
          <div className="space-y-5">
            <Link href={introHref(landing.path, params)} className="inline-flex items-center gap-1.5 font-semibold text-white/90 underline-offset-4 hover:underline">
              <span aria-hidden>←</span> Back
            </Link>
            <h1 className="font-display text-5xl font-extrabold leading-[0.95] tracking-tight sm:text-7xl">
              {content.headline}
              {content.headlineAccent ? <span className="block text-[#D7F53A]">{content.headlineAccent}</span> : null}
            </h1>
            <p className="text-2xl text-white/90">{content.subheading}</p>
            <CardEntryForm landing={landing} params={params} error={error} ctaLabel={content.ctaLabel} />
          </div>
          <div className="relative -mx-4 h-80 overflow-hidden sm:-mx-8 lg:hidden">
            <SlideImages slides={slides} className="absolute inset-0" imgClassName="object-[75%_20%]" />
            <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, ${PLUM} 0%, transparent 30%, transparent 75%, ${PLUM} 100%)` }} />
          </div>
          <div className="hidden items-end justify-center self-stretch pb-2 lg:flex">
            <SliderControls labels={slides.map((slide) => slide.alt)} />
          </div>
          <figure className="mx-auto w-full max-w-[19rem]">
            <SlideSwitch
              items={EXAMPLE_CARDS.map((card) => (
                <div key={card.name} className="rotate-[4deg] drop-shadow-[0_25px_45px_rgba(91,33,182,0.55)]">
                  <TemporaryCard card={card} shortHost={shortHost} qrSrc="/marketing/example-qr.svg" compact />
                </div>
              ))}
            />
            <SliderControls labels={slides.map((slide) => slide.alt)} className="mt-4 justify-center lg:hidden" />
          </figure>
        </div>
      </SliderGroup>
      {examples.length ? (
        <section className="border-t border-white/10 bg-[#1A0830]">
          <div className="mx-auto flex max-w-[90rem] flex-col gap-5 px-4 py-8 sm:px-8">
            <h2 className="font-display text-3xl font-bold">{content.examplesTitle}</h2>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {examples.map((idea) => {
                const inner = (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={idea.image} alt="" className="h-20 w-24 shrink-0 rounded-xl object-cover" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-bold leading-tight">{idea.title}</span>
                      <span className="block text-sm text-white/70">{idea.line}</span>
                    </span>
                    {ideasOn ? <span aria-hidden className="pr-2 text-2xl text-white/80">›</span> : null}
                  </>
                );
                const box = "flex items-center gap-4 rounded-2xl border border-[#8B5CF6]/50 bg-white/[0.04] p-2.5";
                return ideasOn ? (
                  <Link key={idea.key} href={`/collab-ideas?specialty=${encodeURIComponent(idea.specialty)}`} className={`${box} transition hover:bg-white/10`}>{inner}</Link>
                ) : (
                  <div key={idea.key} className={box}>{inner}</div>
                );
              })}
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

const INDIGO = "#2B1C9B";

/** Strip icons from the approved design: preview, save by email, publish. */
const STRIP_ICONS = [
  <svg key="eye" width="48" height="48" viewBox="0 0 48 48" fill="none" stroke={INDIGO} strokeWidth="3.2" aria-hidden>
    <path d="M3 24s8-13 21-13 21 13 21 13-8 13-21 13S3 24 3 24z" />
    <circle cx="24" cy="24" r="6.5" />
  </svg>,
  <svg key="mail" width="48" height="48" viewBox="0 0 48 48" fill="none" stroke={INDIGO} strokeWidth="3.2" strokeLinejoin="round" aria-hidden>
    <rect x="5" y="10" width="38" height="28" rx="4" />
    <path d="M6 13l18 14 18-14" />
  </svg>,
  <svg key="rocket" width="48" height="48" viewBox="0 0 48 48" fill="none" stroke={INDIGO} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
    <path d="M28 8c6-3 12-3 12-3s0 6-3 12L26 28l-6-6z" />
    <path d="M20 22l-7 1-5 5 8 2M26 28l-1 7-5 5-2-8" />
    <circle cx="31" cy="17" r="3" />
    <path d="M13 35l-5 5M17 38l-3 3M10 31l-3 3" />
  </svg>,
];

/** The hand-drawn arrow from the "Example card" note to the card. */
function NoteArrow() {
  return (
    <svg width="72" height="48" viewBox="0 0 72 48" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
      <path d="M66 4C62 26 40 38 8 40" />
      <path d="M18 31L7 40l12 6" />
    </svg>
  );
}

/**
 * The intro before the form (approved design 2026-12-13): an indigo hero with the example Cards (a woman and a
 * man, changing on their own), then the Preview / Save by email / Publish strip.
 */
async function Intro({ params, shortHost, landing }: { landing: LandingView; params: Params; shortHost: string }) {
  const content = landing.content;
  const intro = content.intro;
  const cards = intro.examples.map((example, index) => {
    const handle = (example.subtitle || example.title).replace(/^@/, "").toLowerCase().replace(/[^a-z0-9._]/g, "") || `example${index + 1}`;
    return {
      name: handle.replace(/[._]/g, ""),
      displayName: example.title,
      platform: "INSTAGRAM",
      handle,
      avatarUrl: example.image,
      specialty: example.tags[0] ?? "",
      locationCity: example.tags[1] ?? "",
      locationCountry: "",
    };
  });
  return (
    <div className="bg-white text-[#14104A]">
      <SliderGroup
        count={cards.length}
        intervalSeconds={content.intervalSeconds}
        className="relative overflow-hidden text-white"
        style={{ background: "radial-gradient(60% 70% at 72% 40%, #4C2BD9 0%, transparent 65%), radial-gradient(50% 60% at 10% 90%, #3A1C9E 0%, transparent 60%), linear-gradient(135deg, #160A4A 0%, #22107A 55%, #1A0B5E 100%)" }}
      >
        <div className="relative mx-auto grid max-w-[90rem] items-center gap-10 px-4 py-12 sm:px-8 lg:min-h-[40rem] lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:py-14">
          <div className="space-y-6">
            <h1 className="font-display text-6xl font-extrabold leading-[0.98] tracking-tight sm:text-7xl xl:text-[5.5rem]">
              {intro.headline}
              {intro.headlineAccent ? <span className="block">{intro.headlineAccent}</span> : null}
            </h1>
            <p className="max-w-2xl text-xl leading-snug text-white/90 sm:text-[1.75rem] sm:leading-snug">{intro.subheading}</p>
            <div className="flex flex-wrap items-center gap-x-8 gap-y-4 pt-2">
              <Link href={introFormHref(landing.path, params)} className="inline-flex items-center rounded-full bg-[#8DF0B6] px-10 py-4 text-xl font-bold text-[#14104A] shadow-lg shadow-black/25 transition hover:bg-[#A6F5C7]">
                {intro.ctaLabel}
              </Link>
              {intro.secondaryLabel ? (
                <Link href={`${landing.path}?step=return`} className="text-lg font-semibold text-white underline decoration-2 underline-offset-[6px]">
                  {intro.secondaryLabel}
                </Link>
              ) : null}
            </div>
          </div>
          <figure className="relative mx-auto w-full max-w-[19rem] lg:mr-[30%]">
            <SlideSwitch
              items={cards.map((card) => (
                <div key={card.name} className="drop-shadow-[0_25px_45px_rgba(76,43,217,0.6)]">
                  <TemporaryCard card={card} shortHost={shortHost} qrSrc="/marketing/example-qr.svg" compact />
                </div>
              ))}
            />
            {intro.exampleLabel ? (
              <figcaption className="mt-4 text-center text-lg text-white/90 lg:absolute lg:left-full lg:top-1/3 lg:ml-6 lg:mt-0 lg:w-40 lg:text-left xl:text-xl">
                {intro.exampleLabel}
                <span className="mt-1 hidden text-white/90 lg:block">
                  <NoteArrow />
                </span>
              </figcaption>
            ) : null}
            <SliderControls labels={cards.map((card) => card.displayName)} className="mt-4 justify-center" />
          </figure>
        </div>
      </SliderGroup>
      {intro.steps.length ? (
        <section className="bg-[#ECE8FB]" aria-label="How it works">
          <ol className={`mx-auto grid max-w-[90rem] gap-6 px-4 py-8 sm:px-8 md:gap-0 ${intro.steps.length === 4 ? "md:grid-cols-4" : intro.steps.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"}`}>
            {intro.steps.map((step, index) => (
              <li key={index} className={`flex items-center justify-center gap-5 ${index ? "md:border-l md:border-[#C9C0EE]" : ""}`}>
                <span className="shrink-0">{STRIP_ICONS[index % STRIP_ICONS.length]}</span>
                <span>
                  <span className="block font-display text-2xl font-bold sm:text-3xl" style={{ color: "#14104A" }}>
                    {step.title}
                  </span>
                  {step.line ? <span className="block text-lg text-[#3B3670]">{step.line}</span> : null}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {intro.footnote ? <p className="mx-auto max-w-[90rem] px-4 py-6 text-center text-lg text-[#14104A] sm:px-8 sm:text-2xl">{intro.footnote}</p> : null}
    </div>
  );
}

/** Example Cards beside the form: one woman, one man, changing with the hero photos. */
const EXAMPLE_CARDS = [
  {
    name: "amaracole",
    displayName: "Amara Cole",
    platform: "INSTAGRAM",
    handle: "amaracole",
    avatarUrl: "/marketing/example-portrait.jpg",
    specialty: "beauty",
    locationCity: "Houston",
    locationCountry: "United States",
  },
  {
    name: "marcusreed",
    displayName: "Marcus Reed",
    platform: "YOUTUBE",
    handle: "marcusreed",
    avatarUrl: "/marketing/example-portrait-male.jpg",
    specialty: "fitness",
    locationCity: "Atlanta",
    locationCountry: "United States",
  },
];

/** The example strip: the admin's own examples, otherwise four made from the demo accounts. */
async function landingExamples(content: LandingContent) {
  if (content.examples.length) {
    return content.examples.slice(0, 4).map((example, index) => ({
      key: `admin-${index}`,
      title: example.title,
      line: example.line,
      image: example.image || "/demo/categories/cat-lifestyle.jpg",
      specialty: "",
    }));
  }
  return demoExamples(await activeDemoProfiles().catch(() => []), 4);
}

/**
 * The page's sign-up form and its "open a saved one" link. Used by this page's form step and by the sign-up
 * form section of landing pages made in Marketing > Landing pages.
 */
export async function CardEntryForm({ landing, params, error, ctaLabel }: { landing: LandingView; params: Params; error: string; ctaLabel: string }) {
  const [settings, countryOptions] = await Promise.all([getIntakeSettings(), liveCountryOptions()]);
  const { marketingSocialNetworks } = await import("@/lib/social-connect");
  const networks = settings.socialConnectEnabled ? await marketingSocialNetworks().catch(() => []) : [];
  const showLocation = Boolean(startValue(params, landing, "city") || startValue(params, landing, "country"));
  const specialtyCatalog = await getSpecialtyCatalog();
  return (
    <>
      <ErrorNote message={error} />
      <form action={actionBuildCard} className="space-y-4">
        {["utm_source", "utm_campaign", "utm_medium"].map((key) => (
          <input key={key} type="hidden" name={key} value={one(params, key)} />
        ))}
        {field("Display name", <input name="displayName" placeholder="Amara Cole" className={darkInput} />)}
        <div className="grid gap-4 sm:grid-cols-2">
          {field(
            "Social platform",
            <select
              name="platform"
              className={`${darkInput} [&>option]:text-[#1B1464]`}
              defaultValue={PLATFORMS.some(([value]) => value === startValue(params, landing, "platform")) ? startValue(params, landing, "platform") : "INSTAGRAM"}
            >
              {PLATFORMS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>,
          )}
          {field("Social handle", <input name="handle" required placeholder="@yourname" defaultValue={one(params, "handle")} className={darkInput} />)}
        </div>
        {field(
          "Area of specialty",
          <select
            name="specialty"
            required
            className={`${darkInput} [&>option]:text-[#1B1464]`}
            defaultValue={specialtyCatalog.some((row) => row.slug === startValue(params, landing, "specialty")) ? startValue(params, landing, "specialty") : ""}
          >
            <option value="" disabled>Choose your specialty</option>
            {specialtyCatalog.map((row) => (
              <option key={row.slug} value={row.slug}>{row.name}</option>
            ))}
          </select>,
          "We use it to show collaborations that fit what you do.",
        )}
        <details className="group rounded-xl border border-white/15 px-4 py-2" open={showLocation}>
          <summary className="cursor-pointer list-none text-sm font-semibold text-white/80 marker:hidden">
            <span className="group-open:hidden">+ Add location</span>
            <span className="hidden group-open:inline">Location (optional)</span>
          </summary>
          <div className="mt-3 grid gap-3 pb-2 sm:grid-cols-2">
            {field("City", <input name="city" placeholder="Optional" defaultValue={startValue(params, landing, "city")} className={darkInput} />)}
            <label className="block text-base font-semibold text-white">
              Country
              <div className="mt-1.5 [&_input]:rounded-xl [&_input]:py-3 [&_select]:rounded-xl [&_select]:py-3">
                <CountrySelect name="country" placeholder="Optional" options={countryOptions} defaultValue={resolveCountry(startValue(params, landing, "country"))?.name ?? ""} />
              </div>
            </label>
          </div>
        </details>
        <button type="submit" className={`${limeButton} py-4 text-xl`}>{ctaLabel}</button>
        {networks.length ? (
          <div className="space-y-2">
            <p className="text-center text-sm text-white/70">or choose your specialty and connect your account</p>
            <div className="flex flex-wrap gap-2">
              {networks.map((network) => (
                <button
                  key={network.code}
                  type="submit"
                  formAction={actionConnectSocial.bind(null, network.code)}
                  formNoValidate
                  className="flex-1 rounded-xl border-2 border-white/40 px-4 py-2.5 text-sm font-semibold text-white transition hover:border-[#D7F53A] hover:text-[#D7F53A]"
                >
                  Connect {network.name}
                </button>
              ))}
            </div>
            <p className="text-xs text-white/60">We read only your public handle and follower count. We never post or keep access to your account.</p>
          </div>
        ) : null}
      </form>
      <p className="text-sm text-white/70">
        Saved a Card before? <Link href={`${landing.path}?step=return`} className="font-semibold text-[#D7F53A] underline">Open it</Link>
      </p>
    </>
  );
}
