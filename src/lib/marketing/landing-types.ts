/**
 * The four kinds of growth landing page and the rules for the address of a page an admin makes from one.
 * Pure helpers only (no database, no request), so they can be tested on their own. The database side is in
 * landing-pages.ts.
 */
import type { LandingPageKey } from "@/lib/marketing/content";
import type { TrafficPage } from "@/lib/marketing/traffic";

export type IntakeSwitch = "cardIntakeEnabled" | "influencerIntakeEnabled" | "businessIntakeEnabled" | "globalIntakeEnabled";

export type LandingType = {
  key: LandingPageKey;
  /** The built-in page of this type. */
  path: string;
  /** What admins call it when they pick a type. */
  label: string;
  line: string;
  /** The funnel name MarketingEvent and Traffic by channel use. */
  funnel: TrafficPage;
  /** The Marketing switch that turns this kind of page (built-in and admin-made) on. */
  switchKey: IntakeSwitch;
};

export const LANDING_TYPES: readonly LandingType[] = [
  { key: "card", path: "/get-your-card", label: "Influrios Card", line: "Visitor previews and saves a Card", funnel: "card", switchKey: "cardIntakeEnabled" },
  { key: "collab", path: "/collab-ideas", label: "Collaboration ideas", line: "Influencer gets ideas and partner pairings", funnel: "influencer", switchKey: "influencerIntakeEnabled" },
  { key: "brief", path: "/campaign-brief", label: "Campaign brief", line: "Business builds a brief and sees influencer fit", funnel: "business", switchKey: "businessIntakeEnabled" },
  { key: "global", path: "/global-collab", label: "Global collab", line: "Cross-country concept for two or three cities", funnel: "global", switchKey: "globalIntakeEnabled" },
];

export function landingType(key: string): LandingType | null {
  return LANDING_TYPES.find((type) => type.key === key) ?? null;
}

export const LANDING_STATUSES = ["draft", "live", "off"] as const;
export type LandingStatus = (typeof LANDING_STATUSES)[number];

export function isLandingStatus(value: string): value is LandingStatus {
  return (LANDING_STATUSES as readonly string[]).includes(value);
}

/**
 * Addresses an admin page can never take: every top-level route and public folder the site has, plus words
 * kept for later. Admin pages are a fallback rewrite, so a clash would only hide the admin page; the test in
 * marketing-landing-builder.test.ts fails when a new top-level route is missing from this list.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  // src/app
  "about", "account", "admin", "agency", "api", "billing", "business", "c", "campaign-brief", "card", "card-preview",
  "categories", "claim", "collab-ideas", "collaboration", "creator", "creators", "dashboard", "discover", "faq",
  "get-your-card", "global-collab", "go", "invite", "legal", "login", "lp", "mentorship", "myfiles", "not-available", "notifications", "p",
  "payments", "pricing", "q", "register", "settings", "signup", "support", "trust", "uploads",
  // public
  "brand", "demo", "fonts", "marketing",
  // Next.js and site files
  "_next", "favicon.ico", "robots.txt", "sitemap.xml", "manifest.json", "sw.js",
  // Kept for later and words that would confuse visitors
  "app", "apps", "assets", "auth", "blog", "cdn", "contact", "docs", "help", "home", "index", "influrios", "logout",
  "me", "new", "news", "oauth", "privacy", "search", "static", "status", "terms", "www",
]);

export const SLUG_MAX = 60;

/** Lower case, spaces to dashes, only a-z, 0-9 and single dashes. */
export function cleanSlug(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX);
}

/** Why an address can't be used, or null when it can (the database check for a page already on it is separate). */
export function slugProblem(slug: string): string | null {
  if (!slug) return "Enter an address for the page.";
  if (slug.length < 3) return "Use at least 3 letters or numbers in the address.";
  if (slug.length > SLUG_MAX) return `Keep the address under ${SLUG_MAX + 1} characters.`;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return "Use only lower case letters, numbers and single dashes in the address.";
  if (RESERVED_SLUGS.has(slug)) return "That address belongs to another part of Influrios. Choose another.";
  return null;
}

/** The single path segment of a request path ("/fitness-lagos" → "fitness-lagos"), or "" when it has more. */
export function singleSegment(pathname: string): string {
  const match = /^\/([^/?#]+)\/?$/.exec(pathname.split(/[?#]/)[0] ?? "");
  return match ? decodeURIComponent(match[1]) : "";
}

/** Starting choices an admin page can set for its form. Empty values are left out. */
export type LandingPresets = { specialty?: string; country?: string; city?: string; platform?: string };

export function normalizePresets(value: unknown): LandingPresets {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const out: LandingPresets = {};
  for (const key of ["specialty", "country", "city", "platform"] as const) {
    const text = String(raw[key] ?? "").trim().slice(0, 80);
    if (text) out[key] = text;
  }
  return out;
}

export function isLandingPageType(value: string): value is LandingPageKey {
  return LANDING_TYPES.some((type) => type.key === value);
}
