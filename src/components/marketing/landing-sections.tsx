import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { CardEntryForm } from "@/app/get-your-card/view";
import { IdeasEntryForm } from "@/app/collab-ideas/view";
import { BriefEntryForm } from "@/app/campaign-brief/view";
import { ConceptEntryForm } from "@/app/global-collab/view";
import { SlideImages, SliderControls, SliderGroup } from "@/components/marketing/hero-slider";
import { DEFAULT_CONTENT, type LandingPageKey } from "@/lib/marketing/content";
import type { LandingView } from "@/lib/marketing/landing-pages";
import { videoEmbed, visibleSections, type LandingSection, type Theme } from "@/lib/marketing/sections";

type Params = Record<string, string | string[] | undefined>;

/**
 * A landing page made in Marketing > Landing pages, drawn from its own sections in its colour theme. The
 * sign-up form is the form of the page's funnel (landing.type); everything around it belongs to the page.
 */
export function LandingSections({ sections, theme, landing, params, error }: { sections: LandingSection[]; theme: Theme; landing: LandingView; params: Params; error: string }) {
  const style = {
    "--lp-dark": theme.dark,
    "--lp-accent": theme.accent,
    "--lp-accent-ink": theme.accentInk,
    "--lp-soft": theme.soft,
    "--lp-ink": theme.ink,
  } as CSSProperties;
  const ctx: Ctx = { landing, params, error };
  return (
    <div style={style} className="text-[var(--lp-ink)]" data-landing-sections>
      {visibleSections(sections).map((section) => (
        // The builder's preview finds a section by its id to select it on click.
        <div key={section.id} data-section-id={section.id}>
          <Section section={section} ctx={ctx} />
        </div>
      ))}
    </div>
  );
}

type Ctx = { landing: LandingView; params: Params; error: string };

function Section({ section, ctx }: { section: LandingSection; ctx: Ctx }) {
  switch (section.kind) {
    case "hero":
      return <Hero section={section} ctx={ctx} />;
    case "stats":
      return <Stats section={section} />;
    case "steps":
      return <Steps section={section} />;
    case "examples":
      return <Examples section={section} />;
    case "text":
      return <TextBlock section={section} />;
    case "form":
      return <FormSection section={section} ctx={ctx} />;
    case "faq":
      return <Faq section={section} />;
    case "video":
      return <Video section={section} />;
    case "cta":
      return <Cta section={section} />;
  }
}

// ---- Shared pieces ----

const WRAP = "mx-auto w-full max-w-[90rem] px-4 sm:px-8 lg:px-16";
const ACCENT_BUTTON = "inline-flex items-center gap-2 rounded-full bg-[var(--lp-accent)] px-8 py-4 text-lg font-bold text-[var(--lp-accent-ink)] shadow-lg shadow-black/20 transition hover:brightness-105";
const DARK_BUTTON = "inline-flex items-center gap-2 rounded-full bg-[var(--lp-dark)] px-8 py-4 text-lg font-bold text-white shadow-lg shadow-black/10 transition hover:brightness-110";

/** The button's target: the page's form unless the admin gave a link. */
function hrefOf(section: Pick<LandingSection, "ctaLink">) {
  return section.ctaLink || "#form";
}

function Button({ section, tone = "accent" }: { section: Pick<LandingSection, "ctaLabel" | "ctaLink">; tone?: "accent" | "dark" }) {
  if (!section.ctaLabel) return null;
  const href = hrefOf(section);
  const className = tone === "accent" ? ACCENT_BUTTON : DARK_BUTTON;
  const label = (
    <>
      {section.ctaLabel}
      <span aria-hidden>→</span>
    </>
  );
  return href.startsWith("https://") ? (
    <a href={href} className={className} rel="noopener">
      {label}
    </a>
  ) : (
    <Link href={href} className={className}>
      {label}
    </Link>
  );
}

function Eyebrow({ text, onDark = false }: { text: string; onDark?: boolean }) {
  if (!text) return null;
  return <p className={`text-sm font-bold uppercase tracking-[0.14em] ${onDark ? "text-[var(--lp-accent)]" : "text-[var(--lp-ink)]/70"}`}>{text}</p>;
}

function Title({ section, as: Tag = "h2", onDark = false, className = "" }: { section: Pick<LandingSection, "title" | "accent">; as?: "h1" | "h2"; onDark?: boolean; className?: string }) {
  if (!section.title && !section.accent) return null;
  return (
    <Tag className={`font-display font-extrabold tracking-tight ${Tag === "h1" ? "text-5xl leading-[1.02] sm:text-6xl xl:text-7xl" : "text-3xl leading-tight sm:text-4xl"} ${className}`}>
      {section.title}
      {section.accent ? <span className={`block ${onDark ? "text-[var(--lp-accent)]" : "text-[var(--lp-ink)]/80"}`}>{section.accent}</span> : null}
    </Tag>
  );
}

function Lines({ text, className = "" }: { text: string; className?: string }) {
  if (!text) return null;
  return <p className={`whitespace-pre-line ${className}`}>{text}</p>;
}

function Img({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  if (!src) return <div className={`bg-[var(--lp-soft)] ${className}`} aria-hidden />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} loading="lazy" className={`object-cover ${className}`} />;
}

function slidesOf(section: LandingSection) {
  return section.items.filter((row) => row.image).map((row) => ({ image: row.image, alt: row.title }));
}

// ---- Hero ----

function HeroText({ section, ctx, h1Class = "" }: { section: LandingSection; ctx: Ctx; h1Class?: string }) {
  return (
    <div className="space-y-6">
      <Eyebrow text={section.eyebrow} onDark />
      <Title section={section} as="h1" onDark className={h1Class} />
      <Lines text={section.line} className="max-w-2xl text-xl leading-snug text-white/90 sm:text-2xl" />
      {section.ctaLabel || section.secondaryLabel ? (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4 pt-2">
          <Button section={section} />
          {section.secondaryLabel ? (
            <Link href={`${ctx.landing.path}?step=return`} className="text-lg font-semibold text-white underline decoration-2 underline-offset-[6px]">
              {section.secondaryLabel}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Hero({ section, ctx }: { section: LandingSection; ctx: Ctx }) {
  const slides = slidesOf(section);
  const controls = slides.length > 1 ? <SliderControls labels={slides.map((slide) => slide.alt)} className="rounded-full bg-black/35 px-3 py-1.5" /> : null;
  const group = (className: string, children: ReactNode) => (
    <SliderGroup count={Math.max(1, slides.length)} intervalSeconds={section.intervalSeconds} className={className}>
      {children}
    </SliderGroup>
  );
  switch (section.design) {
    case "full":
      return group(
        "relative overflow-hidden bg-[var(--lp-dark)] text-white",
        <>
          <SlideImages slides={slides} className="absolute inset-0" imgClassName="object-[center_25%]" />
          <div className="absolute inset-0" aria-hidden style={{ background: "linear-gradient(90deg, var(--lp-dark) 0%, color-mix(in srgb, var(--lp-dark) 70%, transparent) 45%, transparent 80%)" }} />
          <div className={`relative ${WRAP} flex min-h-[34rem] items-center py-16 lg:min-h-[40rem]`}>
            <div className="max-w-3xl">
              <HeroText section={section} ctx={ctx} />
            </div>
          </div>
          {controls ? <div className="absolute bottom-5 right-6">{controls}</div> : null}
        </>,
      );
    case "centered":
      return group(
        "relative overflow-hidden bg-[var(--lp-dark)] text-white",
        <div className={`${WRAP} py-16 text-center lg:py-20`}>
          <div className="mx-auto max-w-4xl [&_.max-w-2xl]:mx-auto [&_div.flex]:justify-center">
            <HeroText section={section} ctx={ctx} />
          </div>
          {slides.length ? (
            <div className="relative mx-auto mt-12 aspect-[16/7] w-full max-w-6xl overflow-hidden rounded-3xl shadow-2xl shadow-black/40">
              <SlideImages slides={slides} className="absolute inset-0" imgClassName="object-[center_30%]" />
              {controls ? <div className="absolute bottom-4 right-4">{controls}</div> : null}
            </div>
          ) : null}
        </div>,
      );
    case "trio":
      return (
        <section className="relative overflow-hidden bg-[var(--lp-dark)] text-white">
          <div className={`${WRAP} grid items-center gap-10 py-14 lg:min-h-[38rem] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]`}>
            <HeroText section={section} ctx={ctx} />
            <div className="grid h-80 grid-cols-3 gap-2 overflow-hidden rounded-3xl sm:h-[28rem]">
              {(slides.length ? slides : [{ image: "", alt: "" }]).slice(0, 3).map((slide, index) => (
                <Img key={`${slide.image}-${index}`} src={slide.image} alt={slide.alt} className="h-full w-full object-[center_25%]" />
              ))}
            </div>
          </div>
        </section>
      );
    case "withForm":
      return group(
        "relative overflow-hidden bg-[var(--lp-dark)] text-white",
        <>
          <SlideImages slides={slides} className="absolute inset-0 opacity-30" imgClassName="object-[center_25%]" />
          <div className="absolute inset-0 bg-gradient-to-r from-[var(--lp-dark)] via-[var(--lp-dark)]/85 to-[var(--lp-dark)]/60" aria-hidden />
          <div className={`relative ${WRAP} grid items-center gap-10 py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)] lg:py-20`}>
            <HeroText section={{ ...section, ctaLabel: "" }} ctx={ctx} />
            <div id="form" className="scroll-mt-6 space-y-5">
              <PageForm ctx={ctx} ctaLabel={section.ctaLabel} />
            </div>
          </div>
        </>,
      );
    default: {
      // "split" and "splitLeft": text on the theme colour, photos filling the other half.
      const left = section.design === "splitLeft";
      return group(
        "relative overflow-hidden bg-[var(--lp-dark)] text-white",
        <div className="grid lg:min-h-[38rem] lg:grid-cols-2">
          <div className={`relative aspect-[4/3] lg:aspect-auto ${left ? "lg:order-first" : "lg:order-last"}`}>
            <SlideImages slides={slides} className="absolute inset-0" imgClassName="object-[center_25%]" />
            {controls ? <div className="absolute bottom-4 right-4">{controls}</div> : null}
          </div>
          <div className="flex items-center px-4 py-12 sm:px-8 lg:px-16 lg:py-16">
            <HeroText section={section} ctx={ctx} />
          </div>
        </div>,
      );
    }
  }
}

// ---- Stats ----

function Stats({ section }: { section: LandingSection }) {
  if (section.design === "cards") {
    return (
      <section className="bg-[var(--lp-soft)] py-14">
        <div className={WRAP}>
          <Title section={section} className="mb-8 text-center" />
          <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(12rem, 1fr))` }}>
            {section.items.map((row, index) => (
              <div key={index} className="rounded-2xl bg-white p-6 text-center shadow-sm">
                <p className="font-display text-4xl font-extrabold text-[var(--lp-ink)]">{row.value}</p>
                <p className="mt-1 text-[var(--lp-ink)]/70">{row.line}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }
  return (
    <section className="bg-[var(--lp-dark)] py-10 text-white">
      <div className={WRAP}>
        <Title section={section} onDark className="mb-6 text-center" />
        <div className="grid gap-6 text-center" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(10rem, 1fr))` }}>
          {section.items.map((row, index) => (
            <div key={index}>
              <p className="font-display text-4xl font-extrabold text-[var(--lp-accent)] sm:text-5xl">{row.value}</p>
              <p className="mt-1 text-white/80">{row.line}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---- Steps ----

function Steps({ section }: { section: LandingSection }) {
  const head = (
    <div className="mb-10 max-w-3xl space-y-3">
      <Eyebrow text={section.eyebrow} />
      <Title section={section} />
      <Lines text={section.line} className="text-lg text-[var(--lp-ink)]/75" />
    </div>
  );
  if (section.design === "timeline") {
    return (
      <section className="bg-white py-16">
        <div className={WRAP}>
          {head}
          <ol className="relative space-y-8 border-l-2 border-[var(--lp-dark)]/15 pl-8">
            {section.items.map((row, index) => (
              <li key={index} className="relative">
                <span className="absolute -left-[2.6rem] top-0 flex h-8 w-8 items-center justify-center rounded-full bg-[var(--lp-dark)] text-sm font-bold text-white">{index + 1}</span>
                <p className="font-display text-xl font-bold">{row.title}</p>
                <Lines text={row.line} className="mt-1 text-[var(--lp-ink)]/75" />
              </li>
            ))}
          </ol>
        </div>
      </section>
    );
  }
  const numbered = section.design === "numbered";
  return (
    <section className={`${numbered ? "bg-[var(--lp-soft)]" : "bg-white"} py-16`}>
      <div className={WRAP}>
        {head}
        <ol className="grid gap-5" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(15rem, 1fr))` }}>
          {section.items.map((row, index) =>
            numbered ? (
              <li key={index} className="flex gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--lp-accent)] font-display text-xl font-extrabold text-[var(--lp-accent-ink)]">{index + 1}</span>
                <div>
                  <p className="font-display text-xl font-bold">{row.title}</p>
                  <Lines text={row.line} className="mt-1 text-[var(--lp-ink)]/75" />
                </div>
              </li>
            ) : (
              <li key={index} className="rounded-2xl bg-[var(--lp-soft)] p-6">
                <p className="text-sm font-bold text-[var(--lp-ink)]/60">Step {index + 1}</p>
                <p className="mt-1 font-display text-xl font-bold">{row.title}</p>
                <Lines text={row.line} className="mt-1 text-[var(--lp-ink)]/75" />
              </li>
            ),
          )}
        </ol>
      </div>
    </section>
  );
}

// ---- Examples ----

function Examples({ section }: { section: LandingSection }) {
  const dark = section.design === "tickets";
  const head = (
    <div className="mb-8 max-w-3xl space-y-3">
      <Eyebrow text={section.eyebrow} onDark={dark} />
      <Title section={section} onDark={dark} />
      <Lines text={section.line} className={`text-lg ${dark ? "text-white/80" : "text-[var(--lp-ink)]/75"}`} />
    </div>
  );
  if (dark) {
    return (
      <section className="bg-[var(--lp-dark)] py-16 text-white">
        <div className={WRAP}>
          {head}
          <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(17rem, 1fr))` }}>
            {section.items.map((row, index) => (
              <div key={index} className="flex items-center gap-4 rounded-2xl bg-white p-3 text-[var(--lp-ink)] shadow-lg shadow-black/20">
                {row.image ? <Img src={row.image} alt={row.title} className="h-20 w-20 shrink-0 rounded-xl object-[center_25%]" /> : null}
                <div className="min-w-0">
                  <p className="font-display text-lg font-bold leading-tight">{row.title}</p>
                  <Lines text={row.line} className="mt-1 text-sm text-[var(--lp-ink)]/70" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }
  if (section.design === "wide") {
    return (
      <section className="bg-white py-16">
        <div className={WRAP}>
          {head}
          <div className="grid gap-6 lg:grid-cols-2">
            {section.items.map((row, index) => (
              <div key={index} className={`grid overflow-hidden rounded-3xl bg-[var(--lp-soft)] ${row.image ? "sm:grid-cols-[14rem_1fr]" : ""}`}>
                {row.image ? <Img src={row.image} alt={row.title} className="h-56 w-full object-[center_25%] sm:h-full" /> : null}
                <div className="p-6">
                  <p className="font-display text-2xl font-bold">{row.title}</p>
                  <Lines text={row.line} className="mt-2 text-[var(--lp-ink)]/75" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }
  return (
    <section className="bg-[var(--lp-soft)] py-16">
      <div className={WRAP}>
        {head}
        <div className="grid gap-5" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(14rem, 1fr))` }}>
          {section.items.map((row, index) => (
            <div key={index} className="overflow-hidden rounded-2xl bg-white shadow-md shadow-black/5">
              {row.image ? <Img src={row.image} alt={row.title} className="h-60 w-full object-[center_25%]" /> : null}
              <div className="p-4">
                <p className="font-semibold">{row.title}</p>
                <Lines text={row.line} className="text-sm text-[var(--lp-ink)]/65" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---- Text and photo ----

function TextBlock({ section }: { section: LandingSection }) {
  const text = (
    <div className="space-y-5">
      <Eyebrow text={section.eyebrow} />
      <Title section={section} />
      <Lines text={section.line} className="text-lg leading-relaxed text-[var(--lp-ink)]/80" />
      <Button section={section} tone="dark" />
    </div>
  );
  if (section.design === "centered") {
    return (
      <section className="bg-white py-16">
        <div className={`${WRAP} max-w-4xl text-center [&_a]:mx-auto`}>
          {text}
          {section.image ? <Img src={section.image} alt="" className="mt-10 aspect-[16/8] w-full rounded-3xl" /> : null}
        </div>
      </section>
    );
  }
  return (
    <section className="bg-white py-16">
      <div className={`${WRAP} grid items-center gap-10 lg:grid-cols-2`}>
        <div className={section.design === "imageLeft" ? "lg:order-last" : ""}>{text}</div>
        <Img src={section.image} alt="" className="aspect-[4/3] w-full rounded-3xl object-[center_30%]" />
      </div>
    </section>
  );
}

// ---- Sign-up form ----

/** The submit label the funnel uses when the section leaves it empty. */
function defaultSubmit(type: LandingPageKey) {
  return DEFAULT_CONTENT[type].ctaLabel;
}

async function PageForm({ ctx, ctaLabel }: { ctx: Ctx; ctaLabel: string }) {
  const props = { landing: ctx.landing, params: ctx.params, error: ctx.error, ctaLabel: ctaLabel || defaultSubmit(ctx.landing.type) };
  switch (ctx.landing.type) {
    case "card":
      return <CardEntryForm {...props} />;
    case "collab":
      return <IdeasEntryForm {...props} />;
    case "brief":
      return <BriefEntryForm {...props} />;
    case "global":
      return <ConceptEntryForm {...props} />;
  }
}

function FormSection({ section, ctx }: { section: LandingSection; ctx: Ctx }) {
  const text = (
    <div className="space-y-4">
      <Eyebrow text={section.eyebrow} onDark />
      <Title section={section} onDark />
      <Lines text={section.line} className="text-lg text-white/85" />
    </div>
  );
  if (section.design === "centered") {
    return (
      <section id="form" className="scroll-mt-4 bg-[var(--lp-dark)] py-16 text-white">
        <div className={`${WRAP} max-w-2xl space-y-8`}>
          <div className="text-center">{text}</div>
          <div className="space-y-5">
            <PageForm ctx={ctx} ctaLabel={section.ctaLabel} />
          </div>
        </div>
      </section>
    );
  }
  return (
    <section id="form" className="scroll-mt-4 bg-[var(--lp-dark)] py-16 text-white">
      <div className={`${WRAP} grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]`}>
        <div className="lg:pt-6">{text}</div>
        <div className="space-y-5">
          <PageForm ctx={ctx} ctaLabel={section.ctaLabel} />
        </div>
      </div>
    </section>
  );
}

// ---- FAQ ----

function Faq({ section }: { section: LandingSection }) {
  if (section.design === "twoColumn") {
    return (
      <section className="bg-[var(--lp-soft)] py-16">
        <div className={WRAP}>
          <Title section={section} className="mb-8" />
          <dl className="grid gap-x-10 gap-y-8 md:grid-cols-2">
            {section.items.map((row, index) => (
              <div key={index}>
                <dt className="font-display text-lg font-bold">{row.title}</dt>
                <dd className="mt-2 whitespace-pre-line text-[var(--lp-ink)]/75">{row.line}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    );
  }
  return (
    <section className="bg-white py-16">
      <div className={`${WRAP} max-w-4xl`}>
        <Title section={section} className="mb-6" />
        <div className="divide-y divide-[var(--lp-ink)]/10 border-y border-[var(--lp-ink)]/10">
          {section.items.map((row, index) => (
            <details key={index} className="group py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold marker:hidden">
                {row.title}
                <span aria-hidden className="text-2xl leading-none transition group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 whitespace-pre-line text-[var(--lp-ink)]/75">{row.line}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---- Video ----

function Video({ section }: { section: LandingSection }) {
  const embed = videoEmbed(section.url);
  if (!embed) return null;
  const frame = (
    <div className="relative aspect-video w-full overflow-hidden rounded-3xl bg-black shadow-xl">
      <iframe src={embed} title={section.title || "Video"} className="absolute inset-0 h-full w-full" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" loading="lazy" />
    </div>
  );
  const text = (
    <div className="space-y-4">
      <Eyebrow text={section.eyebrow} />
      <Title section={section} />
      <Lines text={section.line} className="text-lg text-[var(--lp-ink)]/75" />
    </div>
  );
  if (section.design === "side") {
    return (
      <section className="bg-[var(--lp-soft)] py-16">
        <div className={`${WRAP} grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]`}>
          {text}
          {frame}
        </div>
      </section>
    );
  }
  return (
    <section className="bg-white py-16">
      <div className={`${WRAP} max-w-5xl space-y-8 text-center`}>
        {text}
        {frame}
      </div>
    </section>
  );
}

// ---- Call to action ----

function Cta({ section }: { section: LandingSection }) {
  if (section.design === "card") {
    return (
      <section className="bg-[var(--lp-soft)] py-16">
        <div className={WRAP}>
          <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-[var(--lp-dark)] p-10 text-white sm:flex-row sm:items-center">
            <div className="space-y-2">
              <Title section={section} onDark />
              <Lines text={section.line} className="text-lg text-white/80" />
            </div>
            <Button section={section} />
          </div>
        </div>
      </section>
    );
  }
  return (
    <section className="bg-[var(--lp-dark)] py-16 text-center text-white">
      <div className={`${WRAP} max-w-3xl space-y-5`}>
        <Title section={section} onDark />
        <Lines text={section.line} className="text-lg text-white/80" />
        <div className="pt-2">
          <Button section={section} />
        </div>
      </div>
    </section>
  );
}
