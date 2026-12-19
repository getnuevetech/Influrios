/**
 * Sections of a landing page made in Marketing > Landing pages. Such a page is its own page: an ordered list of
 * sections (hero, stats, steps, examples, text with photo, sign-up form, FAQ, video, call to action), each drawn in
 * one of several designs, in the page's colour theme. The four built-in pages are only starting layouts
 * (sectionsFromGuide): once made, nothing links the page back to them. Stored in MarketingLandingPage.sections.
 */
import { DEFAULT_CONTENT, fillCities, normalizeContent, safeImage, type LandingContent, type LandingPageKey } from "@/lib/marketing/content";

export const SECTION_KINDS = ["hero", "stats", "steps", "examples", "text", "form", "faq", "video", "cta"] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

/** One row of a section: a hero photo, a number, a step, an example, a question. Unused fields stay empty. */
export type SectionItem = { title: string; line: string; image: string; value: string };

export type LandingSection = {
  id: string;
  kind: SectionKind;
  design: string;
  hidden: boolean;
  /** Small label above the title. */
  eyebrow: string;
  title: string;
  /** Second title line, in the theme's accent colour. */
  accent: string;
  line: string;
  /** Button label. Empty hides the button. */
  ctaLabel: string;
  /** Where the button goes: empty for the page's sign-up form, else a site path or https link. */
  ctaLink: string;
  /** Hero: the "open a saved one" link beside the button. Empty hides it. */
  secondaryLabel: string;
  image: string;
  /** Video section: a YouTube or Vimeo link. */
  url: string;
  /** Hero: seconds per photo. */
  intervalSeconds: number;
  items: SectionItem[];
};

type Design = { key: string; label: string };
type KindMeta = {
  label: string;
  /** What the section is for, shown when adding one. */
  help: string;
  designs: Design[];
  /** Fields the builder shows for this kind. */
  fields: (keyof LandingSection)[];
  /** Rows: what one row is called, which fields it has, and how many there can be. */
  items?: { label: string; fields: (keyof SectionItem)[]; max: number };
};

export const SECTION_META: Record<SectionKind, KindMeta> = {
  hero: {
    label: "Hero",
    help: "The top of the page: headline, button and a photo slider.",
    designs: [
      { key: "split", label: "Split" },
      { key: "full", label: "Full photo" },
      { key: "centered", label: "Centered" },
      { key: "trio", label: "Photo trio" },
      { key: "splitLeft", label: "Split, photo left" },
      { key: "withForm", label: "With form" },
    ],
    fields: ["eyebrow", "title", "accent", "line", "ctaLabel", "ctaLink", "secondaryLabel", "intervalSeconds"],
    items: { label: "Photo", fields: ["image", "title"], max: 8 },
  },
  stats: {
    label: "Stats band",
    help: "Two to four big numbers with a short label.",
    designs: [
      { key: "band", label: "Band" },
      { key: "cards", label: "Cards" },
    ],
    fields: ["title"],
    items: { label: "Number", fields: ["value", "line"], max: 4 },
  },
  steps: {
    label: "Steps",
    help: "How it works, step by step.",
    designs: [
      { key: "cards", label: "Cards" },
      { key: "numbered", label: "Numbered" },
      { key: "timeline", label: "Timeline" },
    ],
    fields: ["eyebrow", "title", "line"],
    items: { label: "Step", fields: ["title", "line"], max: 6 },
  },
  examples: {
    label: "Examples",
    help: "Example creators, businesses or collaborations, with photos.",
    designs: [
      { key: "photoGrid", label: "Photo grid" },
      { key: "tickets", label: "Tickets" },
      { key: "wide", label: "Wide cards" },
    ],
    fields: ["eyebrow", "title", "line"],
    items: { label: "Example", fields: ["image", "title", "line"], max: 8 },
  },
  text: {
    label: "Text and photo",
    help: "A short story or benefit with one photo.",
    designs: [
      { key: "imageRight", label: "Photo right" },
      { key: "imageLeft", label: "Photo left" },
      { key: "centered", label: "Centered" },
    ],
    fields: ["eyebrow", "title", "accent", "line", "image", "ctaLabel", "ctaLink"],
  },
  form: {
    label: "Sign-up form",
    help: "The page's form. Visitors who send it go on to its results, as on the built-in pages.",
    designs: [
      { key: "side", label: "Text beside form" },
      { key: "centered", label: "Centered" },
    ],
    fields: ["eyebrow", "title", "line", "ctaLabel"],
  },
  faq: {
    label: "FAQ",
    help: "Questions and answers.",
    designs: [
      { key: "accordion", label: "Accordion" },
      { key: "twoColumn", label: "Two columns" },
    ],
    fields: ["title"],
    items: { label: "Question", fields: ["title", "line"], max: 10 },
  },
  video: {
    label: "Video",
    help: "A YouTube or Vimeo video.",
    designs: [
      { key: "wide", label: "Wide" },
      { key: "side", label: "Text beside video" },
    ],
    fields: ["eyebrow", "title", "line", "url"],
  },
  cta: {
    label: "Call to action",
    help: "A closing line with one button.",
    designs: [
      { key: "band", label: "Band" },
      { key: "card", label: "Card" },
    ],
    fields: ["title", "accent", "line", "ctaLabel", "ctaLink"],
  },
};

export const MAX_SECTIONS = 16;

/** Colour themes: the dark band colour, its accent, a soft light background, and the ink on light backgrounds. */
export const THEMES = {
  midnight: { label: "Midnight", dark: "#0E1440", accent: "#8DF0B6", accentInk: "#0E1440", soft: "#F4FBF7", ink: "#0E1440" },
  plum: { label: "Plum", dark: "#3A0B4D", accent: "#FFC857", accentInk: "#3A0B4D", soft: "#FBF6EE", ink: "#3A0B4D" },
  teal: { label: "Teal", dark: "#062F34", accent: "#F8C146", accentInk: "#0B2E33", soft: "#FAF3E6", ink: "#0B2E33" },
  indigo: { label: "Indigo", dark: "#14104A", accent: "#D7F53A", accentInk: "#14104A", soft: "#F4F1FB", ink: "#14104A" },
  coral: { label: "Coral", dark: "#2B1A3F", accent: "#FF7A59", accentInk: "#FFFFFF", soft: "#FFF4EF", ink: "#2B1A3F" },
} as const;
export type ThemeKey = keyof typeof THEMES;
export type Theme = (typeof THEMES)[ThemeKey];

export function isThemeKey(value: unknown): value is ThemeKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(THEMES, value);
}

export function themeFor(value: unknown): Theme {
  return THEMES[isThemeKey(value) ? value : "midnight"];
}

export function isSectionKind(value: unknown): value is SectionKind {
  return typeof value === "string" && (SECTION_KINDS as readonly string[]).includes(value);
}

function clean(value: unknown, max: number) {
  return String(value ?? "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

/** A button target: a site path, an in-page anchor, or an https link. Anything else means "the page's form". */
export function safeLink(value: unknown): string {
  const text = String(value ?? "").trim().slice(0, 300);
  if (!text) return "";
  if (/^#[a-z0-9-]{1,40}$/i.test(text)) return text;
  if (text.startsWith("/") && !text.startsWith("//") && !/[\s"'<>\\]/.test(text)) return text;
  if (/^https:\/\/[^\s"'<>\\]+$/.test(text)) return text;
  return "";
}

/** The embeddable address of a YouTube or Vimeo link, or "" when it is neither. */
export function videoEmbed(url: string): string {
  const text = url.trim();
  const youtube = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/.exec(text);
  if (youtube) return `https://www.youtube-nocookie.com/embed/${youtube[1]}`;
  const vimeo = /^https:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d{4,15})/.exec(text);
  if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}`;
  return "";
}

let counter = 0;
export function newSectionId(kind: string) {
  counter = (counter + 1) % 1_000_000;
  return `${kind}-${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

function blank(kind: SectionKind): LandingSection {
  return {
    id: newSectionId(kind),
    kind,
    design: SECTION_META[kind].designs[0].key,
    hidden: false,
    eyebrow: "",
    title: "",
    accent: "",
    line: "",
    ctaLabel: "",
    ctaLink: "",
    secondaryLabel: "",
    image: "",
    url: "",
    intervalSeconds: 6,
    items: [],
  };
}

const item = (input: Partial<SectionItem>): SectionItem => ({ title: "", line: "", image: "", value: "", ...input });

/** A new section of a kind, with placeholder words the admin replaces. */
export function newSection(kind: SectionKind): LandingSection {
  const section = blank(kind);
  switch (kind) {
    case "hero":
      return { ...section, title: "Your headline", accent: "in colour.", line: "One or two sentences on what visitors get.", ctaLabel: "Get started", items: [item({ image: "/marketing/collab-hero.jpg", title: "Two creators filming together" })] };
    case "stats":
      return { ...section, items: [item({ value: "11", line: "launch countries" }), item({ value: "Free", line: "to start" }), item({ value: "3", line: "steps" })] };
    case "steps":
      return { ...section, title: "How it works", items: [item({ title: "First step", line: "What happens first." }), item({ title: "Second step", line: "What happens next." }), item({ title: "Third step", line: "What the visitor gets." })] };
    case "examples":
      return {
        ...section,
        title: "Examples",
        items: [
          item({ image: "/demo/creators/creator-amara.jpg", title: "Amara, Lagos", line: "Beauty creator" }),
          item({ image: "/demo/creators/creator-jordan.jpg", title: "Jordan, Accra", line: "Tech creator" }),
          item({ image: "/demo/creators/creator-sofia.jpg", title: "Sofia, Paris", line: "Fashion creator" }),
        ],
      };
    case "text":
      return { ...section, title: "Tell your story", line: "A few sentences about why this matters to your visitors.", image: "/marketing/brief-hero.jpg" };
    case "form":
      return { ...section, title: "Get started", line: "It takes a minute and it's free.", ctaLabel: "" };
    case "faq":
      return { ...section, title: "Questions", items: [item({ title: "Does it cost anything?", line: "No. It's free to start." })] };
    case "video":
      return { ...section, title: "See how it works" };
    case "cta":
      return { ...section, title: "Ready to start?", line: "It takes a minute.", ctaLabel: "Get started" };
  }
}

const LIMITS = { eyebrow: 60, title: 100, accent: 80, line: 600, ctaLabel: 40, secondaryLabel: 40 } as const;
const ITEM_LIMITS = { title: 120, line: 400, value: 20 } as const;

/** Reads stored sections, dropping anything malformed. Unknown designs fall back to the kind's first design. */
export function normalizeSections(stored: unknown): LandingSection[] {
  if (!Array.isArray(stored)) return [];
  const seen = new Set<string>();
  const out: LandingSection[] = [];
  for (const raw of stored) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    if (!isSectionKind(row.kind)) continue;
    const meta = SECTION_META[row.kind];
    let id = clean(row.id, 60).replace(/[^a-zA-Z0-9_-]/g, "");
    if (!id || seen.has(id)) id = newSectionId(row.kind);
    seen.add(id);
    const interval = Number(row.intervalSeconds);
    const max = meta.items?.max ?? 0;
    const items = (Array.isArray(row.items) ? row.items : [])
      .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value))
      .map((value) => item({ title: clean(value.title, ITEM_LIMITS.title), line: clean(value.line, ITEM_LIMITS.line), image: safeImage(value.image), value: clean(value.value, ITEM_LIMITS.value) }))
      .filter((value) => value.title || value.line || value.image || value.value)
      .slice(0, max);
    out.push({
      id,
      kind: row.kind,
      design: meta.designs.some((design) => design.key === row.design) ? String(row.design) : meta.designs[0].key,
      hidden: row.hidden === true,
      eyebrow: clean(row.eyebrow, LIMITS.eyebrow),
      title: clean(row.title, LIMITS.title),
      accent: clean(row.accent, LIMITS.accent),
      line: clean(row.line, LIMITS.line),
      ctaLabel: clean(row.ctaLabel, LIMITS.ctaLabel),
      ctaLink: safeLink(row.ctaLink),
      secondaryLabel: clean(row.secondaryLabel, LIMITS.secondaryLabel),
      image: safeImage(row.image),
      url: /^https:\/\//.test(String(row.url ?? "")) ? String(row.url).trim().slice(0, 300) : "",
      intervalSeconds: Number.isFinite(interval) ? Math.min(20, Math.max(3, Math.round(interval))) : 6,
      items,
    });
    if (out.length >= MAX_SECTIONS) break;
  }
  return out;
}

/** The sections a visitor sees. */
export function visibleSections(sections: LandingSection[]) {
  return sections.filter((section) => !section.hidden);
}

/** Whether the page carries its sign-up form (a form section, or a hero drawn with the form). */
export function hasForm(sections: LandingSection[]) {
  return visibleSections(sections).some((section) => section.kind === "form" || (section.kind === "hero" && section.design === "withForm"));
}

// ---------------------------------------------------------------------------
// Starting layouts
// ---------------------------------------------------------------------------

export type Guide = LandingPageKey | "blank";

/** The starting theme of each guide, close to the built-in page it is modelled on. */
export const GUIDE_THEME: Record<Guide, ThemeKey> = { card: "indigo", collab: "plum", brief: "teal", global: "midnight", blank: "midnight" };

/**
 * A first layout for a new page. "blank" is a hero and the form; a built-in page's guide copies that page's
 * words, photos, steps and examples into sections of the same kinds. The result is the page's own copy.
 */
export function sectionsFromGuide(guide: Guide, current?: LandingContent): LandingSection[] {
  if (guide === "blank") return [newSection("hero"), { ...newSection("form"), ctaLabel: "" }];
  const content = current ?? normalizeContent(guide, DEFAULT_CONTENT[guide]);
  const intro = content.intro;
  // Global steps name the first photo's cities ({1}, {2}, {3}); the copy keeps the words, not the placeholders.
  const cities = (text: string) => fillCities(text, content.slides[0]?.tags ?? []);
  const hero: LandingSection = {
    ...blank("hero"),
    design: guide === "global" ? "trio" : guide === "collab" ? "full" : guide === "brief" ? "splitLeft" : "split",
    title: intro.headline,
    accent: intro.headlineAccent,
    line: intro.subheading,
    ctaLabel: intro.ctaLabel,
    secondaryLabel: intro.secondaryLabel,
    intervalSeconds: content.intervalSeconds,
    items: content.slides.map((slide) => item({ image: slide.image, title: slide.alt })),
  };
  const sections: LandingSection[] = [hero];
  if (intro.steps.length) {
    sections.push({ ...blank("steps"), design: guide === "brief" ? "numbered" : "cards", title: intro.stepsTitle || "How it works", items: intro.steps.map((step) => item({ title: cities(step.title), line: cities(step.line) })) });
  }
  const examples = intro.examples.length
    ? intro.examples.map((example) => item({ image: example.image, title: example.title, line: example.subtitle ? `@${example.subtitle}` : example.lines.map((line) => [line.label, line.text].filter(Boolean).join(": ")).join(" · ") }))
    : content.examples.map((example) => item({ image: example.image, title: example.title, line: example.line }));
  if (examples.length) sections.push({ ...blank("examples"), design: examples.every((row) => row.image) ? "photoGrid" : "tickets", title: intro.exampleLabel || content.examplesTitle, items: examples.slice(0, 8) });
  sections.push({ ...blank("form"), design: "side", title: [content.headline, content.headlineAccent].filter(Boolean).join(" "), line: content.subheading, ctaLabel: content.ctaLabel });
  if (intro.footnote) sections.push({ ...blank("cta"), title: intro.footnote, ctaLabel: intro.ctaLabel });
  return normalizeSections(sections);
}
