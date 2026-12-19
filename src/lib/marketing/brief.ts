/**
 * The business campaign brief page (/campaign-brief): input checks, the editable brief and the
 * "Your brand × influencer" cards. Pure functions only. Influencers and their fit come from the main
 * pairing engine (businessFit through demo.ts); this file only words the brief.
 */
import { resolveCountry } from "@/lib/countries";
import type { PossiblePartner } from "@/lib/marketing/demo";
import { SPECIALTY_TAXONOMY, specialtyLabel } from "@/lib/seed-data";

export const MAX_BRIEFS_PER_IP_HOUR = 20;
export const BRIEF_PARTNERS = 6;

export const CAMPAIGN_GOALS = [
  ["awareness", "Build awareness"],
  ["launch", "Launch a product or service"],
  ["sales", "Drive sales"],
  ["visits", "Bring people to a location"],
  ["content", "Get content for my brand"],
] as const;
export type CampaignGoal = (typeof CAMPAIGN_GOALS)[number][0];

/** Budget for one collaboration, in USD. */
export const BUDGET_RANGES = [
  ["", "Not sure yet", 0, 0],
  ["under-500", "Under $500", 100, 500],
  ["500-2000", "$500 to $2,000", 500, 2000],
  ["2000-10000", "$2,000 to $10,000", 2000, 10000],
  ["10000-plus", "$10,000 or more", 10000, 50000],
] as const;

export const TIMINGS = [
  ["", "Not sure yet"],
  ["this-month", "This month"],
  ["next-3-months", "In the next 3 months"],
  ["later", "Later this year"],
] as const;

export type BriefInput = {
  website: string;
  brandName: string;
  specialty: string;
  country: string;
  city: string;
  goal: CampaignGoal;
  budgetMin: number;
  budgetMax: number;
  timing: string;
};

/** A brand name from a website or handle: "glowfield.com" → "Glowfield", "@kora_skin" → "Kora Skin". */
export function brandNameFrom(website: string) {
  const raw = website
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/^@+/, "")
    .split(/[/?#]/)[0]!
    .replace(/\.[a-z.]{2,}$/i, "");
  const words = raw.split(/[._-]+/).filter(Boolean).slice(0, 4);
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(" ").slice(0, 60);
}

/** Website or handle, industry, market and goal are required; budget, timing and city are optional. */
export function parseBriefInput(raw: Record<string, unknown>, knownSlugs?: readonly string[]): { ok: true; value: BriefInput } | { ok: false; message: string } {
  const website = String(raw.website ?? "").trim().slice(0, 200);
  const brandName = brandNameFrom(website);
  if (website.length < 3 || brandName.length < 2 || /\s/.test(website)) return { ok: false, message: "Enter your website or social handle, like yourbrand.com or @yourbrand." };
  const specialty = String(raw.specialty ?? "").trim();
  if (!(knownSlugs ? knownSlugs.includes(specialty) : SPECIALTY_TAXONOMY.some((row) => row.slug === specialty))) return { ok: false, message: "Choose your industry." };
  const country = resolveCountry(String(raw.country ?? ""));
  if (!country) return { ok: false, message: "Choose your business location." };
  const goal = String(raw.goal ?? "");
  if (!CAMPAIGN_GOALS.some(([value]) => value === goal)) return { ok: false, message: "Choose a campaign goal." };
  const budget = BUDGET_RANGES.find(([value]) => value === String(raw.budget ?? "")) ?? BUDGET_RANGES[0];
  const timing = TIMINGS.find(([value]) => value === String(raw.timing ?? ""))?.[0] ?? "";
  return {
    ok: true,
    value: {
      website,
      brandName,
      specialty,
      country: country.code,
      city: String(raw.city ?? "").trim().slice(0, 60),
      goal: goal as CampaignGoal,
      budgetMin: budget[2],
      budgetMax: budget[3],
      timing,
    },
  };
}

export const BRIEF_FIELDS = [
  ["title", "Campaign"],
  ["goal", "Goal"],
  ["market", "Market"],
  ["influencerFit", "Influencer fit"],
  ["deliverables", "Deliverables"],
  ["timing", "Timing"],
  ["budget", "Budget"],
  ["openQuestions", "Open questions"],
] as const;
export type BriefKey = (typeof BRIEF_FIELDS)[number][0];
export type Brief = Record<BriefKey, string>;

const GOAL_TEXT: Record<CampaignGoal, { title: string; goal: string; deliverables: string }> = {
  awareness: {
    title: "Introduce {brand} to new followers",
    goal: "Build awareness of {brand} with people who care about {field}.",
    deliverables: "Short-form videos and stories that show {brand} in everyday use, posted on each influencer's account.",
  },
  launch: {
    title: "Launch with {brand}",
    goal: "Launch a new {field} product or service from {brand} and get people talking about it in the first weeks.",
    deliverables: "An unboxing or first-look video, a follow-up review and launch-day stories with a link.",
  },
  sales: {
    title: "Grow sales for {brand}",
    goal: "Drive sales for {brand} with tracked links and an influencer discount code.",
    deliverables: "Review videos and stories with a tracked link and an exclusive code for each influencer.",
  },
  visits: {
    title: "Bring people to {brand}",
    goal: "Bring local people to {brand}'s location with visits from influencers they follow.",
    deliverables: "In-person visit content, social posts and short-form video featuring the location.",
  },
  content: {
    title: "Fresh content for {brand}",
    goal: "Get a set of authentic photos and videos of {brand} that the brand can reuse.",
    deliverables: "Photos and short videos with usage rights for {brand}'s own channels and ads.",
  },
};

function fill(text: string, vars: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? "");
}

/** The first draft of the brief. Unknown budget and dates stay open instead of being guessed. */
export function draftBrief(input: BriefInput): Brief {
  const field = specialtyLabel(input.specialty);
  const country = resolveCountry(input.country)?.name ?? input.country;
  const market = [input.city, country].filter(Boolean).join(", ");
  const text = GOAL_TEXT[input.goal];
  const vars = { brand: input.brandName, field: field.toLowerCase() };
  const budget = BUDGET_RANGES.find(([, , low, high]) => low === input.budgetMin && high === input.budgetMax && high > 0);
  const timing = TIMINGS.find(([value]) => value === input.timing && value);
  const open = [
    budget ? "" : "What budget can you set aside for each influencer?",
    timing ? "" : "When should the campaign start and end?",
    "Which product or offer should the influencers feature?",
  ].filter(Boolean);
  return {
    title: fill(text.title, vars),
    goal: fill(text.goal, vars),
    market: `${market}. Influencers who create in ${field.toLowerCase()} and reach people in ${country}.`,
    influencerFit: `${field} influencers in ${country} or who share your audience's language, with engaged followers who match your customers.`,
    deliverables: fill(text.deliverables, vars),
    timing: timing ? `${timing[1]}, with about 4 weeks from brief to last post.` : "Open: to be agreed.",
    budget: budget ? `${budget[1]} per influencer (USD).` : "Open: to be agreed.",
    openQuestions: open.join(" "),
  };
}

/** Reads an edited brief. Every field is plain text with a length cap; a blank field keeps the draft's. */
export function parseBriefEdits(raw: Record<string, unknown>, current: Brief): Brief {
  const next = { ...current };
  for (const [key] of BRIEF_FIELDS) {
    const value = String(raw[key] ?? "").replace(/\s+/g, " ").trim().slice(0, key === "title" ? 120 : 600);
    if (value) next[key] = value;
  }
  return next;
}

export function briefOf(value: unknown, fallback: Brief): Brief {
  if (!value || typeof value !== "object") return fallback;
  const row = value as Record<string, unknown>;
  const out = { ...fallback };
  for (const [key] of BRIEF_FIELDS) if (typeof row[key] === "string") out[key] = row[key] as string;
  return out;
}

export type BrandPairing = {
  partner: PossiblePartner;
  /** "Your brand × @kofi_fit_demo". */
  pairing: string;
  role: string;
  fee: string;
  why: string[];
};

/** One card per influencer: what they would do in this campaign, and the likely fee as an example range. */
export function brandPairings(goal: CampaignGoal, partners: PossiblePartner[]): BrandPairing[] {
  const role: Record<CampaignGoal, string> = {
    awareness: "Posts two short videos introducing your brand to their audience",
    launch: "Leads launch-day content with a first-look video",
    sales: "Shares a review with a tracked link and their own code",
    visits: "Visits in person and posts the experience",
    content: "Creates photos and videos you can reuse",
  };
  return partners.map((partner) => ({
    partner,
    pairing: `Your brand × ${partner.handle}`,
    role: role[goal],
    fee: partner.money && partner.money.high > 0 ? `Example fee per post: $${partner.money.low.toLocaleString("en-US")} to $${partner.money.high.toLocaleString("en-US")}` : "Example fee agreed with the influencer",
    why: partner.reasons,
  }));
}
