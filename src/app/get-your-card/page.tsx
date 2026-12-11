import Link from "next/link";
import { notFound } from "next/navigation";
import { TemporaryCard } from "@/components/marketing/temporary-card";
import { CountrySelect } from "@/components/country-select";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { currentMarketingAccount, guestKeyHash, returnEmail } from "@/lib/marketing/request";
import { cardLinkFor, getGuestDraft } from "@/lib/marketing/store";
import { daysLeft } from "@/lib/marketing/lifecycle";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";
import { resolveCountry } from "@/lib/countries";
import {
  actionBuildCard,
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

function field(label: string, input: React.ReactNode, hint?: string) {
  return (
    <label className="block text-sm font-semibold text-indigo">
      {label}
      {input}
      {hint ? <span className="mt-1 block text-xs font-normal text-muted">{hint}</span> : null}
    </label>
  );
}

const inputClass = "mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm font-normal text-indigo";

function ErrorNote({ message }: { message: string }) {
  if (!message) return null;
  return <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{message}</p>;
}

function Shell({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <section className="mx-auto grid max-w-[90rem] items-start gap-10 px-4 py-14 sm:px-6 lg:grid-cols-2">
      <div>{left}</div>
      <div className="lg:sticky lg:top-24">{right}</div>
    </section>
  );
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
      <section className="mx-auto max-w-xl px-4 py-16 sm:px-6">
        <h1 className="font-display text-3xl font-bold text-indigo">Signup reminders</h1>
        {step === "unsubscribed" ? (
          <p className="mt-4 text-muted">Done. You will not get signup reminders. Notices about your Card going offline still arrive.</p>
        ) : (
          <form action={actionUnsubscribe} className="mt-6 space-y-3">
            <ErrorNote message={error} />
            <input type="hidden" name="t" value={one(params, "t")} />
            <p className="text-muted">Stop the signup reminder emails for your temporary Card?</p>
            <button type="submit" className="btn-primary">Stop reminders</button>
          </form>
        )}
      </section>
    );
  }

  const account = await currentMarketingAccount();

  // Signed in on the marketing pages: the person's own temporary Card.
  if (account?.card && step !== "return" && step !== "return-code") {
    const card = account.card;
    const link = await cardLinkFor(card.name);
    const live = account.stage === "temporary" && card.status === "live";
    return (
      <Shell
        left={
          <div className="space-y-5">
            {step === "saved" ? (
              <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">Your Card is saved and live.</p>
            ) : null}
            <p className="text-sm font-semibold uppercase tracking-wider text-violet">Your Influrios Card</p>
            <h1 className="font-display text-4xl font-bold text-indigo">{live ? "Your Card is live" : "Your Card is offline"}</h1>
            <ErrorNote message={error} />
            {live ? (
              <p className="text-lg text-muted">
                Share <a href={link} className="font-semibold text-violet underline">{link.replace(/^https:\/\//, "")}</a> or the QR code.
                It stays live for {daysLeft(account.endsAt, new Date())} more days.
              </p>
            ) : (
              <p className="text-lg text-muted">Finish signup to bring back the same Card, link and QR code.</p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <form action={actionFinishSignup}>
                <button type="submit" className="btn-primary">Finish signup</button>
              </form>
              <Link href={`/card-preview?name=${card.name}`} className="btn-secondary">Maybe later</Link>
            </div>
            <form action={actionSignOut}>
              <button type="submit" className="text-sm text-muted underline">Sign out of this page</button>
            </form>
          </div>
        }
        right={<TemporaryCard card={card} shortHost={shortHost} />}
      />
    );
  }

  if (step === "return" || step === "return-code") {
    const email = step === "return-code" ? await returnEmail() : "";
    return (
      <section className="mx-auto max-w-xl px-4 py-16 sm:px-6">
        <p className="text-sm font-semibold uppercase tracking-wider text-violet">Your Influrios Card</p>
        <h1 className="mt-2 font-display text-3xl font-bold text-indigo">Open your saved Card</h1>
        <div className="mt-6 space-y-3">
          <ErrorNote message={error} />
          {step === "return-code" && email ? (
            <form action={actionReturnSignIn} className="space-y-3">
              <p className="text-muted">If {email} has a saved Card, we sent it a 6-digit code.</p>
              {field("Code", <input name="code" inputMode="numeric" autoComplete="one-time-code" required className={inputClass} />)}
              <button type="submit" className="btn-primary w-full">Open my Card</button>
              <Link href="/get-your-card?step=return" className="block text-center text-sm text-muted underline">Use another email</Link>
            </form>
          ) : (
            <form action={actionSendReturnCode} className="space-y-3">
              {field("Email", <input name="email" type="email" autoComplete="email" required className={inputClass} />)}
              <button type="submit" className="btn-primary w-full">Email me a code</button>
            </form>
          )}
        </div>
      </section>
    );
  }

  const draftId = one(params, "d");
  const draft = draftId ? await getGuestDraft(draftId, await guestKeyHash()) : null;

  if (draft) {
    const preview = {
      name: draft.handle.toLowerCase(),
      displayName: draft.displayName,
      platform: draft.platform,
      handle: draft.handle,
      avatarUrl: draft.avatarUrl,
      specialty: draft.specialty,
      locationCity: draft.locationCity,
      locationCountry: draft.locationCountry,
    };
    return (
      <Shell
        left={
          <div className="space-y-5">
            <p className="text-sm font-semibold uppercase tracking-wider text-violet">Step 2 of 2</p>
            <h1 className="font-display text-4xl font-bold text-indigo">Save your card</h1>
            <p className="text-lg text-muted">
              Add your email to save it. Your Card goes live with its own {shortHost} link and QR code.
            </p>
            <ErrorNote message={error} />
            {one(params, "member") ? (
              <div className="rounded-xl border border-border p-4 text-sm text-indigo">
                This email already has an Influrios account. <Link href="/login" className="font-semibold text-violet underline">Sign in</Link> to edit your Card there.
              </div>
            ) : step === "code" ? (
              <form action={actionSaveCard} className="space-y-3">
                <input type="hidden" name="draftId" value={draft.id} />
                <p className="text-muted">We sent a 6-digit code to your email.</p>
                {field("Code", <input name="code" inputMode="numeric" autoComplete="one-time-code" required className={inputClass} />)}
                <button type="submit" className="btn-primary w-full">Save my Card</button>
                <Link href={`/get-your-card?d=${draft.id}`} className="block text-center text-sm text-muted underline">Send a new code</Link>
              </form>
            ) : (
              <form action={actionSendSaveCode} className="space-y-3">
                <input type="hidden" name="draftId" value={draft.id} />
                {field("Email", <input name="email" type="email" autoComplete="email" required className={inputClass} />)}
                <button type="submit" className="btn-primary w-full">Email me a code</button>
                <p className="text-xs text-muted">
                  Free. Your Card stays live for {settings.temporaryDays} days, or for good when you finish signup.
                </p>
              </form>
            )}
            <Link href="/get-your-card" className="text-sm text-muted underline">Start again</Link>
          </div>
        }
        right={<TemporaryCard card={preview} shortHost={shortHost} preview />}
      />
    );
  }

  return (
    <Shell
      left={
        <div className="space-y-5">
          <p className="text-sm font-semibold uppercase tracking-wider text-violet">Free Influencer Card</p>
          <h1 className="font-display text-4xl font-bold text-indigo sm:text-5xl">
            Get your Influrios Card <span className="brand-gradient-text">in a minute.</span>
          </h1>
          <p className="text-lg text-muted">
            One link for your socials and specialty, with a QR code brands can scan. Start with your handle.
          </p>
          <ErrorNote message={error} />
          <form action={actionBuildCard} className="space-y-3 rounded-2xl border border-border bg-white p-5 shadow-sm">
            {["utm_source", "utm_campaign", "utm_medium"].map((key) => (
              <input key={key} type="hidden" name={key} value={one(params, key)} />
            ))}
            <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
              {field(
                "Platform",
                <select name="platform" className={inputClass} defaultValue={PLATFORMS.some(([value]) => value === one(params, "platform")) ? one(params, "platform") : "INSTAGRAM"}>
                  {PLATFORMS.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>,
              )}
              {field("Your handle", <input name="handle" required placeholder="@yourname" defaultValue={one(params, "handle")} className={inputClass} />)}
            </div>
            {field("Name on your Card", <input name="displayName" placeholder="Optional" className={inputClass} />)}
            {field(
              "Specialty",
              <select name="specialty" className={inputClass} defaultValue={SPECIALTY_TAXONOMY.some((row) => row.slug === one(params, "specialty")) ? one(params, "specialty") : ""}>
                <option value="">Choose one</option>
                {SPECIALTY_TAXONOMY.map((row) => (
                  <option key={row.slug} value={row.slug}>{row.name}</option>
                ))}
              </select>,
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {field("City", <input name="city" placeholder="Optional" defaultValue={one(params, "city")} className={inputClass} />)}
              {field("Country", <CountrySelect name="country" placeholder="Optional" defaultValue={resolveCountry(one(params, "country"))?.name ?? ""} />)}
            </div>
            <button type="submit" className="btn-primary w-full">Create my Card</button>
          </form>
          <p className="text-sm text-muted">
            Saved a Card before? <Link href="/get-your-card?step=return" className="font-semibold text-violet underline">Open it</Link>
          </p>
        </div>
      }
      right={
        <TemporaryCard
          card={{
            name: "yourname",
            displayName: "Your Name",
            platform: "INSTAGRAM",
            handle: "yourname",
            avatarUrl: "",
            specialty: "lifestyle",
            locationCity: "",
            locationCountry: "",
          }}
          shortHost={shortHost}
          preview
        />
      }
    />
  );
}
