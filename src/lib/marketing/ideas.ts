/**
 * The influencer collaboration page (/collab-ideas): input checks and the "You × partner" idea cards.
 * Pure functions only. Partners and scores come from the main pairing engine through demo.ts; this file
 * only words each pairing as a campaign idea, with a template so a result is never empty.
 */
import { resolveCountry } from "@/lib/countries";
import type { PossibleCollaborations, PossiblePartner } from "@/lib/marketing/demo";
import type { OpportunityReport } from "@/lib/pairing-groups";
import { SPECIALTY_TAXONOMY, specialtyLabel } from "@/lib/seed-data";

export const IDEAS_PLATFORMS = [
  ["INSTAGRAM", "Instagram"],
  ["TIKTOK", "TikTok"],
  ["YOUTUBE", "YouTube"],
  ["X", "X"],
  ["FACEBOOK", "Facebook"],
] as const;
export type IdeasPlatform = (typeof IDEAS_PLATFORMS)[number][0];

export const MAX_IDEAS_PER_IP_HOUR = 20;
/** Partners of each kind shown on one result: three businesses and three influencers. */
export const PARTNERS_PER_KIND = 3;

export type IdeasInput = { platform: IdeasPlatform; handle: string; specialty: string; country: string; city: string };

/** Platform, handle, specialty and country are required; city is optional. Country is stored as its ISO code. */
export function parseIdeasInput(raw: Record<string, unknown>, knownSlugs?: readonly string[]): { ok: true; value: IdeasInput } | { ok: false; message: string } {
  const platform = String(raw.platform ?? "").trim().toUpperCase();
  if (!IDEAS_PLATFORMS.some(([value]) => value === platform)) return { ok: false, message: "Choose your social platform." };
  const handle = String(raw.handle ?? "")
    .trim()
    .replace(/^https?:\/\/\S+\//i, "")
    .replace(/^@+/, "")
    .slice(0, 60);
  if (!/^[A-Za-z0-9._-]{2,40}$/.test(handle)) return { ok: false, message: "Enter your social handle, like @yourname." };
  const specialty = String(raw.specialty ?? "").trim();
  if (!(knownSlugs ? knownSlugs.includes(specialty) : SPECIALTY_TAXONOMY.some((row) => row.slug === specialty))) return { ok: false, message: "Choose your specialty." };
  const country = resolveCountry(String(raw.country ?? ""));
  if (!country) return { ok: false, message: "Choose your country." };
  const city = String(raw.city ?? "").trim().slice(0, 60);
  return { ok: true, value: { platform: platform as IdeasPlatform, handle, specialty, country: country.code, city } };
}

export type IdeaCard = {
  partner: PossiblePartner;
  /** "You × Amberleaf Beauty". */
  pairing: string;
  title: string;
  idea: string;
  deliverables: string[];
  timeline: string;
  /** Example range, never a promise. */
  budget: string;
  why: string[];
  /** The budget as numbers, for the pairing card's bar; absent when the pairing has no fee. */
  money?: { label: string; low: number; high: number };
};

function money(low: number, high: number) {
  const f = (value: number) => `$${Math.max(0, Math.round(value)).toLocaleString("en-US")}`;
  return high > 0 ? `${f(low)} to ${f(high)}` : "";
}

function platformName(platform: string) {
  return IDEAS_PLATFORMS.find(([value]) => value === platform)?.[1] ?? platform;
}

/** Brand-deal shapes, so three business cards read as three different campaigns. */
const BRAND_DEALS = [
  {
    title: (brand: string) => `${brand} launch with you`,
    idea: (brand: string, field: string, where: string, mine: string) => `Introduce ${brand}'s newest ${field} line to your ${where} audience through your own ${mine} content.`,
    deliverables: (where: string) => [`1 ${where} video review`, "3 stories with your link", "30 days of usage rights"],
    timeline: "About 4 weeks from brief to last post",
  },
  {
    title: (brand: string) => `30-day routine with ${brand}`,
    idea: (brand: string, field: string, where: string) => `Use ${brand} every day for a month and share honest check-ins with your ${where} followers, ending with your results.`,
    deliverables: (where: string) => [`4 weekly ${where} posts`, "1 before-and-after video", "A discount code for your audience"],
    timeline: "About 6 weeks, including the 30 days",
  },
  {
    title: (brand: string) => `${brand} in-store day`,
    idea: (brand: string, field: string) => `Host a meet-up or pop-up with ${brand} and invite your local followers to try its ${field} range with you.`,
    deliverables: () => ["1 event announcement post", "Live stories on the day", "1 recap video"],
    timeline: "About 3 weeks to plan, 1 day on site",
  },
];

/** A brand deal with a business partner. */
function businessIdea(input: IdeasInput, partner: PossiblePartner, index: number): IdeaCard {
  const mine = specialtyLabel(input.specialty).toLowerCase();
  const where = platformName(input.platform);
  const deal = BRAND_DEALS[index % BRAND_DEALS.length]!;
  return {
    partner,
    pairing: `You × ${partner.displayName}`,
    title: deal.title(partner.displayName),
    idea: deal.idea(partner.displayName, partner.field.toLowerCase(), where, mine),
    deliverables: deal.deliverables(where),
    timeline: deal.timeline,
    budget: partner.money ? `Example budget: ${money(partner.money.low, partner.money.high)}` : "Example budget agreed with the brand",
    why: partner.reasons,
    money: partner.money && partner.money.high > 0 ? { label: "Example budget", low: partner.money.low, high: partner.money.high } : undefined,
  };
}

/** A creator collaboration with another influencer. The main AI report adds its words to the first one. */
function creatorIdea(input: IdeasInput, partner: PossiblePartner, report?: OpportunityReport | null): IdeaCard {
  const mine = specialtyLabel(input.specialty);
  const first = partner.displayName.split(" ")[0] || partner.displayName;
  const deal = report?.earningRange;
  return {
    partner,
    pairing: `You × ${partner.handle}`,
    title: partner.field === mine ? `${mine} duo with ${first}` : `${mine} meets ${partner.field} with ${first}`,
    idea: report?.contentIdeas?.[0] ?? `A joint series where you lead with ${mine.toLowerCase()} and ${first} adds ${partner.field.toLowerCase()}, posted on both accounts.`,
    deliverables: ["2 joint short videos", "1 live session together", "Cross-posted on both accounts"],
    timeline: "2 to 3 weeks",
    budget: deal && deal.high > 0 ? `Example brand-deal value: ${money(deal.low, deal.high)}` : "Grows both audiences; brand deals can follow",
    why: report?.whyCollaborate?.length ? [...partner.reasons.slice(0, 2), report.whyCollaborate[0]!] : partner.reasons,
    money: deal && deal.high > 0 ? { label: "Brand-deal value", low: deal.low, high: deal.high } : undefined,
  };
}

/** The cards for one result: businesses first (brand deals), then influencers, up to three each. */
export function ideaCards(input: IdeasInput, result: PossibleCollaborations, report?: OpportunityReport | null): IdeaCard[] {
  const businesses = result.businesses.slice(0, PARTNERS_PER_KIND).map((partner, index) => businessIdea(input, partner, index));
  const creators = result.influencers.slice(0, PARTNERS_PER_KIND).map((partner, index) => creatorIdea(input, partner, index === 0 ? report : null));
  return [...businesses, ...creators];
}

/** Keeps the shown partners in the saved order, so a reload shows the same picks. */
export function orderByIds<T extends { id: string }>(rows: T[], ids: string[]) {
  if (!ids.length) return rows;
  const position = new Map(ids.map((id, index) => [id, index]));
  return rows.filter((row) => position.has(row.id)).sort((a, b) => position.get(a.id)! - position.get(b.id)!);
}

/** The visitor's display name: their handle. */
export function visitorName(handle: string) {
  return `@${handle}`;
}
