/**
 * The global collaboration page (/global-collab): a visitor's home country plus one or two target
 * countries become one cross-border concept, with one demo partner per target country chosen by the
 * main pairing engine (possibleCollaborations, crossCountry). Pure: no database.
 */
import { resolveCountry } from "@/lib/countries";
import { possibleCollaborations, type DemoProfile, type MarketingVisitor, type PossiblePartner } from "@/lib/marketing/demo";
import { SPECIALTY_TAXONOMY, specialtyLabel } from "@/lib/seed-data";

export const MAX_CONCEPTS_PER_IP_HOUR = 20;

export const CONCEPT_LANGUAGES = ["English", "French", "Spanish", "Portuguese", "German", "Arabic", "Swahili", "Yoruba", "Twi", "Zulu"] as const;

export const CONTENT_FORMATS = [
  ["short_video", "Short videos"],
  ["long_video", "Long videos"],
  ["photo", "Photo posts"],
  ["live", "Live streams"],
  ["stories", "Stories"],
] as const;
export type ContentFormat = (typeof CONTENT_FORMATS)[number][0];

export type ConceptInput = {
  /** ISO codes. */
  homeCountry: string;
  targetCountries: string[];
  specialty: string;
  language: string;
  format: ContentFormat;
};

function countryCode(value: unknown) {
  return resolveCountry(String(value ?? "").trim())?.code ?? "";
}

/**
 * Home country plus one or two distinct target countries. A target that repeats the home country or
 * the other target is refused with a plain message.
 */
export function parseConceptInput(raw: Record<string, unknown>, knownSlugs?: readonly string[]): { ok: true; value: ConceptInput } | { ok: false; message: string } {
  const homeCountry = countryCode(raw.homeCountry);
  if (!homeCountry) return { ok: false, message: "Choose your home country." };
  const picked = [raw.target1, raw.target2].map((value) => String(value ?? "").trim()).filter(Boolean);
  const targets = picked.map(countryCode);
  if (!targets.length || targets.some((code) => !code)) return { ok: false, message: "Choose one or two target countries." };
  if (targets.includes(homeCountry)) return { ok: false, message: "Target countries must be different from your home country." };
  if (new Set(targets).size !== targets.length) return { ok: false, message: "Choose two different target countries." };
  const specialty = String(raw.specialty ?? "").trim();
  if (!(knownSlugs ? knownSlugs.includes(specialty) : SPECIALTY_TAXONOMY.some((row) => row.slug === specialty))) return { ok: false, message: "Choose your specialty." };
  const language = String(raw.language ?? "").trim();
  if (!(CONCEPT_LANGUAGES as readonly string[]).includes(language)) return { ok: false, message: "Choose a working language." };
  const format = String(raw.format ?? "").trim();
  if (!CONTENT_FORMATS.some(([value]) => value === format)) return { ok: false, message: "Choose a content format." };
  return { ok: true, value: { homeCountry, targetCountries: targets, specialty, language, format: format as ContentFormat } };
}

export function countryLabel(code: string) {
  return resolveCountry(code)?.name ?? code;
}

export function formatLabel(format: string) {
  return CONTENT_FORMATS.find(([value]) => value === format)?.[1] ?? format;
}

/** The visitor as the engine sees them: an influencer in the home country who works in the chosen language. */
export function conceptVisitor(key: string, input: ConceptInput, displayName = "You"): MarketingVisitor {
  return {
    key,
    kind: "influencer",
    displayName,
    specialties: [input.specialty],
    country: input.homeCountry,
    languages: [input.language],
    socials: [{ platform: "INSTAGRAM", followers: 0 }],
  };
}

export type ConceptRole = {
  country: string;
  countryName: string;
  /** The top partner the engine found in this country, or null when the role is still open. */
  partner: PossiblePartner | null;
};

export type ConceptPlan = {
  title: string;
  summary: string;
  roles: ConceptRole[];
  business: PossiblePartner | null;
  deliverables: string[];
  timeline: string;
};

const FORMAT_DELIVERABLES: Record<ContentFormat, (n: number) => string[]> = {
  short_video: (n) => [`${n} short videos, one filmed in each country`, "1 joint reel stitched from every city", "Cross-posted on every account"],
  long_video: (n) => [`1 long video with a segment from each of the ${n} countries`, "1 short teaser per creator", "Cross-posted on every account"],
  photo: (n) => [`${n} photo carousels, one per country`, "1 shared caption theme", "Stories linking to each other's posts"],
  live: (n) => ["1 live session with every creator joining from home", `${n} recap clips`, "Shared on every account"],
  stories: (n) => [`${n} days of story takeovers, one per creator`, "1 highlight saved on every account", "A shared sticker or hashtag"],
};

/** Example titles by field; "One dish, three cities" is the board's food example. */
function conceptTitle(specialty: string, places: number) {
  const count = places === 2 ? "two" : "three";
  const parent = SPECIALTY_TAXONOMY.find((row) => row.slug === specialty || row.children?.some((child) => child.slug === specialty))?.slug ?? specialty;
  const byField: Record<string, string> = {
    food: `One dish, ${count} cities`,
    beauty: `One look, ${count} countries`,
    fashion: `One outfit, ${count} cities`,
    travel: `${count === "two" ? "Two" : "Three"} cities, one weekend`,
    fitness: `One workout, ${count} cities`,
    music: `One beat, ${count} countries`,
    hair: `One style, ${count} cities`,
  };
  return byField[parent] ?? `One ${specialtyLabel(specialty).toLowerCase()} story, ${count} countries`;
}

/**
 * The plan: for each target country the best demo influencer there (main engine, cross-country), plus
 * one demo business from a target country when one fits. A country with no fitting partner stays open.
 */
export function conceptPlan(visitor: MarketingVisitor, input: ConceptInput, demos: readonly DemoProfile[], partnerIds: string[] = []): ConceptPlan {
  const used = new Set<string>();
  const roles: ConceptRole[] = input.targetCountries.map((country) => {
    const local = demos.filter((demo) => resolveCountry(demo.country)?.code === country);
    const found = possibleCollaborations(visitor, local, { limit: 20, crossCountry: true });
    const ranked = [...found.influencers].sort((a, b) => Number(partnerIds.includes(b.id)) - Number(partnerIds.includes(a.id)));
    const partner = ranked.find((row) => !used.has(row.id)) ?? null;
    if (partner) used.add(partner.id);
    return { country, countryName: countryLabel(country), partner };
  });
  const targetDemos = demos.filter((demo) => input.targetCountries.includes(resolveCountry(demo.country)?.code ?? ""));
  const brands = possibleCollaborations(visitor, targetDemos, { limit: 20, crossCountry: true }).businesses;
  const business = brands.find((row) => partnerIds.includes(row.id)) ?? brands[0] ?? null;
  const places = input.targetCountries.length + 1;
  const names = [countryLabel(input.homeCountry), ...roles.map((role) => role.countryName)];
  return {
    title: conceptTitle(input.specialty, places),
    summary: `A ${specialtyLabel(input.specialty).toLowerCase()} series in ${input.language}, made together by creators in ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}.`,
    roles,
    business,
    deliverables: FORMAT_DELIVERABLES[input.format](places),
    timeline: places === 2 ? "About 3 weeks" : "About 4 weeks",
  };
}

/** Ids to keep, in order, so a reload shows the same partners. */
export function conceptPartnerIds(plan: ConceptPlan) {
  return [...plan.roles.flatMap((role) => (role.partner ? [role.partner.id] : [])), ...(plan.business ? [plan.business.id] : [])];
}
