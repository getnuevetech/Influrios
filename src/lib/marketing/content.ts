/**
 * Copy and hero slides for the four marketing landing pages, edited in Marketing > Landing pages.
 * Each page uses its built-in defaults until an admin saves it; a saved page can be reset to them.
 * Stored only in MarketingPageContent (marketing store). No existing page reads this.
 */
import { prisma } from "@/lib/db";

export const LANDING_PAGES = [
  { key: "card", path: "/get-your-card", name: "Card page" },
  { key: "collab", path: "/collab-ideas", name: "Influencer page" },
  { key: "brief", path: "/campaign-brief", name: "Business page" },
  { key: "global", path: "/global-collab", name: "Global page" },
] as const;

export type LandingPageKey = (typeof LANDING_PAGES)[number]["key"];

export type HeroSlide = {
  image: string;
  alt: string;
  /** Global page only: the city names shown on the photo, left to right. */
  tags: string[];
};

/** One example idea. An empty list on a page means "made from the demo accounts". */
export type ExampleIdea = { title: string; line: string; image: string };

/** One step under the intro hero. Global page: {1}, {2} and {3} become the current slide's city tags. */
export type IntroStep = { title: string; line: string };
/** "The salon | Hosts the shoot and shows the new space." */
export type IntroLine = { label: string; text: string };
/**
 * One example on the intro page, changing with the hero slides (example 1 with slide 1, and so on).
 * Influencer page: title, photo and partner lines. Global page: title only. Card page: title = display name,
 * subtitle = handle, tags = [specialty, city], image = portrait. Business page: made from the demo accounts.
 */
export type IntroExample = { title: string; subtitle: string; image: string; tags: string[]; lines: IntroLine[] };

/** The intro page shown before the form (the form opens at ?step=form). */
export type IntroContent = {
  headline: string;
  /** Second headline line, in the accent colour. May be empty. */
  headlineAccent: string;
  subheading: string;
  ctaLabel: string;
  /** Text link beside the button ("Open a saved brief"). Empty hides it. */
  secondaryLabel: string;
  /** Title over the steps. Empty hides it. */
  stepsTitle: string;
  steps: IntroStep[];
  exampleLabel: string;
  examples: IntroExample[];
  /** The line at the bottom of the intro. Empty hides it. */
  footnote: string;
};

export type LandingContent = {
  slides: HeroSlide[];
  /** Seconds per slide. */
  intervalSeconds: number;
  headline: string;
  /** Second headline line, in the accent colour. May be empty. */
  headlineAccent: string;
  subheading: string;
  ctaLabel: string;
  examplesTitle: string;
  examples: ExampleIdea[];
  intro: IntroContent;
};

export const MAX_SLIDES = 8;
export const MAX_INTRO_STEPS = 4;
export const MAX_INTRO_LINES = 3;
export const MIN_INTERVAL = 3;
export const MAX_INTERVAL = 20;
export const MAX_EXAMPLES = 8;

const slide = (image: string, alt: string, tags: string[] = []): HeroSlide => ({ image, alt, tags });
const example = (title: string, image: string, lines: [string, string][], extra: Partial<IntroExample> = {}): IntroExample => ({
  title,
  subtitle: "",
  image,
  tags: [],
  lines: lines.map(([label, text]) => ({ label, text })),
  ...extra,
});

/** Built-in intro pages, from the approved designs (2026-12-13). */
export const DEFAULT_INTRO: Record<LandingPageKey, IntroContent> = {
  card: {
    headline: "Your socials.",
    headlineAccent: "One card.",
    subheading: "Put your social profiles in one shareable Influrios Card. Preview it, save it by email and publish when you’re ready.",
    ctaLabel: "Create my Influrios Card",
    secondaryLabel: "",
    stepsTitle: "",
    steps: [
      { title: "Preview your card", line: "" },
      { title: "Save by email", line: "" },
      { title: "Publish when ready", line: "" },
    ],
    exampleLabel: "Example card",
    examples: [
      example("Amara Cole", "/marketing/example-portrait.jpg", [], { subtitle: "amaracole", tags: ["beauty", "Houston"] }),
      example("Marcus Reed", "/marketing/example-portrait-male.jpg", [], { subtitle: "marcusreed", tags: ["fitness", "Atlanta"] }),
    ],
    footnote: "After your preview, explore collaboration ideas based on your specialty and location.",
  },
  collab: {
    headline: "Find your next",
    headlineAccent: "collaboration idea.",
    subheading: "Tell us what you make and where you’re based. Get campaign ideas, partner roles and content you could make together.",
    ctaLabel: "Find collaboration ideas",
    secondaryLabel: "",
    stepsTitle: "",
    steps: [],
    exampleLabel: "Example collaboration",
    // One per hero slide, in the same order: salon, rooftop, home, gym.
    examples: [
      example("Salon launch series", "/demo/categories/cat-hair.jpg", [
        ["The salon", "Hosts the shoot and shows the new space."],
        ["The influencer", "Creates a launch Reel and behind-the-scenes Stories."],
      ]),
      example("Rooftop opening night", "/demo/categories/cat-luxury.jpg", [
        ["The bar", "Hosts a sunset tasting for local guests."],
        ["The influencer", "Films the night as a Reel and a city guide."],
      ]),
      example("Home refresh week", "/demo/categories/cat-home.jpg", [
        ["The furniture store", "Lends the pieces for one room makeover."],
        ["The influencer", "Shares a before-and-after Reel and a shopping list."],
      ]),
      example("Gym launch week", "/demo/categories/cat-fitness.jpg", [
        ["The gym", "Opens its doors for a free class day."],
        ["The influencer", "Leads the class and posts a 30-day challenge."],
      ]),
    ],
    footnote: "",
  },
  brief: {
    headline: "Plan your next",
    headlineAccent: "influencer campaign.",
    subheading: "Turn a business goal into a campaign brief, see which influencers fit, and request introductions when you’re ready.",
    ctaLabel: "Build my campaign brief",
    secondaryLabel: "Open a saved brief",
    stepsTitle: "From idea to introduction",
    steps: [
      { title: "Build a brief", line: "Set your goal and market." },
      { title: "Review influencer fit", line: "Explore profiles that fit your brief." },
      { title: "Request introductions", line: "Send your brief to Influrios for review." },
    ],
    exampleLabel: "Example campaign",
    examples: [],
    footnote: "",
  },
  global: {
    headline: "Create across borders.",
    headlineAccent: "",
    subheading: "Choose your home country and one or two target countries. Get a concept with a role for each location.",
    ctaLabel: "Explore global collaborations",
    secondaryLabel: "",
    stepsTitle: "",
    steps: [
      { title: "{1} films", line: "the first take." },
      { title: "{2} shares", line: "a local version." },
      { title: "{3} adds", line: "its own twist." },
    ],
    exampleLabel: "Example collaboration",
    // One per hero slide: the food trio, then the two mixed trios.
    examples: [example("One dish, three cities", "", []), example("One trend, three cities", "", []), example("One story, three cities", "", [])],
    footnote: "Combine the three clips into one short video series.",
  },
};

/** Built-in content. Slides alternate women and men. */
export const DEFAULT_CONTENT: Record<LandingPageKey, LandingContent> = {
  card: {
    slides: [
      slide("/marketing/card-hero.jpg", "A creator taking a selfie"),
      slide("/demo/creators/creator-marcus.jpg", "A fitness creator in a gym"),
      slide("/demo/creators/creator-amara.jpg", "A beauty creator smiling"),
      slide("/demo/creators/creator-jordan.jpg", "A tech creator holding a phone"),
    ],
    intervalSeconds: 6,
    headline: "Your socials.",
    headlineAccent: "One card.",
    subheading: "Create your free Influrios Card.",
    ctaLabel: "Preview my card",
    examplesTitle: "Collaboration ideas",
    examples: [],
    intro: DEFAULT_INTRO.card,
  },
  collab: {
    slides: [
      slide("/marketing/collab-hero.jpg", "Two creators filming in a salon"),
      slide("/demo/creators/creator-daniel.jpg", "A creator on a city rooftop at dusk"),
      slide("/demo/creators/creator-priya.jpg", "A home and lifestyle creator"),
      slide("/demo/creators/creator-marcus.jpg", "A fitness creator in a gym"),
    ],
    intervalSeconds: 6,
    headline: "Find your next collaborator",
    headlineAccent: "",
    subheading: "Get campaign ideas built around what you do.",
    ctaLabel: "Find collaboration ideas",
    examplesTitle: "Example collaboration",
    examples: [],
    intro: DEFAULT_INTRO.collab,
  },
  brief: {
    slides: [
      slide("/marketing/brief-hero.jpg", "A stylist working in a salon"),
      slide("/marketing/brief-trio-1.jpg", "Three creators"),
      slide("/marketing/brief-trio-2.jpg", "Three creators"),
    ],
    intervalSeconds: 6,
    headline: "Plan your next",
    headlineAccent: "influencer campaign.",
    subheading: "Turn a business goal into a campaign brief, see which influencers fit, and request introductions when you’re ready.",
    ctaLabel: "Build my campaign brief",
    examplesTitle: "Example campaign",
    examples: [],
    intro: DEFAULT_INTRO.brief,
  },
  global: {
    slides: [
      slide("/marketing/global-hero.jpg", "Creators in three cities", ["Houston", "Lagos", "Accra"]),
      slide("/marketing/global-trio-1.jpg", "Three creators in three cities", ["Toronto", "Nairobi", "Atlanta"]),
      slide("/marketing/global-trio-2.jpg", "Three creators in three cities", ["London", "Berlin", "Johannesburg"]),
    ],
    intervalSeconds: 6,
    headline: "Create across",
    headlineAccent: "borders",
    subheading: "Plan a collaboration with influencers in two or three countries.",
    ctaLabel: "Explore global collaborations",
    examplesTitle: "Example collaboration",
    examples: [
      { title: "One dish, three cities", line: "Food influencers in three countries", image: "" },
      { title: "One workout, three cities", line: "Fitness influencers in three countries", image: "" },
      { title: "One gadget, three cities", line: "Tech influencers in three countries", image: "" },
      { title: "One look, three cities", line: "Fashion influencers in three countries", image: "" },
    ],
    intro: DEFAULT_INTRO.global,
  },
};

export function isLandingPageKey(value: string): value is LandingPageKey {
  return LANDING_PAGES.some((page) => page.key === value);
}

/** Site paths or https URLs only. */
export function safeImage(value: unknown): string {
  const text = String(value ?? "").trim().slice(0, 500);
  if (!text) return "";
  if (text.startsWith("/") && !text.startsWith("//") && !text.includes("..") && !/[\s"'<>\\]/.test(text)) return text;
  if (/^https:\/\/[^\s"'<>\\]+$/.test(text)) return text;
  return "";
}

function clean(value: unknown, max: number) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row)) : [];
}

/**
 * The intro copy, merged over the page's built-in intro. Before intros were editable, the Business page's
 * intro used the page headline, subheading, button and example title: a page saved then keeps that copy.
 */
export function normalizeIntro(page: LandingPageKey, stored: unknown, legacy?: Record<string, unknown>): IntroContent {
  const base = DEFAULT_INTRO[page];
  const raw: Record<string, unknown> =
    stored && typeof stored === "object" && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : page === "brief" && legacy
        ? { headline: legacy.headline, headlineAccent: legacy.headlineAccent, subheading: legacy.subheading, ctaLabel: legacy.ctaLabel, exampleLabel: legacy.examplesTitle }
        : {};
  const text = (key: keyof IntroContent, max: number, allowEmpty = false) => {
    const value = clean(raw[key], max);
    return value || (allowEmpty && typeof raw[key] === "string" ? "" : (base[key] as string));
  };
  const steps = Array.isArray(raw.steps)
    ? records(raw.steps)
        .map((row) => ({ title: clean(row.title, 60), line: clean(row.line, 100) }))
        .filter((step) => step.title)
        .slice(0, MAX_INTRO_STEPS)
    : base.steps;
  const examples = Array.isArray(raw.examples)
    ? records(raw.examples)
        .map((row) => ({
          title: clean(row.title, 80),
          subtitle: clean(row.subtitle, 60).replace(/^@/, ""),
          image: safeImage(row.image),
          tags: (Array.isArray(row.tags) ? row.tags : []).map((tag) => clean(tag, 40)).slice(0, 3),
          lines: records(row.lines)
            .map((line) => ({ label: clean(line.label, 40), text: clean(line.text, 120) }))
            .filter((line) => line.label || line.text)
            .slice(0, MAX_INTRO_LINES),
        }))
        .filter((item) => item.title)
        .slice(0, MAX_SLIDES)
    : base.examples;
  return {
    headline: text("headline", 80),
    headlineAccent: text("headlineAccent", 60, true),
    subheading: text("subheading", 220),
    ctaLabel: text("ctaLabel", 40),
    secondaryLabel: text("secondaryLabel", 40, true),
    stepsTitle: text("stepsTitle", 80, true),
    steps,
    exampleLabel: text("exampleLabel", 40),
    examples: examples.length || page === "brief" ? examples : base.examples,
    footnote: text("footnote", 160, true),
  };
}

/** Global intro steps: {1}, {2} and {3} become the slide's cities, in order. */
export function fillCities(text: string, cities: string[]) {
  return text.replace(/\{([1-3])\}/g, (_, n: string) => cities[Number(n) - 1] || "One city");
}

/** Merges stored content over the defaults, dropping anything malformed. */
export function normalizeContent(page: LandingPageKey, stored: unknown): LandingContent {
  const base = DEFAULT_CONTENT[page];
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return base;
  const raw = stored as Record<string, unknown>;
  const slides = Array.isArray(raw.slides)
    ? raw.slides
        .flatMap((row) => {
          if (!row || typeof row !== "object") return [];
          const item = row as Record<string, unknown>;
          const image = safeImage(item.image);
          if (!image) return [];
          const tags = Array.isArray(item.tags) ? item.tags.map((tag) => clean(tag, 30)).filter(Boolean).slice(0, 3) : [];
          return [{ image, alt: clean(item.alt, 140), tags }];
        })
        .slice(0, MAX_SLIDES)
    : [];
  const examples = Array.isArray(raw.examples)
    ? raw.examples
        .flatMap((row) => {
          if (!row || typeof row !== "object") return [];
          const item = row as Record<string, unknown>;
          const title = clean(item.title, 80);
          return title ? [{ title, line: clean(item.line, 120), image: safeImage(item.image) }] : [];
        })
        .slice(0, MAX_EXAMPLES)
    : base.examples;
  const interval = Number(raw.intervalSeconds);
  const text = (key: keyof LandingContent, max: number, allowEmpty = false) => {
    const value = clean(raw[key], max);
    return value || (allowEmpty && typeof raw[key] === "string" ? "" : (base[key] as string));
  };
  return {
    slides: slides.length ? slides : base.slides,
    intervalSeconds: Number.isFinite(interval) ? Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, Math.round(interval))) : base.intervalSeconds,
    headline: text("headline", 80),
    headlineAccent: text("headlineAccent", 60, true),
    subheading: text("subheading", 160),
    ctaLabel: text("ctaLabel", 40),
    examplesTitle: text("examplesTitle", 60),
    examples,
    intro: normalizeIntro(page, raw.intro, raw),
  };
}

export async function getLandingContent(page: LandingPageKey): Promise<LandingContent> {
  const row = await prisma.marketingPageContent.findUnique({ where: { page } }).catch(() => null);
  return normalizeContent(page, row?.content);
}

export async function saveLandingContent(page: LandingPageKey, content: LandingContent, actor: string) {
  const value = JSON.parse(JSON.stringify(content));
  await prisma.marketingPageContent.upsert({
    where: { page },
    create: { page, content: value, updatedBy: actor },
    update: { content: value, updatedBy: actor },
  });
  await prisma.auditLog
    .create({ data: { actor, action: "marketing_page_content_saved", objectType: "MarketingPageContent", objectId: page } })
    .catch(() => undefined);
}

export async function resetLandingContent(page: LandingPageKey, actor: string) {
  await prisma.marketingPageContent.deleteMany({ where: { page } });
  await prisma.auditLog
    .create({ data: { actor, action: "marketing_page_content_reset", objectType: "MarketingPageContent", objectId: page } })
    .catch(() => undefined);
}

/**
 * Example lines typed in admin, one per line: "Title | pairing line | image path (optional)".
 */
export function parseExampleLines(text: string): ExampleIdea[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.split("|").map((part) => part.trim()))
    .filter((parts) => parts[0])
    .slice(0, MAX_EXAMPLES)
    .map(([title, line, image]) => ({ title: clean(title, 80), line: clean(line, 120), image: safeImage(image) }));
}

export function exampleLinesText(examples: ExampleIdea[]) {
  return examples.map((example) => [example.title, example.line, example.image].filter((part, index) => part || index < 2).join(" | ")).join("\n");
}

export type SlideRow = { image: string; alt: string; tags: string; order: number; remove: boolean };

/** Admin slide rows, in the order given, without removed or empty rows. */
export function slidesFromRows(rows: SlideRow[]): HeroSlide[] {
  return rows
    .map((row, index) => ({ ...row, index }))
    .filter((row) => !row.remove && safeImage(row.image))
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .slice(0, MAX_SLIDES)
    .map((row) => ({
      image: safeImage(row.image),
      alt: clean(row.alt, 140),
      tags: row.tags.split(",").map((tag) => clean(tag, 30)).filter(Boolean).slice(0, 3),
    }));
}

/** What each page's intro uses, so admin shows only those fields. */
export const INTRO_FIELDS: Record<
  LandingPageKey,
  { secondary: boolean; stepsTitle: boolean; steps: "none" | "title" | "titleLine"; examples: "none" | "title" | "card" | "collab"; footnote: boolean }
> = {
  card: { secondary: true, stepsTitle: false, steps: "title", examples: "card", footnote: true },
  collab: { secondary: true, stepsTitle: false, steps: "none", examples: "collab", footnote: true },
  brief: { secondary: true, stepsTitle: true, steps: "titleLine", examples: "none", footnote: false },
  global: { secondary: true, stepsTitle: false, steps: "titleLine", examples: "title", footnote: true },
};

/**
 * Reads the intro fields of the admin form (intro_*). Example images come in `images`, by example row,
 * already resolved from an upload or the typed path.
 */
export function introFromForm(page: LandingPageKey, get: (key: string) => string, images: string[]): IntroContent {
  const fields = INTRO_FIELDS[page];
  const steps = Array.from({ length: MAX_INTRO_STEPS }, (_, index) => ({ title: get(`intro_step${index}_title`), line: get(`intro_step${index}_line`) }));
  const examples = Array.from({ length: MAX_SLIDES }, (_, index) => ({
    title: get(`intro_ex${index}_title`),
    subtitle: get(`intro_ex${index}_subtitle`),
    image: images[index] ?? "",
    tags: [get(`intro_ex${index}_tag0`), get(`intro_ex${index}_tag1`)],
    lines: Array.from({ length: MAX_INTRO_LINES }, (_, line) => ({ label: get(`intro_ex${index}_line${line}_label`), text: get(`intro_ex${index}_line${line}_text`) })),
  }));
  const base = DEFAULT_INTRO[page];
  return normalizeIntro(page, {
    headline: get("intro_headline"),
    headlineAccent: get("intro_headlineAccent"),
    subheading: get("intro_subheading"),
    ctaLabel: get("intro_ctaLabel"),
    secondaryLabel: get("intro_secondaryLabel"),
    stepsTitle: fields.stepsTitle ? get("intro_stepsTitle") : base.stepsTitle,
    steps: fields.steps === "none" ? base.steps : steps,
    exampleLabel: get("intro_exampleLabel"),
    examples: fields.examples === "none" ? base.examples : examples,
    footnote: fields.footnote ? get("intro_footnote") : base.footnote,
  });
}
