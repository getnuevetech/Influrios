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
};

export const MAX_SLIDES = 8;
export const MIN_INTERVAL = 3;
export const MAX_INTERVAL = 20;
export const MAX_EXAMPLES = 8;

const slide = (image: string, alt: string, tags: string[] = []): HeroSlide => ({ image, alt, tags });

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
