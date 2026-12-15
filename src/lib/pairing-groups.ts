/**
 * Influencer collaboration groups: 2 or 3 influencers whose categories and field of play fit together.
 *
 * Pure functions only (no database), so the rules are easy to test:
 *   - pairFit: how well two influencers fit, 0–100, spread across the whole range (no high floor);
 *   - buildGroups: best pairs, then a third member only when they fit both;
 *   - opportunityReport: the rules version of the report both (or all three) influencers see. The AI
 *     provider writes a richer one when it is set; this is the fallback and the facts it is given.
 */
import { complementaryHits, scoreCreatorPair } from "@/lib/matching";
import { SPECIALTY_TAXONOMY, specialtyLabel, type SeedCreator, type SeedSocial } from "@/lib/seed-data";

export type GroupMember = SeedCreator;

export type PairFit = {
  score: number;
  factors: { category: number; audience: number; goals: number; reach: number };
  reasons: string[];
};

export type CandidateGroup = {
  members: GroupMember[];
  score: number;
  /** Fit of each pair in the group, so admin can see the weakest link. */
  pairScores: number[];
  reasons: string[];
};

export function audienceOf(creator: GroupMember) {
  return creator.socials.reduce((sum, social) => sum + (Number.isFinite(social.followers) ? Math.max(0, social.followers) : 0), 0);
}

function languages(creator: GroupMember) {
  return new Set((creator.languages ?? []).map((value) => value.trim().toLowerCase()).filter(Boolean));
}

function country(creator: GroupMember) {
  return (creator.locationCountry ?? "").trim().toLowerCase();
}

/** They can make content together: same country, or a shared language. */
export function canWorkTogether(a: GroupMember, b: GroupMember) {
  if (country(a) && country(a) === country(b)) return true;
  const la = languages(a);
  return [...languages(b)].some((value) => la.has(value));
}

/**
 * How well two influencers fit, 0–100. Starts at 0 and earns points, so weak pairs score low and strong
 * pairs high (the old score started every factor near 70).
 */
export function pairFit(a: GroupMember, b: GroupMember): PairFit | null {
  if (a.slug === b.slug || !a.openToCollab || !b.openToCollab) return null;
  if (!canWorkTogether(a, b)) return null;
  const base = scoreCreatorPair(a, b);
  if (!base) return null;
  const complementary = base.complementarySpecialties.length;
  const shared = a.specialties.filter((slug) => b.specialties.includes(slug)).length;
  // Category: complementary fields of play count most; one shared field helps; identical fields do not.
  const category = Math.min(100, complementary * 35 + (shared > 0 && shared < Math.max(a.specialties.length, b.specialties.length) ? 15 : 0));
  // Audience: same city or country, shared languages and platforms.
  const sameCity = Boolean(a.locationCity && a.locationCity.toLowerCase() === b.locationCity.toLowerCase());
  const sharedLanguage = [...languages(b)].some((value) => languages(a).has(value));
  const platforms = a.socials.filter((social) => b.socials.some((other) => other.platform === social.platform)).length;
  const audience = Math.min(100, (sameCity ? 35 : country(a) === country(b) ? 20 : 0) + (sharedLanguage ? 25 : 0) + Math.min(platforms, 3) * 13);
  // Goals: what one offers is what the other needs (from the matching rules, 68..98 → 0..100).
  const goals = Math.max(0, Math.min(100, Math.round(((base.breakdown.goalSynergy - 68) / 30) * 100)));
  // Reach: both have an audience worth combining; a large gap counts against it.
  const [small, large] = [audienceOf(a), audienceOf(b)].sort((x, y) => x - y);
  const reach = large === 0 ? 0 : Math.round(Math.min(1, Math.log10(1 + small) / 5) * 60 + (small / large) * 40);
  const score = Math.round(category * 0.35 + audience * 0.25 + goals * 0.25 + reach * 0.15);
  const reasons = [...base.reasons];
  if (sharedLanguage && !sameCity) reasons.push("Shared language for joint content");
  return { score, factors: { category, audience, goals, reach }, reasons };
}

function key(members: GroupMember[]) {
  return members
    .map((member) => member.slug)
    .sort()
    .join(":");
}

export function groupKey(slugs: string[]) {
  return [...slugs].sort().join(":");
}

/**
 * Candidate groups, best first: every pair at or above minScore, plus a group of three when a third
 * influencer fits both members at least as well as minScore and brings a field of play neither has.
 */
export function buildGroups(creators: readonly GroupMember[], input: { minScore: number; allowTrios: boolean }): CandidateGroup[] {
  const fits = new Map<string, PairFit>();
  for (let i = 0; i < creators.length; i += 1) {
    for (let j = i + 1; j < creators.length; j += 1) {
      const fit = pairFit(creators[i]!, creators[j]!);
      if (fit) fits.set(key([creators[i]!, creators[j]!]), fit);
    }
  }
  const fitOf = (x: GroupMember, y: GroupMember) => fits.get(key([x, y]));
  const groups: CandidateGroup[] = [];
  for (const [pairKey, fit] of fits) {
    if (fit.score < input.minScore) continue;
    const [aSlug, bSlug] = pairKey.split(":");
    const a = creators.find((row) => row.slug === aSlug)!;
    const b = creators.find((row) => row.slug === bSlug)!;
    groups.push({ members: [a, b], score: fit.score, pairScores: [fit.score], reasons: fit.reasons.slice(0, 6) });
    if (!input.allowTrios) continue;
    for (const c of creators) {
      if (c.slug === a.slug || c.slug === b.slug || c.slug < bSlug!) continue; // each trio once
      const ac = fitOf(a, c);
      const bc = fitOf(b, c);
      if (!ac || !bc || ac.score < input.minScore || bc.score < input.minScore) continue;
      const newField = c.specialties.some((slug) => !a.specialties.includes(slug) && !b.specialties.includes(slug));
      if (!newField) continue;
      const scores = [fit.score, ac.score, bc.score];
      // A trio is as strong as its pairs on average, less a little for the extra coordination.
      const score = Math.round(scores.reduce((sum, value) => sum + value, 0) / 3) - 2;
      if (score < input.minScore) continue;
      groups.push({
        members: [a, b, c],
        score,
        pairScores: scores,
        reasons: [...new Set([...fit.reasons.slice(0, 3), `${c.displayName} adds ${specialtyLabel(c.specialties[0] ?? "")}`])],
      });
    }
  }
  return groups.sort((x, y) => y.score - x.score || x.members.length - y.members.length);
}

/**
 * Best groups first, never re-suggesting a known group, and keeping each influencer within their open
 * suggestion limit (counting what they already have open).
 */
export function selectGroups(
  groups: readonly CandidateGroup[],
  input: {
    maxPerInfluencer: number;
    openCounts: Map<string, number>;
    known: Set<string>;
    /** Each influencer's plan row for open suggestions. The lower of this and the admin setting applies. */
    planMax?: Map<string, number>;
  },
) {
  const counts = new Map(input.openCounts);
  const picked: CandidateGroup[] = [];
  const cap = (slug: string) => Math.min(input.maxPerInfluencer, input.planMax?.get(slug) ?? input.maxPerInfluencer);
  for (const group of groups) {
    const slugs = group.members.map((member) => member.slug);
    if (input.known.has(groupKey(slugs))) continue;
    if (slugs.some((slug) => (counts.get(slug) ?? 0) >= cap(slug))) continue;
    for (const slug of slugs) counts.set(slug, (counts.get(slug) ?? 0) + 1);
    picked.push(group);
  }
  return picked;
}

/** Status once members have answered. Any "not now" closes it; everyone "interested" connects it. */
export function groupStatusAfterResponses(responses: (string | null | undefined)[]) {
  if (responses.some((value) => value === "not_now")) return "declined" as const;
  if (responses.length > 0 && responses.every((value) => value === "interested")) return "connected" as const;
  return "notified" as const;
}

export type OpportunityReport = {
  summary: string;
  combinedAudience: number;
  /** Share of the combined audience each member brings, in percent. */
  audienceShares: Record<string, number>;
  audienceOverlap: string;
  contentIdeas: string[];
  industries: string[];
  brandTypes: string[];
  /** Estimated range for one joint brand deal, in whole currency units. */
  earningRange: { low: number; high: number; currency: string; basis: string };
  memberBenefits: Record<string, string[]>;
  whyCollaborate: string[];
  risks: string[];
  source: "rules" | "provider";
};

const INDUSTRY_BY_KEYWORD: [RegExp, string, string][] = [
  [/beauty|skin|hair|makeup/i, "Beauty and personal care", "skincare and haircare brands, salons"],
  [/fitness|gym|wellness|yoga|health/i, "Health and wellness", "sportswear, supplements, gyms"],
  [/food|cook|chef|restaurant|nutrition/i, "Food and drink", "restaurants, grocery and drink brands"],
  [/travel|tour|hotel/i, "Travel and hospitality", "hotels, airlines, tourism boards"],
  [/tech|gadget|smart|gaming/i, "Technology", "consumer electronics, apps, telecoms"],
  [/fashion|style|apparel/i, "Fashion and retail", "clothing, footwear and retail brands"],
  [/home|interior|design|decor/i, "Home and living", "furniture, decor and home-improvement brands"],
  [/finance|money|business|entrepreneur/i, "Finance and business", "banks, fintech, business services"],
  [/music|art|creative|photo/i, "Arts and entertainment", "events, streaming and creative tools"],
  [/parent|family|kids/i, "Family", "baby, education and family brands"],
];

/** Typical brand-deal value per 1,000 followers, before the group bonus; a conservative public benchmark. */
const PER_THOUSAND = { low: 5, high: 15 };

function first(name: string) {
  return name.split(" ")[0] || name;
}

/** The rules report: facts from the profiles, conservative estimates, no invented numbers. */
export function opportunityReport(members: GroupMember[], currency = "USD"): OpportunityReport {
  const audiences = members.map((member) => audienceOf(member));
  const combined = audiences.reduce((sum, value) => sum + value, 0);
  const shares: Record<string, number> = {};
  members.forEach((member, index) => {
    shares[member.slug] = combined > 0 ? Math.round((audiences[index]! / combined) * 100) : Math.round(100 / members.length);
  });
  const text = members.map((member) => `${member.specialties.join(" ")} ${member.title} ${member.bio} ${member.offer ?? ""}`).join(" ");
  const industries = INDUSTRY_BY_KEYWORD.filter(([pattern]) => pattern.test(text));
  const fields = members.map((member) => specialtyLabel(member.specialties[0] ?? "") || member.title);
  const sameCountry = new Set(members.map((member) => country(member))).size === 1;
  const sharedPlatforms = members[0]!.socials
    .map((social) => social.platform)
    .filter((platform) => members.every((member) => member.socials.some((social) => social.platform === platform)));
  // A joint post reaches each audience; overlap is assumed modest when fields differ.
  const groupBonus = members.length === 3 ? 1.35 : 1.2;
  const low = Math.round((combined / 1000) * PER_THOUSAND.low * groupBonus);
  const high = Math.round((combined / 1000) * PER_THOUSAND.high * groupBonus);
  const memberBenefits: Record<string, string[]> = {};
  for (const member of members) {
    const others = members.filter((other) => other.slug !== member.slug);
    const reachGain = others.reduce((sum, other) => sum + audienceOf(other), 0);
    memberBenefits[member.slug] = [
      `Reach ${reachGain.toLocaleString("en-US")} people who follow ${others.map((other) => first(other.displayName)).join(" and ")}.`,
      `Add ${others.map((other) => specialtyLabel(other.specialties[0] ?? "") || other.title).join(" and ")} to what you can offer brands.`,
      "A finished joint project for your showcase, which businesses can hire the group for.",
    ];
  }
  return {
    summary: `${members.map((member) => first(member.displayName)).join(", ").replace(/, ([^,]*)$/, " and $1")} combine ${fields.join(", ")} for a joint audience of about ${combined.toLocaleString("en-US")}.`,
    combinedAudience: combined,
    audienceShares: shares,
    audienceOverlap: sameCountry
      ? "Same country: audiences likely overlap partly; joint content reaches new followers in the same market."
      : "Different countries with a shared language: little overlap, so each member reaches mostly new followers.",
    contentIdeas: [
      `A joint series where each of you leads an episode in your own field (${fields.join(", ")}).`,
      sharedPlatforms.length ? `A live or collab post on ${sharedPlatforms[0]!.toLowerCase()}, published on every member's account.` : "A cross-posted piece, published on every member's account.",
      "A challenge or giveaway that asks each audience to follow the others.",
    ],
    industries: industries.map(([, name]) => name).slice(0, 4),
    brandTypes: industries.map(([, , brands]) => brands).slice(0, 4),
    earningRange: {
      low,
      high,
      currency,
      basis: `About ${PER_THOUSAND.low}–${PER_THOUSAND.high} ${currency} per 1,000 combined followers for one sponsored joint project, plus ${Math.round((groupBonus - 1) * 100)}% for a group package. An estimate, not an offer.`,
    },
    memberBenefits,
    whyCollaborate: [
      "Brands pay more for one package that reaches several audiences than for separate posts.",
      "Each of you gains followers from audiences you do not reach today.",
      "A finished collaboration becomes a showcase that businesses can book again.",
    ],
    risks: [
      "Agree who does what and when before you start; the contract sets it out.",
      sameCountry ? "Some followers may overlap, so reach can be lower than the total." : "Time zones can slow joint work.",
    ],
    source: "rules",
  };
}

/**
 * Keep only what a provider's report may add: text fields stay text, numbers come from the rules (the
 * provider cannot invent audience sizes or earnings), and members are the group's own.
 */
export function mergeProviderReport(rules: OpportunityReport, provider: unknown, slugs: string[]): OpportunityReport {
  if (!provider || typeof provider !== "object") return rules;
  const row = provider as Record<string, unknown>;
  const list = (value: unknown, fallback: string[]) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim().slice(0, 300)).slice(0, 6) : fallback;
  const benefits: Record<string, string[]> = { ...rules.memberBenefits };
  if (row.memberBenefits && typeof row.memberBenefits === "object") {
    for (const slug of slugs) {
      const value = (row.memberBenefits as Record<string, unknown>)[slug];
      const items = list(value, []);
      if (items.length) benefits[slug] = items;
    }
  }
  const summary = typeof row.summary === "string" && row.summary.trim() ? row.summary.trim().slice(0, 600) : rules.summary;
  return {
    ...rules,
    summary,
    contentIdeas: list(row.contentIdeas, rules.contentIdeas),
    industries: list(row.industries, rules.industries),
    brandTypes: list(row.brandTypes, rules.brandTypes),
    whyCollaborate: list(row.whyCollaborate, rules.whyCollaborate),
    risks: list(row.risks, rules.risks),
    memberBenefits: benefits,
    source: "provider",
  };
}

/* ------------------------------------------------------------------------------------------------
 * Business ↔ influencer fit. Added beside the influencer rules above, which it does not change: the
 * same signals (fields of play, place and language, platforms, audience size) read from a business's
 * side, plus whether the influencer's likely fee fits the business's budget. Used by the marketing
 * collaboration pages; the AI ranking for a business goes through matchCreatorsForBrief, as in the app.
 * ---------------------------------------------------------------------------------------------- */

export type BusinessPartner = {
  slug: string;
  displayName: string;
  title: string;
  bio: string;
  specialties: string[];
  locationCity: string;
  locationCountry: string;
  languages: string[];
  /** Platforms the business wants content on. Empty means any. */
  platforms: SeedSocial["platform"][];
  /** Typical budget for one collaboration, in whole currency units. 0 and 0 means not given. */
  budget: { low: number; high: number; currency: string };
  need?: string;
};

export type BusinessFit = {
  score: number;
  factors: { category: number; audience: number; platform: number; budget: number };
  /** The influencer's likely fee for one sponsored post, from the same benchmark as the group report. */
  estimatedFee: { low: number; high: number; currency: string };
  reasons: string[];
};

function parentSpecialty(slug: string) {
  for (const parent of SPECIALTY_TAXONOMY) {
    if (parent.slug === slug || parent.children?.some((child) => child.slug === slug)) return parent.slug;
  }
  return slug;
}

/** Likely fee for one sponsored post: the group report's per-1,000 benchmark, without the group bonus. */
export function estimatedPostFee(creator: GroupMember, currency = "USD") {
  const audience = audienceOf(creator);
  return {
    low: Math.round((audience / 1000) * PER_THOUSAND.low),
    high: Math.round((audience / 1000) * PER_THOUSAND.high),
    currency,
  };
}

/**
 * How well an influencer fits a business, 0–100. Unlike two influencers, the same field is the best
 * case here (a skincare brand wants a skincare creator), and a related or complementary field is next.
 * Null when they cannot work together: no shared country and no shared language.
 */
export function businessFit(business: BusinessPartner, creator: GroupMember): BusinessFit | null {
  if (business.slug === creator.slug || !creator.openToCollab) return null;
  if (!canWorkTogether(business as unknown as GroupMember, creator)) return null;
  const exact = business.specialties.filter((slug) => creator.specialties.includes(slug));
  const businessParents = new Set(business.specialties.map(parentSpecialty));
  const related = creator.specialties.filter((slug) => !exact.includes(slug) && businessParents.has(parentSpecialty(slug)));
  const complementary = complementaryHits(business.specialties, creator.specialties);
  const category = exact.length ? 100 : related.length ? 80 : complementary.length ? 55 : 0;
  if (category === 0) return null;
  const sameCountry = country(business as unknown as GroupMember) === country(creator);
  const sameCity = sameCountry && Boolean(business.locationCity) && business.locationCity.toLowerCase() === creator.locationCity.toLowerCase();
  const sharedLanguage = [...languages(creator)].some((value) => languages(business as unknown as GroupMember).has(value));
  const audience = Math.min(100, (sameCity ? 60 : sameCountry ? 45 : 0) + (sharedLanguage ? 40 : 0));
  const wanted = business.platforms;
  const onWanted = wanted.length ? creator.socials.filter((social) => wanted.includes(social.platform)).length : 0;
  const platform = wanted.length ? Math.round((Math.min(onWanted, wanted.length) / wanted.length) * 100) : creator.socials.length ? 60 : 0;
  const fee = estimatedPostFee(creator, business.budget.currency || "USD");
  let budget = 60; // budget not given: neutral
  if (business.budget.high > 0) {
    if (fee.low <= business.budget.high && fee.high >= business.budget.low) budget = 100;
    else if (fee.low > business.budget.high) budget = Math.max(0, Math.round(100 - ((fee.low - business.budget.high) / Math.max(1, business.budget.high)) * 100));
    else budget = Math.max(30, Math.round(100 - ((business.budget.low - fee.high) / Math.max(1, business.budget.low)) * 70));
  }
  const score = Math.round(category * 0.4 + audience * 0.25 + budget * 0.2 + platform * 0.15);
  const reasons: string[] = [];
  if (exact.length) reasons.push(`Same field: ${specialtyLabel(exact[0]!)}`);
  else if (related.length) reasons.push(`Related field: ${specialtyLabel(related[0]!)}`);
  else reasons.push(`Complementary fields: ${complementary[0]}`);
  if (sameCity) reasons.push(`Same city: ${creator.locationCity}`);
  else if (sameCountry) reasons.push(`Same country: ${creator.locationCountry}`);
  else if (sharedLanguage) reasons.push("Shared language for the campaign");
  if (wanted.length && onWanted) reasons.push(`On ${creator.socials.filter((social) => wanted.includes(social.platform)).map((social) => platformLabel(social.platform)).join(", ")}`);
  if (business.budget.high > 0 && budget === 100) reasons.push("Likely fee fits the budget");
  return { score, factors: { category, audience, platform, budget }, estimatedFee: fee, reasons };
}

function platformLabel(platform: string) {
  return platform === "X" ? "X" : platform.charAt(0) + platform.slice(1).toLowerCase();
}

/** Influencers for a business, best first, at or above minScore. */
export function rankCreatorsForBusiness(business: BusinessPartner, creators: readonly GroupMember[], minScore = 0) {
  return creators
    .map((creator) => ({ creator, fit: businessFit(business, creator) }))
    .filter((row): row is { creator: GroupMember; fit: BusinessFit } => Boolean(row.fit && row.fit.score >= minScore))
    .sort((a, b) => b.fit.score - a.fit.score || a.creator.slug.localeCompare(b.creator.slug));
}
