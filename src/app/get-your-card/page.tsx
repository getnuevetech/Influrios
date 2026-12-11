import Link from "next/link";
import { notFound } from "next/navigation";
import { TemporaryCard } from "@/components/marketing/temporary-card";
import { CountrySelect } from "@/components/country-select";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { currentMarketingAccount, guestKeyHash, returnEmail } from "@/lib/marketing/request";
import { allocateCardName, cardLinkFor, getGuestDraft } from "@/lib/marketing/store";
import { daysLeft } from "@/lib/marketing/lifecycle";
import { categoryImageFor, SPECIALTY_TAXONOMY, specialtyLabel } from "@/lib/seed-data";
import { resolveCountry } from "@/lib/countries";
import { possibleCollaborations, POSSIBLE_COLLABORATIONS_LINE, POSSIBLE_COLLABORATIONS_TITLE, type MarketingVisitor } from "@/lib/marketing/demo";
import { activeDemoProfiles, cardIdeasReport } from "@/lib/marketing/demo-store";
import { ideaCards, type IdeasInput } from "@/lib/marketing/ideas";
import { getLandingContent, type LandingContent } from "@/lib/marketing/content";
import { demoExamples } from "@/lib/marketing/examples";
import { SlideImages, SlideSwitch, SliderControls, SliderGroup } from "@/components/marketing/hero-slider";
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

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Get your free Influrios Card",
  description: "Create your Influencer Card in a minute: one link, a QR code and your socials in one place.",
};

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

type IdeaPhoto = { key: string; image: string; avatar?: string; title: string; pairing: string; line: string; kind: string; href: string; detail?: string };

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
      <div className="mt-6 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {ideas.map((idea) => (
          <article key={idea.key} className="relative h-72 overflow-hidden rounded-3xl border border-white/20">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={idea.image} alt="" className="absolute inset-0 h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#140726]/95 via-[#140726]/35 to-transparent" />
            <span className="absolute left-5 top-5 rounded-full bg-[#140726]/70 px-3 py-1 text-xs font-semibold backdrop-blur">{idea.kind}</span>
            <div className="absolute inset-x-0 bottom-0 space-y-3 p-5">
              <div className="min-w-0">
                <h3 className="font-display text-2xl font-bold leading-tight">{idea.title}</h3>
                <p className="mt-1 flex items-center gap-2 font-semibold text-[#D7F53A]">
                  {idea.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={idea.avatar} alt="" width={28} height={28} className="h-7 w-7 shrink-0 rounded-full ring-2 ring-white/70" />
                  ) : null}
                  <span className="min-w-0">{idea.pairing}</span>
                </p>
                <p className="text-sm text-white/80">{idea.line}</p>
                {idea.detail ? <p className="mt-2 line-clamp-2 text-sm text-white/90">{idea.detail}</p> : null}
              </div>
              {idea.href ? (
                <Link href={idea.href} className={`inline-flex rounded-xl px-4 py-2 text-sm font-bold ${LIME}`}>Explore idea</Link>
              ) : null}
            </div>
          </article>
        ))}
      </div>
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
  card: { name: string; platform: string; handle: string; specialty: string; locationCountry: string; locationCity: string },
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
    };
  });
}

function SaveDetails({ days }: { days: number }) {
  return <p className="text-center text-sm text-[#3B3660]">Your temporary account lasts {days} days.</p>;
}

export default async function GetYourCardPage({ searchParams }: { searchParams: Promise<Params> }) {
  const settings = await getIntakeSettings();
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
                <Link href="/get-your-card?step=return" className="block text-center text-sm text-[#5B5675] underline">Use another email</Link>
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
                <Link href={`/get-your-card?d=${draft.id}`} className="block text-center text-sm text-[#5B5675] underline">Send a new code</Link>
              </form>
            ) : (
              <form action={actionSendSaveCode} className="space-y-4">
                <input type="hidden" name="draftId" value={draft.id} />
                <input name="email" type="email" autoComplete="email" required placeholder="Email address" aria-label="Email address" className={lightInput} />
                <button type="submit" className={limeButton}>Email me a verification code</button>
                <SaveDetails days={settings.temporaryDays} />
              </form>
            )}
            <Link href="/get-your-card" className="block text-center text-sm text-[#5B5675] underline">Start again</Link>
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

  const ideasOn = settings.influencerIntakeEnabled;
  const { marketingSocialNetworks } = await import("@/lib/social-connect");
  const networks = settings.socialConnectEnabled ? await marketingSocialNetworks().catch(() => []) : [];
  const content = await getLandingContent("card");
  const examples = await landingExamples(content);
  const showLocation = Boolean(one(params, "city") || one(params, "country"));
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
            <h1 className="font-display text-5xl font-extrabold leading-[0.95] tracking-tight sm:text-7xl">
              {content.headline}
              {content.headlineAccent ? <span className="block text-[#D7F53A]">{content.headlineAccent}</span> : null}
            </h1>
            <p className="text-2xl text-white/90">{content.subheading}</p>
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
                    defaultValue={PLATFORMS.some(([value]) => value === one(params, "platform")) ? one(params, "platform") : "INSTAGRAM"}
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
                  defaultValue={SPECIALTY_TAXONOMY.some((row) => row.slug === one(params, "specialty")) ? one(params, "specialty") : ""}
                >
                  <option value="" disabled>Choose your specialty</option>
                  {SPECIALTY_TAXONOMY.map((row) => (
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
                  {field("City", <input name="city" placeholder="Optional" defaultValue={one(params, "city")} className={darkInput} />)}
                  <label className="block text-base font-semibold text-white">
                    Country
                    <div className="mt-1.5 [&_input]:rounded-xl [&_input]:py-3 [&_select]:rounded-xl [&_select]:py-3">
                      <CountrySelect name="country" placeholder="Optional" defaultValue={resolveCountry(one(params, "country"))?.name ?? ""} />
                    </div>
                  </label>
                </div>
              </details>
              <button type="submit" className={`${limeButton} py-4 text-xl`}>{content.ctaLabel}</button>
              {networks.length ? (
                <div className="space-y-2">
                  <p className="text-center text-sm text-white/70">or choose your specialty and connect your account</p>
                  <div className="flex flex-wrap gap-2">
                    {networks.map((network) => (
                      <button
                        key={network.code}
                        type="submit"
                        name="network"
                        value={network.code}
                        formAction={actionConnectSocial}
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
              Saved a Card before? <Link href="/get-your-card?step=return" className="font-semibold text-[#D7F53A] underline">Open it</Link>
            </p>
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
            <figcaption className="mt-5 text-center text-lg italic text-white/90">Example card</figcaption>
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
