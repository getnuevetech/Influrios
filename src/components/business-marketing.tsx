import Image from "next/image";
import Link from "next/link";
import { BusinessSignupForm } from "@/components/business-signup-form";
import {
  IconArrowRight,
  IconBuilding,
  IconCheck,
  IconGlobe,
  IconHandshake,
  IconIntelligence,
  IconMegaphone,
  IconSearch,
  IconShieldPay,
  IconUsers,
  SocialIcon,
} from "@/components/icons";
import type { BusinessLandingConfig } from "@/lib/landing-pages";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";

/** Pricing buttons always enter business registration, even if a stored CMS href still points at /register. */
const CAPABILITY_ICONS = [IconSearch, IconIntelligence, IconMegaphone, IconHandshake, IconShieldPay, IconBuilding, IconUsers, IconGlobe];

export function businessPlanHref(href: string, code: string) {
  const plan = code.trim().toUpperCase();
  if (!href || href.startsWith("/register") || href.startsWith("/login")) {
    return `/business?plan=${encodeURIComponent(plan)}#create-profile`;
  }
  return href;
}

type RecommendedInfluencer = {
  slug: string;
  displayName: string;
  title: string;
  image: string;
  place: string;
  specialty: string;
  followers: string;
  engagement: string;
  platforms: string[];
};

/** Public For Businesses marketing + signup surface (approved design, CMS-backed). */
export function BusinessMarketingPage({
  landing,
  recommended,
  error,
  legalTitles,
  sampleProfiles = false,
  plan,
  countryOptions,
}: {
  landing: BusinessLandingConfig;
  recommended: RecommendedInfluencer[];
  error?: string;
  sampleProfiles?: boolean;
  plan?: string;
  /** Live countries only: an account can be created only in a country Influrios is open in. */
  countryOptions?: { code: string; name: string }[];
  legalTitles?: {
    terms?: string | null;
    electronicConsent?: string | null;
    businessTerms?: string | null;
    privacy?: string | null;
  };
}) {
  const hero = landing.hero;
  const tagSlug = (name: string) =>
    SPECIALTY_TAXONOMY.find((item) => item.name === name)?.slug ??
    name.toLowerCase().replace(/\s+&\s+/g, "-").replace(/\s+/g, "-");

  return (
    <div className="bg-[#F7FAFF]">
      <section className="relative overflow-hidden border-b border-[#E4EBFF] bg-gradient-to-br from-[#F4F0FF] via-white to-[#E8F4FF]">
        <div className="mx-auto grid max-w-[90rem] items-center gap-8 px-4 py-12 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:px-10 lg:py-16">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-violet">{hero.eyebrow}</p>
            <h1 className="mt-3 max-w-3xl font-display text-4xl font-bold text-indigo sm:text-5xl">
              {hero.title}{" "}
              <span className="bg-gradient-to-r from-[#633CFF] to-[#E91E8C] bg-clip-text text-transparent">
                {hero.titleHighlight}
              </span>
            </h1>
            <p className="mt-4 max-w-2xl text-sm text-muted sm:text-base">{hero.subtitle}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href={hero.primaryCta.href} className="btn-primary">
                {hero.primaryCta.label} <IconArrowRight size={14} />
              </Link>
              <Link href={hero.secondaryCta.href} className="btn-secondary">
                {hero.secondaryCta.label}
              </Link>
            </div>
            <form
              action="/discover"
              className="mt-8 flex max-w-3xl items-center gap-2 rounded-full bg-white p-1.5 shadow-lg ring-1 ring-[#E4E9F5]"
            >
              <span className="pl-3 text-muted">
                <IconSearch size={16} />
              </span>
              <input
                name="q"
                placeholder={hero.searchPlaceholder}
                className="min-w-0 flex-1 border-0 bg-transparent py-2.5 text-sm outline-none" aria-label="Search"
              />
              <button type="submit" className="btn-primary shrink-0 !px-5 !py-2.5 text-sm">
                Search
              </button>
            </form>
            <div className="mt-4 flex flex-wrap gap-2">
              {hero.tags.map((name) => {
                const slug = tagSlug(name);
                return (
                  <Link
                    key={name}
                    href={`/discover?specialty=${encodeURIComponent(slug)}`}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-indigo ring-1 ring-[#E4E9F5]"
                  >
                    {name}
                  </Link>
                );
              })}
              <Link
                href="/categories"
                className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-violet ring-1 ring-[#E4E9F5]"
              >
                + More
              </Link>
            </div>
          </div>

          <div className="relative mx-auto hidden h-[380px] w-full max-w-md lg:block">
            {hero.images.map((src, index) => (
              <div
                key={src}
                className={`absolute overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#111A5A] to-[#633CFF] shadow-2xl ring-4 ring-white ${
                  index === 0
                    ? "inset-y-4 right-0 w-[70%]"
                    : index === 1
                      ? "left-0 top-8 h-28 w-44"
                      : index === 2
                        ? "bottom-16 left-4 h-24 w-40"
                        : "bottom-4 right-8 h-24 w-36"
                }`}
              >
                <Image src={src} alt="" fill className="object-cover" sizes="320px" />
              </div>
            ))}
            <div className="absolute left-2 top-1/2 max-w-[170px] -translate-y-1/2 rounded-2xl bg-violet px-3 py-2 text-[11px] font-bold text-white shadow-lg">
              {hero.floatingNotes[0]}
            </div>
            <div className="absolute bottom-24 right-0 max-w-[160px] rounded-2xl bg-[#2979FF] px-3 py-2 text-[11px] font-bold text-white shadow-lg">
              {hero.floatingNotes[1]}
            </div>
            <p className="absolute -top-7 right-0 font-display text-sm font-bold text-violet">
              {hero.collageNote}
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[90rem] px-4 py-12 sm:px-6 lg:px-10">
        <h2 className="font-display text-2xl font-bold text-indigo">{landing.capabilities.title}</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {landing.capabilities.items.map((item, index) => {
            const Icon = CAPABILITY_ICONS[index % CAPABILITY_ICONS.length]!;
            return (
            <article key={item.title} className="rounded-2xl border border-[#E4E9F5] bg-white p-5 shadow-sm">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAE4FF] text-violet">
                <Icon size={18} />
              </span>
              <h3 className="mt-3 font-display text-lg font-bold text-indigo">{item.title}</h3>
              <p className="mt-1 text-sm text-muted">{item.copy}</p>
            </article>
            );
          })}
        </div>
      </section>

      <section className="border-y border-[#E4EBFF] bg-white">
        <div className="mx-auto max-w-[90rem] px-4 py-12 sm:px-6 lg:px-10">
          <div className="mb-6 flex items-end justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold text-indigo">{landing.recommended.title}</h2>
              <p className="mt-1 text-sm text-muted">
                {sampleProfiles
                  ? "Sample profiles for this layout. They are not available partners and cannot be hired from here."
                  : landing.recommended.subtitle}
              </p>
            </div>
            <Link href={landing.recommended.ctaHref} className="text-sm font-bold text-violet hover:underline">
              {landing.recommended.ctaLabel} →
            </Link>
          </div>
          {recommended.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-[#E4E9F5] bg-white px-4 py-6 text-sm text-muted">
              Published profiles appear here.
            </p>
          ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {recommended.map((item) => {
              const stats = [
                item.followers ? `${item.followers} followers` : "",
                item.engagement ? `${item.engagement} eng.` : "",
              ].filter(Boolean);
              return (
              <article key={item.slug} className="overflow-hidden rounded-2xl border border-[#E4E9F5] bg-white shadow-sm">
                <div className="relative h-36 bg-gradient-to-br from-[#111A5A] to-[#633CFF]">
                  {item.image ? <Image src={item.image} alt="" fill className="object-cover" sizes="280px" /> : null}
                  {item.specialty ? (
                    <span className="absolute left-3 top-3 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-bold text-violet">
                      {item.specialty}
                    </span>
                  ) : null}
                </div>
                <div className="p-4">
                  <p className="font-display text-lg font-bold text-indigo">{item.displayName}</p>
                  {item.title ? <p className="text-xs text-muted">{item.title}</p> : null}
                  {item.place ? <p className="mt-1 text-[11px] text-muted">{item.place}</p> : null}
                  {item.platforms.length > 0 ? (
                    <div className="mt-2 flex items-center gap-2">
                      {item.platforms.slice(0, 4).map((platform) => (
                        <SocialIcon key={platform} platform={platform} size={14} />
                      ))}
                    </div>
                  ) : null}
                  {stats.length > 0 ? (
                    <p className="mt-2 text-xs font-semibold text-indigo">{stats.join(" · ")}</p>
                  ) : null}
                  {sampleProfiles ? (
                    <p className="mt-3 text-xs font-bold text-[#B86E00]">Sample profile</p>
                  ) : (
                    <Link href={`/creators/${item.slug}`} className="mt-3 inline-flex text-xs font-bold text-violet">
                      View profile →
                    </Link>
                  )}
                </div>
              </article>
              );
            })}
          </div>
          )}
        </div>
      </section>

      <section className="mx-auto max-w-[90rem] px-4 py-12 sm:px-6 lg:px-10">
        <h2 className="font-display text-2xl font-bold text-indigo">{landing.howItWorks.title}</h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {landing.howItWorks.steps.map((step, index) => (
            <li key={step.title} className="rounded-2xl border border-[#E4E9F5] bg-white p-5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-violet text-sm font-bold text-white">
                {index + 1}
              </span>
              <h3 className="mt-3 font-display text-lg font-bold text-indigo">{step.title}</h3>
              <p className="mt-1 text-sm text-muted">{step.copy}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y border-[#E4EBFF] bg-white">
        <div className="mx-auto grid max-w-[90rem] items-center gap-8 px-4 py-12 sm:px-6 lg:grid-cols-2 lg:px-10">
          <div>
            <h2 className="font-display text-2xl font-bold text-indigo">{landing.whyChoose.title}</h2>
            <ul className="mt-5 space-y-3">
              {landing.whyChoose.items.map((item) => (
                <li key={item} className="flex items-start gap-3 text-sm font-semibold text-indigo">
                  <span className="mt-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#EAE4FF] text-violet">
                    <IconCheck size={12} />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="relative h-72 overflow-hidden rounded-[2rem] shadow-xl">
            {landing.whyChoose.image ? (
              <Image src={landing.whyChoose.image} alt="" fill className="object-cover" sizes="520px" />
            ) : (
              <div className="grid h-full grid-cols-2 grid-rows-2 gap-1 bg-gradient-to-br from-[#633CFF] to-[#2979FF]">
                {recommended.slice(0, 4).map((item) =>
                  item.image ? (
                    <div key={item.slug} className="relative">
                      <Image src={item.image} alt="" fill className="object-cover" sizes="260px" />
                    </div>
                  ) : (
                    <div key={item.slug} />
                  ),
                )}
              </div>
            )}
            <p className="absolute bottom-4 left-4 right-4 rounded-2xl bg-white/95 px-4 py-3 font-display text-lg font-bold text-indigo shadow">
              {landing.whyChoose.photoCaption}
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[90rem] px-4 py-12 sm:px-6 lg:px-10">
        <h2 className="font-display text-2xl font-bold text-indigo">{landing.plans.title}</h2>
        <div
          className={`mt-6 grid gap-4 md:grid-cols-2 ${
            landing.plans.items.length >= 4 ? "xl:grid-cols-4" : landing.plans.items.length === 3 ? "xl:grid-cols-3" : "mx-auto max-w-4xl"
          }`}
        >
          {landing.plans.items.map((plan) => (
            <article
              key={plan.code}
              className={`rounded-2xl border p-5 shadow-sm ${
                plan.popular ? "border-violet bg-[#F7F4FF]" : "border-[#E4E9F5] bg-white"
              }`}
            >
              {plan.popular ? (
                <p className="text-[10px] font-bold uppercase tracking-wide text-violet">Most Popular</p>
              ) : null}
              <h3 className="mt-1 font-display text-xl font-bold text-indigo">{plan.name}</h3>
              <p className="mt-2 font-display text-3xl font-bold text-indigo">
                {plan.price}
                <span className="text-sm font-medium text-muted"> {plan.detail}</span>
              </p>
              <ul className="mt-4 space-y-1.5 text-sm text-muted">
                {plan.points.map((point) => (
                  <li key={point} className="flex gap-2">
                    <IconCheck size={14} className="mt-0.5 shrink-0 text-violet" />
                    {point}
                  </li>
                ))}
              </ul>
              <Link href={businessPlanHref(plan.href, plan.code)} className="btn-primary mt-5 w-full !py-2 text-center text-sm">
                {plan.ctaLabel}
              </Link>
            </article>
          ))}
        </div>
        <p className="mt-4 text-center text-sm">
          <Link href="/business/plans" className="font-semibold text-violet hover:underline">
            Compare all business plan features →
          </Link>
        </p>
      </section>

      <section id="create-profile" className="mx-auto max-w-[90rem] px-4 py-12 sm:px-6 lg:px-10">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-start">
          <BusinessSignupForm
            title={landing.signup.title}
            subtitle={landing.signup.subtitle}
            checkboxLabel={landing.signup.checkboxLabel}
            submitLabel={landing.signup.submitLabel}
            error={error}
            legalTitles={legalTitles}
            plan={plan}
            countryOptions={countryOptions}
          />

          <aside className="rounded-2xl bg-gradient-to-br from-[#633CFF] to-[#2979FF] p-6 text-white shadow-sm">
            <IconUsers size={22} />
            <h3 className="mt-3 font-display text-2xl font-bold">{landing.signup.asideTitle}</h3>
            <p className="mt-2 text-sm text-white/85">{landing.signup.asideCopy}</p>
            <Link
              href={landing.signup.asideCta.href}
              className="ink-on-light mt-5 inline-flex rounded-full bg-white px-5 py-2.5 text-sm font-bold"
            >
              {landing.signup.asideCta.label} <IconArrowRight size={14} />
            </Link>
            <div className="mt-6 flex -space-x-3">
              {recommended.slice(0, 4).map((item) => (
                <span key={item.slug} className="relative h-12 w-12 overflow-hidden rounded-full bg-gradient-to-br from-[#111A5A] to-[#633CFF] ring-2 ring-white">
                  {item.image ? <Image src={item.image} alt="" fill className="object-cover" sizes="48px" /> : null}
                </span>
              ))}
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}
