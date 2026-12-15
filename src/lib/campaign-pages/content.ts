/**
 * What a campaign page says and how it is laid out. Pages only ever render through these fields and the three
 * templates, never through user HTML, so a page can't run code or break the layout.
 */

import { cleanHost, hostIsBlocked } from "@/lib/campaign-pages/rules";

export const CAMPAIGN_TEMPLATES = [
  {
    id: "product",
    label: "Product promotion",
    hint: "A product, offer or launch",
    ctaLabel: "Shop now",
  },
  {
    id: "event",
    label: "Event or booking",
    hint: "An event, class, open day or appointment",
    ctaLabel: "Register",
  },
  {
    id: "work_with_me",
    label: "Work with me",
    hint: "Invite brands or clients to work with you",
    ctaLabel: "Get in touch",
  },
] as const;
export type CampaignTemplateId = (typeof CAMPAIGN_TEMPLATES)[number]["id"];

export const CAMPAIGN_GOALS = [
  { id: "sales", label: "Drive sales" },
  { id: "registrations", label: "Get event registrations" },
  { id: "bookings", label: "Get bookings" },
  { id: "signups", label: "Grow sign-ups" },
  { id: "awareness", label: "Spread the word" },
  { id: "partnerships", label: "Find brand partners" },
] as const;
export type CampaignGoalId = (typeof CAMPAIGN_GOALS)[number]["id"];

export const CONTENT_LIMITS = {
  name: 80,
  brief: 500,
  imageIdea: 300,
  headline: 80,
  summary: 280,
  details: 1200,
  ctaLabel: 30,
  ctaUrl: 500,
  disclosure: 120,
  altText: 200,
} as const;

export type CampaignContent = {
  name: string;
  goal: CampaignGoalId;
  template: CampaignTemplateId;
  /** What the owner is promoting, in their words. AI drafts from this (PR 7). */
  brief: string;
  /** Optional: the image the owner has in mind, in a few lines. Feeds the AI image prompt only. */
  imageIdea: string;
  headline: string;
  summary: string;
  details: string;
  ctaLabel: string;
  ctaUrl: string;
  /** Sponsorship disclosure, for example "Paid partnership with Glow Co". Empty means none. */
  disclosure: string;
  /** The image the owner chose. AI candidates never land here until "Use this image". */
  assetId: string;
  /** Image focal point in percent, used as object-position for the landscape crop. */
  focusX: number;
  focusY: number;
  altText: string;
  /** Dates as typed (YYYY-MM-DD), read in the page's time zone. */
  startDate: string;
  endDate: string;
};

export const EMPTY_CONTENT: CampaignContent = {
  name: "",
  goal: "sales",
  template: "product",
  brief: "",
  imageIdea: "",
  headline: "",
  summary: "",
  details: "",
  ctaLabel: "",
  ctaUrl: "",
  disclosure: "",
  assetId: "",
  focusX: 50,
  focusY: 50,
  altText: "",
  startDate: "",
  endDate: "",
};

function text(value: unknown, max: number, multiline = false): string {
  let out = String(value ?? "").replace(/\r\n?/g, "\n");
  out = multiline ? out.replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n") : out.replace(/\s+/g, " ");
  // Strip control characters other than newlines.
  out = Array.from(out)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return ch === "\n" || code >= 32;
    })
    .join("");
  return out.trim().slice(0, max);
}

function percent(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 50;
  return Math.min(100, Math.max(0, Math.round(n)));
}

function oneOf<T extends string>(value: unknown, options: readonly { id: T }[], fallback: T): T {
  const id = String(value ?? "");
  return options.some((option) => option.id === id) ? (id as T) : fallback;
}

function dateOnly(value: unknown): string {
  const s = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : "";
}

/** Any stored or posted value as clean content. Unknown fields are dropped; nothing here throws. */
export function cleanContent(input: unknown): CampaignContent {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return {
    name: text(raw.name, CONTENT_LIMITS.name),
    goal: oneOf(raw.goal, CAMPAIGN_GOALS, "sales"),
    template: oneOf(raw.template, CAMPAIGN_TEMPLATES, "product"),
    brief: text(raw.brief, CONTENT_LIMITS.brief, true),
    imageIdea: text(raw.imageIdea, CONTENT_LIMITS.imageIdea, true),
    headline: text(raw.headline, CONTENT_LIMITS.headline),
    summary: text(raw.summary, CONTENT_LIMITS.summary, true),
    details: text(raw.details, CONTENT_LIMITS.details, true),
    ctaLabel: text(raw.ctaLabel, CONTENT_LIMITS.ctaLabel),
    ctaUrl: text(raw.ctaUrl, CONTENT_LIMITS.ctaUrl),
    disclosure: text(raw.disclosure, CONTENT_LIMITS.disclosure),
    assetId: /^[a-z0-9]{10,40}$/i.test(String(raw.assetId ?? "")) ? String(raw.assetId) : "",
    focusX: percent(raw.focusX),
    focusY: percent(raw.focusY),
    altText: text(raw.altText, CONTENT_LIMITS.altText),
    startDate: dateOnly(raw.startDate),
    endDate: dateOnly(raw.endDate),
  };
}

export function templateFor(id: string) {
  return CAMPAIGN_TEMPLATES.find((template) => template.id === id) ?? CAMPAIGN_TEMPLATES[0];
}

/** The button label shown: the owner's, or the template's. */
export function ctaLabelFor(content: Pick<CampaignContent, "ctaLabel" | "template">): string {
  return content.ctaLabel || templateFor(content.template).ctaLabel;
}

/** A button link must be a plain https address on a host that is not blocked. Returns a message, or null. */
export function ctaUrlProblem(value: string, blockedHosts: readonly string[]): string | null {
  const raw = value.trim();
  if (!raw) return "Add the link your button opens.";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Enter a full link that starts with https://";
  }
  if (url.protocol !== "https:") return "The link must start with https://";
  if (url.username || url.password) return "Links can't include a username or password.";
  const host = cleanHost(url.hostname);
  if (!host || /^\d+(\.\d+){3}$/.test(host)) return "Use a link to a website name, not a number address.";
  if (hostIsBlocked(host, blockedHosts)) return "Links to that website aren't allowed on campaign pages.";
  return null;
}

export type ContentIssue = { field: keyof CampaignContent; message: string };

/** What must be fixed before a page can be sent for review. Drafts may be saved with any of these missing. */
export function contentIssuesForSubmit(content: CampaignContent, blockedHosts: readonly string[]): ContentIssue[] {
  const issues: ContentIssue[] = [];
  if (!content.name) issues.push({ field: "name", message: "Give the campaign a name." });
  if (!content.headline) issues.push({ field: "headline", message: "Add a headline." });
  if (!content.summary) issues.push({ field: "summary", message: "Add a short description." });
  const link = ctaUrlProblem(content.ctaUrl, blockedHosts);
  if (link) issues.push({ field: "ctaUrl", message: link });
  if (!content.assetId) issues.push({ field: "assetId", message: "Choose an image." });
  if (content.assetId && !content.altText) issues.push({ field: "altText", message: "Describe the image for people who can't see it." });
  if (!content.startDate) issues.push({ field: "startDate", message: "Choose a start date." });
  if (!content.endDate) issues.push({ field: "endDate", message: "Choose an end date." });
  if (content.startDate && content.endDate && content.endDate < content.startDate) {
    issues.push({ field: "endDate", message: "The end date can't be before the start date." });
  }
  return issues;
}

/** A page code suggested from the campaign name: "Studio open day" becomes "studio-open-day". */
export function suggestPageCode(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return base.length >= 3 ? base : `campaign-${base || "page"}`.slice(0, 40);
}

/** IANA zone check using the runtime's own list. */
export function isTimeZone(value: string): boolean {
  if (!value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
