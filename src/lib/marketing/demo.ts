/**
 * Demo accounts for the marketing collaboration pages: the built-in example set, the illustrated
 * avatars, and the adapter that feeds a visitor and the demos into the main pairing engine
 * (pairFit and businessFit in pairing-groups.ts). Pure functions only, so the rules are easy to test.
 *
 * Demo rows live only in MarketingDemoProfile. They are never members, never get a profile page or a
 * verified mark, carry no badge, and their _demo handles are never linked. Results are shown under
 * "Possible collaborations" and are not saved anywhere.
 */
import { resolveCountry } from "@/lib/countries";
import { businessFit, pairFit, type BusinessFit, type BusinessPartner, type GroupMember, type PairFit } from "@/lib/pairing-groups";
import { complementaryHits } from "@/lib/matching";
import { SPECIALTY_TAXONOMY, specialtyLabel, type SeedSocial } from "@/lib/seed-data";

export const POSSIBLE_COLLABORATIONS_TITLE = "Possible collaborations";
export const POSSIBLE_COLLABORATIONS_LINE = "Examples of the partners you could work with on Influrios.";

export type DemoKind = "influencer" | "business";
export type DemoPlatform = SeedSocial["platform"];
export type DemoSocial = { platform: DemoPlatform; followers: number };

/** The fields a demo profile holds, as stored in MarketingDemoProfile. */
export type DemoProfileInput = {
  kind: DemoKind;
  seedKey: string | null;
  displayName: string;
  handle: string;
  title: string;
  bio: string;
  specialties: string[];
  city: string;
  /** ISO country code. */
  country: string;
  languages: string[];
  socials: DemoSocial[];
  offer: string;
  need: string;
  budgetMin: number;
  budgetMax: number;
  avatarSeed: string;
  imageUrl: string;
};

export type DemoProfile = DemoProfileInput & { id: string; status: string };

/* ---------------------------------------------------------------------------------------------- */
/* The built-in set: 70 influencers and 46 businesses                                             */
/* ---------------------------------------------------------------------------------------------- */

/** 12 fields with the most demand get 4 influencers and 2 businesses each; 22 others get 1 and 1. */
export const CORE_SPECIALTIES = [
  "beauty",
  "fashion",
  "food",
  "fitness",
  "tech",
  "travel",
  "lifestyle",
  "hair",
  "home-interior",
  "finance",
  "gaming",
  "music",
] as const;

export const OTHER_SPECIALTIES = [
  "parenting",
  "comedy",
  "education",
  "sports",
  "automotive",
  "pets",
  "photography",
  "art",
  "business",
  "health",
  "outdoors",
  "sustainability",
  "entertainment",
  "dance",
  "books",
  "diy",
  "weddings",
  "real-estate",
  "luxury",
  "science",
  "spirituality",
  "suppliers",
] as const;

type DemoCountry = { code: string; cities: string[]; languages: string[]; first: string[]; last: string[] };

/** Every demo speaks English, so cross-country pairs can qualify; some add a local language. */
export const DEMO_COUNTRIES: DemoCountry[] = [
  { code: "US", cities: ["New York", "Atlanta", "Los Angeles", "Houston"], languages: ["English", "Spanish"], first: ["Maya", "Jordan", "Tessa", "Marcus", "Alana", "Devon", "Nia", "Caleb", "Rosa"], last: ["Whitfield", "Carver", "Delgado", "Brooks", "Ellison", "Marlow", "Hayes", "Rivera", "Quinlan"] },
  { code: "GB", cities: ["London", "Manchester", "Birmingham"], languages: ["English"], first: ["Imogen", "Theo", "Priya", "Callum", "Freya", "Kwame", "Isla", "Rory", "Zara"], last: ["Ashdown", "Pemberton", "Holloway", "Okonjo", "Fairley", "Thornbury", "Kendall", "Byrne", "Lyle"] },
  { code: "CA", cities: ["Toronto", "Vancouver", "Montreal"], languages: ["English", "French"], first: ["Chloe", "Liam", "Amara", "Noah", "Elodie", "Malik", "Sienna", "Owen", "Juno"], last: ["Tremblay", "Gagnon", "Mercer", "Lindqvist", "Beaulieu", "Harlow", "Osei", "Fontaine", "Reid"] },
  { code: "NG", cities: ["Lagos", "Abuja", "Port Harcourt"], languages: ["English", "Yoruba"], first: ["Adaeze", "Tobi", "Chidinma", "Femi", "Ifeoma", "Seun", "Halima", "Kelechi", "Bisola"], last: ["Okafor", "Adeyemi", "Nwosu", "Balogun", "Eze", "Afolabi", "Danjuma", "Okoro", "Lawal"] },
  { code: "KE", cities: ["Nairobi", "Mombasa"], languages: ["English", "Swahili"], first: ["Wanjiru", "Otieno", "Achieng", "Kamau", "Njeri", "Baraka", "Zawadi", "Mwangi", "Imani"], last: ["Mutua", "Odhiambo", "Wambui", "Kiprono", "Njoroge", "Chebet", "Kariuki", "Auma", "Ndegwa"] },
  { code: "GH", cities: ["Accra", "Kumasi"], languages: ["English", "Twi"], first: ["Akosua", "Kofi", "Ama", "Yaw", "Efua", "Kwesi", "Abena", "Nana", "Esi"], last: ["Mensah", "Boateng", "Asante", "Owusu", "Amponsah", "Darko", "Appiah", "Frimpong", "Quaye"] },
  { code: "ZA", cities: ["Johannesburg", "Cape Town", "Durban"], languages: ["English", "Zulu"], first: ["Thandi", "Sipho", "Lerato", "Bongani", "Naledi", "Pieter", "Zanele", "Lwazi", "Anika"], last: ["Dlamini", "Nkosi", "Mokoena", "van Wyk", "Khumalo", "Botha", "Mahlangu", "Ndlovu", "Pillay"] },
  { code: "DE", cities: ["Berlin", "Hamburg", "Munich"], languages: ["English", "German"], first: ["Lena", "Jonas", "Mila", "Felix", "Hanna", "Elias", "Clara", "Luca", "Emine"], last: ["Hartmann", "Becker", "Vogel", "Krüger", "Schreiber", "Lorenz", "Yilmaz", "Brandt", "Winter"] },
];

/** A second field that pairs well with the first, so demo influencers make good partners for each other. */
const SECOND_FIELD: Record<string, string> = {
  beauty: "skincare",
  fashion: "lifestyle",
  food: "travel",
  fitness: "nutrition",
  tech: "smart-home",
  travel: "food",
  lifestyle: "home-interior",
  hair: "natural-hair",
  "home-interior": "interior-design",
  finance: "business",
  gaming: "tech",
  music: "dance",
  parenting: "lifestyle",
  comedy: "entertainment",
  education: "books",
  sports: "fitness",
  automotive: "tech",
  pets: "lifestyle",
  photography: "travel",
  art: "photography",
  business: "finance",
  health: "fitness",
  outdoors: "travel",
  sustainability: "lifestyle",
  entertainment: "music",
  dance: "music",
  books: "education",
  diy: "home-interior",
  weddings: "fashion",
  "real-estate": "home-interior",
  luxury: "fashion",
  science: "education",
  spirituality: "health",
  suppliers: "beauty",
};

const TITLE: Record<string, string> = {
  beauty: "Beauty creator",
  fashion: "Fashion and style creator",
  food: "Food creator",
  fitness: "Fitness coach",
  tech: "Tech reviewer",
  travel: "Travel creator",
  lifestyle: "Lifestyle creator",
  hair: "Hair stylist and creator",
  "home-interior": "Home and interior creator",
  finance: "Personal finance creator",
  gaming: "Gaming creator",
  music: "Music creator",
};

/** Business name parts. Invented words only: no real company or brand. */
const BUSINESS_WORDS = ["Amberleaf", "Brightvale", "Cobalt Fern", "Dunmore", "Ember & Oak", "Fairwind", "Goldcrest", "Halcyon", "Ivory Lane", "Juniper Row", "Kestrel", "Lantern Bay", "Marigold", "Northstar Way", "Opaline", "Pebblebrook", "Quill & Co", "Redwood Sun", "Saltmarsh", "Tidewell", "Umberly", "Velvet Moss", "Willowmere", "Yarrowfield"];
const BUSINESS_NOUN: Record<string, string> = {
  beauty: "Beauty",
  fashion: "Apparel",
  food: "Kitchen",
  fitness: "Fitness",
  tech: "Devices",
  travel: "Travel",
  lifestyle: "Living",
  hair: "Hair Care",
  "home-interior": "Home",
  finance: "Money",
  gaming: "Games",
  music: "Sound",
  parenting: "Family",
  comedy: "Comedy Club",
  education: "Learning",
  sports: "Sports",
  automotive: "Motors",
  pets: "Pet Supply",
  photography: "Camera Works",
  art: "Art Supply",
  business: "Business Tools",
  health: "Wellness",
  outdoors: "Outdoor Gear",
  sustainability: "Eco Goods",
  entertainment: "Events",
  dance: "Dance Studio",
  books: "Books",
  diy: "Workshop",
  weddings: "Bridal",
  "real-estate": "Realty",
  luxury: "Atelier",
  science: "Science Kits",
  spirituality: "Mindful Living",
  suppliers: "Wholesale",
};

const PLATFORMS: DemoPlatform[] = ["INSTAGRAM", "TIKTOK", "YOUTUBE"];

/** Small deterministic hash, so the set is the same on every load. */
export function seedNumber(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function handleFor(name: string) {
  return `${name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "")}_demo`.slice(0, 30);
}

function label(slug: string) {
  return specialtyLabel(slug);
}

function influencerRow(specialty: string, countryIndex: number, nth: number, taken: Set<string>): DemoProfileInput {
  const place = DEMO_COUNTRIES[countryIndex % DEMO_COUNTRIES.length]!;
  const seed = seedNumber(`${specialty}:${nth}`);
  let displayName = "";
  for (let step = 0; step < 81; step += 1) {
    const first = place.first[(seed + step) % place.first.length]!;
    const last = place.last[(Math.floor(seed / 7) + step * 2) % place.last.length]!;
    displayName = `${first} ${last}`;
    if (!taken.has(displayName)) break;
  }
  taken.add(displayName);
  const city = place.cities[seed % place.cities.length]!;
  const second = SECOND_FIELD[specialty];
  const main = PLATFORMS[seed % PLATFORMS.length]!;
  const other = PLATFORMS[(seed + 1) % PLATFORMS.length]!;
  // 8k to about 420k followers on the main account, a smaller second account.
  const followers = 8000 + (seed % 412) * 1000;
  const field = label(specialty);
  return {
    kind: "influencer",
    seedKey: `influencer:${specialty}:${nth}`,
    displayName,
    handle: handleFor(displayName),
    title: TITLE[specialty] ?? `${field} creator`,
    bio: `${field} content from ${city}${second ? `, with a love of ${label(second).toLowerCase()}` : ""}. Open to joint projects and brand campaigns.`,
    specialties: second ? [specialty, second] : [specialty],
    city,
    country: place.code,
    languages: place.languages,
    socials: [
      { platform: main, followers },
      { platform: other, followers: Math.round(followers * (0.2 + (seed % 5) / 10)) },
    ],
    offer: `${field} content and an engaged ${city} audience`,
    need: second ? `Partners in ${label(second).toLowerCase()}` : "Partners in related fields",
    budgetMin: 0,
    budgetMax: 0,
    avatarSeed: `${specialty}-${nth}`,
    imageUrl: "",
  };
}

function businessRow(specialty: string, countryIndex: number, nth: number, wordIndex: number): DemoProfileInput {
  const place = DEMO_COUNTRIES[countryIndex % DEMO_COUNTRIES.length]!;
  const seed = seedNumber(`business:${specialty}:${nth}`);
  const displayName = `${BUSINESS_WORDS[wordIndex % BUSINESS_WORDS.length]} ${BUSINESS_NOUN[specialty] ?? label(specialty)}`;
  const city = place.cities[seed % place.cities.length]!;
  const budgetMin = [250, 500, 1000, 2000][seed % 4]!;
  const field = label(specialty).toLowerCase();
  return {
    kind: "business",
    seedKey: `business:${specialty}:${nth}`,
    displayName,
    handle: handleFor(displayName),
    title: `${label(specialty)} brand`,
    bio: `An independent ${field} brand in ${city}, looking for creators to tell its story.`,
    specialties: [specialty],
    city,
    country: place.code,
    languages: place.languages,
    socials: [],
    offer: `Paid campaigns and product for ${field} creators`,
    need: `${label(specialty)} creators for launches and reviews`,
    budgetMin,
    budgetMax: budgetMin * 4,
    avatarSeed: `business-${specialty}-${nth}`,
    imageUrl: "",
  };
}

/** The built-in set, the same on every call: 70 influencers and 46 businesses across 34 fields and 8 countries. */
export function demoSeedSet(): DemoProfileInput[] {
  const rows: DemoProfileInput[] = [];
  const taken = new Set<string>();
  let countryIndex = 0;
  let wordIndex = 0;
  for (const specialty of CORE_SPECIALTIES) {
    for (let nth = 0; nth < 4; nth += 1) rows.push(influencerRow(specialty, countryIndex++, nth, taken));
    for (let nth = 0; nth < 2; nth += 1) rows.push(businessRow(specialty, countryIndex + nth * 3, nth, wordIndex++));
  }
  for (const specialty of OTHER_SPECIALTIES) {
    rows.push(influencerRow(specialty, countryIndex++, 0, taken));
    rows.push(businessRow(specialty, countryIndex + 2, 0, wordIndex++));
  }
  return rows;
}

/**
 * The built-in set as live profiles, with stable ids ("seed-{seedKey}"). Used whenever no admin-managed
 * demo accounts are in use, so Possible collaborations never falls back to a fixed list.
 */
export function builtInDemoProfiles(): DemoProfile[] {
  return demoSeedSet().map((row) => ({ ...row, id: `seed-${row.seedKey}`, status: "active" }));
}

/* ---------------------------------------------------------------------------------------------- */
/* Illustrated avatars, drawn in code (no photos of real people, no brand logos)                  */
/* ---------------------------------------------------------------------------------------------- */

const SKIN = ["#F6D3B3", "#E8B48F", "#C98E62", "#A86B45", "#7A4A2C", "#5A3520"];
const HAIR = ["#1F1A17", "#3B2A20", "#6B4226", "#A0522D", "#D9B26F", "#2E2E3A"];
const BACKGROUND = ["#EDE7FF", "#FFE9D6", "#DFF5EC", "#E3EEFF", "#FFE3EC", "#FFF4CC", "#E6F7FB", "#F1E8FF"];
const BRAND = ["#5B3FD9", "#E0663D", "#13836A", "#2F64D8", "#C2366B", "#A07A00", "#0E7C91", "#7A4CC2"];

/** An SVG avatar. Influencers get an illustrated face; businesses get a monogram tile. */
export function demoAvatarSvg(input: { kind: DemoKind; seed: string; name: string }) {
  const n = seedNumber(input.seed || input.name);
  const bg = BACKGROUND[n % BACKGROUND.length]!;
  if (input.kind === "business") {
    const color = BRAND[n % BRAND.length]!;
    const letters = input.name
      .split(/\s+/)
      .filter((word) => /^[A-Za-z]/.test(word))
      .slice(0, 2)
      .map((word) => word[0]!.toUpperCase())
      .join("");
    const shape =
      n % 3 === 0
        ? `<circle cx="64" cy="64" r="40" fill="${color}"/>`
        : n % 3 === 1
          ? `<rect x="24" y="24" width="80" height="80" rx="22" fill="${color}"/>`
          : `<path d="M64 20 L104 64 L64 108 L24 64 Z" fill="${color}"/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="${bg}"/>${shape}<text x="64" y="76" text-anchor="middle" font-family="Arial, sans-serif" font-size="32" font-weight="700" fill="#fff">${letters}</text></svg>`;
  }
  const skin = SKIN[n % SKIN.length]!;
  const hair = HAIR[Math.floor(n / 7) % HAIR.length]!;
  const shirt = BRAND[Math.floor(n / 11) % BRAND.length]!;
  const style = Math.floor(n / 13) % 4;
  const hairShape = [
    `<path d="M34 58 Q34 26 64 26 Q94 26 94 58 L94 50 Q88 36 64 36 Q40 36 34 50 Z" fill="${hair}"/>`,
    `<path d="M30 70 Q28 24 64 24 Q100 24 98 70 Q96 96 92 104 L88 60 Q80 38 64 38 Q48 38 40 60 L36 104 Q32 96 30 70 Z" fill="${hair}"/>`,
    `<circle cx="64" cy="34" r="30" fill="${hair}"/><circle cx="40" cy="46" r="16" fill="${hair}"/><circle cx="88" cy="46" r="16" fill="${hair}"/>`,
    `<path d="M36 54 Q36 30 64 30 Q92 30 92 54 Q80 42 64 44 Q48 42 36 54 Z" fill="${hair}"/><circle cx="64" cy="22" r="12" fill="${hair}"/>`,
  ][style]!;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="${bg}"/><path d="M22 128 Q24 96 64 94 Q104 96 106 128 Z" fill="${shirt}"/><rect x="56" y="78" width="16" height="18" rx="6" fill="${skin}"/>${style === 1 ? hairShape : ""}<ellipse cx="64" cy="62" rx="26" ry="29" fill="${skin}"/>${style === 1 ? "" : hairShape}<circle cx="54" cy="64" r="3" fill="#2A211C"/><circle cx="74" cy="64" r="3" fill="#2A211C"/><path d="M56 76 Q64 82 72 76" stroke="#2A211C" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>`;
}

export function demoAvatarDataUri(input: { kind: DemoKind; seed: string; name: string }) {
  return `data:image/svg+xml;utf8,${encodeURIComponent(demoAvatarSvg(input))}`;
}

/** The image shown for a demo: an admin-set image, else the illustrated avatar. */
export function demoImage(profile: Pick<DemoProfileInput, "kind" | "avatarSeed" | "displayName" | "imageUrl">) {
  return profile.imageUrl.trim() || demoAvatarDataUri({ kind: profile.kind, seed: profile.avatarSeed, name: profile.displayName });
}

/* ---------------------------------------------------------------------------------------------- */
/* Admin form parsing                                                                             */
/* ---------------------------------------------------------------------------------------------- */

const PLATFORM_SET = new Set<DemoPlatform>(["INSTAGRAM", "TIKTOK", "YOUTUBE", "X", "FACEBOOK", "WEBSITE"]);

function list(raw: unknown) {
  return String(raw ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

/** Reads the admin form. Handles always end in _demo, so a demo is never mistaken for a real account. */
export function parseDemoForm(raw: Record<string, unknown>): { ok: true; values: Omit<DemoProfileInput, "seedKey"> } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const kind = raw.kind === "business" ? "business" : raw.kind === "influencer" ? "influencer" : null;
  if (!kind) problems.push("Choose influencer or business.");
  const displayName = String(raw.displayName ?? "").trim().slice(0, 80);
  if (displayName.length < 2) problems.push("Add a name.");
  const country = resolveCountry(String(raw.country ?? ""));
  if (!country) problems.push("Choose a country.");
  const specialties = list(raw.specialties).map((value) => value.toLowerCase()).slice(0, 4);
  if (!specialties.length) problems.push("Add at least one field (specialty slug).");
  const baseHandle = String(raw.handle ?? "").trim().toLowerCase().replace(/^@/, "").replace(/[^a-z0-9_.]/g, "") || handleFor(displayName).replace(/_demo$/, "");
  const handle = baseHandle.endsWith("_demo") ? baseHandle.slice(0, 30) : `${baseHandle.slice(0, 25)}_demo`;
  const socials: DemoSocial[] = [];
  for (const entry of list(raw.socials)) {
    const [platformRaw, followersRaw] = entry.split(":").map((value) => value.trim());
    const platform = (platformRaw ?? "").toUpperCase() as DemoPlatform;
    const followers = Number(followersRaw);
    if (!PLATFORM_SET.has(platform) || !Number.isInteger(followers) || followers < 0 || followers > 500_000_000) {
      problems.push(`Social "${entry}" should look like INSTAGRAM:25000.`);
      continue;
    }
    socials.push({ platform, followers });
  }
  if (kind === "influencer" && !socials.length) problems.push("Add at least one social, like INSTAGRAM:25000.");
  const budgetMin = Math.max(0, Math.floor(Number(raw.budgetMin ?? 0)) || 0);
  const budgetMax = Math.max(0, Math.floor(Number(raw.budgetMax ?? 0)) || 0);
  if (budgetMax && budgetMax < budgetMin) problems.push("The top of the budget is below the bottom.");
  const imageUrl = String(raw.imageUrl ?? "").trim();
  if (imageUrl && !/^(https:\/\/|\/)[^\s"'<>]+$/.test(imageUrl)) problems.push("The image must be an https address or a site path.");
  if (problems.length || !kind || !country) return { ok: false, problems };
  const languages = list(raw.languages).slice(0, 5);
  return {
    ok: true,
    values: {
      kind,
      displayName,
      handle,
      title: String(raw.title ?? "").trim().slice(0, 80),
      bio: String(raw.bio ?? "").trim().slice(0, 400),
      specialties,
      city: String(raw.city ?? "").trim().slice(0, 60),
      country: country.code,
      languages: languages.length ? languages : ["English"],
      socials: kind === "business" ? [] : socials,
      offer: String(raw.offer ?? "").trim().slice(0, 200),
      need: String(raw.need ?? "").trim().slice(0, 200),
      budgetMin: kind === "business" ? budgetMin : 0,
      budgetMax: kind === "business" ? budgetMax : 0,
      avatarSeed: String(raw.avatarSeed ?? "").trim().slice(0, 60) || handle,
      imageUrl,
    },
  };
}

/* ---------------------------------------------------------------------------------------------- */
/* Adapter: visitor and demos into the main pairing engine                                         */
/* ---------------------------------------------------------------------------------------------- */

/** What a visitor gives on a collaboration page: a handle or email, and a field. */
export type MarketingVisitor = {
  key: string;
  kind: DemoKind;
  displayName: string;
  specialties: string[];
  city?: string;
  /** ISO code or country name. */
  country?: string;
  languages?: string[];
  /** Influencer: the platform of the handle they gave, with followers when known. */
  socials?: DemoSocial[];
  /** Business: platforms wanted and budget for one collaboration. */
  platforms?: DemoPlatform[];
  budgetMin?: number;
  budgetMax?: number;
};

function countryName(value: string | undefined) {
  return resolveCountry(value ?? "")?.name ?? (value ?? "").trim();
}

function seedSocials(socials: DemoSocial[], handle: string): SeedSocial[] {
  // Demo handles are never linked: the url is left blank on purpose.
  return socials.map((social) => ({ platform: social.platform, handle, url: "", followers: social.followers }));
}

/** A visitor as the pairing engine's member shape. Languages default to English when not given. */
export function visitorAsMember(visitor: MarketingVisitor): GroupMember {
  return {
    slug: `visitor:${visitor.key}`,
    displayName: visitor.displayName || "You",
    title: visitor.specialties[0] ? `${specialtyLabel(visitor.specialties[0])} creator` : "Creator",
    bio: "",
    locationCity: visitor.city ?? "",
    locationCountry: countryName(visitor.country),
    languages: visitor.languages?.length ? visitor.languages : ["English"],
    avatarColor: "",
    image: "",
    badge: "",
    statusLabel: "",
    planTier: "STARTER",
    specialties: visitor.specialties,
    socials: seedSocials(visitor.socials ?? [], ""),
    openToCollab: true,
  };
}

/** A demo influencer (or a demo business's side, for its fields and place) as the engine's member shape. */
export function demoAsMember(demo: DemoProfile): GroupMember {
  return {
    slug: `demo:${demo.id}`,
    displayName: demo.displayName,
    title: demo.title,
    bio: demo.bio,
    locationCity: demo.city,
    locationCountry: countryName(demo.country),
    languages: demo.languages.length ? demo.languages : ["English"],
    avatarColor: "",
    image: demoImage(demo),
    badge: "",
    statusLabel: "",
    planTier: "STARTER",
    specialties: demo.specialties,
    socials: seedSocials(demo.socials, demo.handle),
    openToCollab: true,
    offer: demo.offer,
    need: demo.need,
  };
}

export function demoAsBusiness(demo: DemoProfile): BusinessPartner {
  return {
    slug: `demo:${demo.id}`,
    displayName: demo.displayName,
    title: demo.title,
    bio: demo.bio,
    specialties: demo.specialties,
    locationCity: demo.city,
    locationCountry: countryName(demo.country),
    languages: demo.languages.length ? demo.languages : ["English"],
    platforms: [],
    budget: { low: demo.budgetMin, high: demo.budgetMax, currency: "USD" },
    need: demo.need,
  };
}

export function visitorAsBusiness(visitor: MarketingVisitor): BusinessPartner {
  return {
    slug: `visitor:${visitor.key}`,
    displayName: visitor.displayName || "Your business",
    title: "",
    bio: "",
    specialties: visitor.specialties,
    locationCity: visitor.city ?? "",
    locationCountry: countryName(visitor.country),
    languages: visitor.languages?.length ? visitor.languages : ["English"],
    platforms: visitor.platforms ?? [],
    budget: { low: visitor.budgetMin ?? 0, high: visitor.budgetMax ?? 0, currency: "USD" },
  };
}

/** One card in "Possible collaborations". No link, no badge, no verified mark. */
export type PossiblePartner = {
  id: string;
  kind: DemoKind;
  displayName: string;
  handle: string;
  title: string;
  field: string;
  place: string;
  image: string;
  followers: number;
  score: number;
  reasons: string[];
  /** Business partners: likely fee or budget range, in USD. */
  money?: { low: number; high: number; currency: string; label: string };
};

export type PossibleCollaborations = {
  title: typeof POSSIBLE_COLLABORATIONS_TITLE;
  line: typeof POSSIBLE_COLLABORATIONS_LINE;
  influencers: PossiblePartner[];
  businesses: PossiblePartner[];
};

function partnerView(demo: DemoProfile, score: number, reasons: string[], money?: PossiblePartner["money"]): PossiblePartner {
  return {
    id: demo.id,
    kind: demo.kind,
    displayName: demo.displayName,
    handle: `@${demo.handle}`,
    title: demo.title,
    field: specialtyLabel(demo.specialties[0] ?? ""),
    place: [demo.city, countryName(demo.country)].filter(Boolean).join(", "),
    image: demoImage(demo),
    followers: demo.socials.reduce((sum, social) => sum + social.followers, 0),
    score,
    reasons: reasons.slice(0, 3),
    ...(money ? { money } : {}),
  };
}

function parentOf(slug: string) {
  for (const parent of SPECIALTY_TAXONOMY) {
    if (parent.slug === slug || parent.children?.some((child) => child.slug === slug)) return parent.slug;
  }
  return slug;
}

/**
 * Whether a demo works in or next to the visitor's field: the same field or family, a complementary
 * field in the main matching rules, or the field the set pairs it with. Used only to put relevant
 * partners first; the score itself is the engine's.
 */
export function relatesToFields(fields: string[], demo: Pick<DemoProfile, "specialties">) {
  const mine = new Set(fields.flatMap((slug) => [slug, parentOf(slug), SECOND_FIELD[parentOf(slug)] ?? ""]).filter(Boolean));
  return demo.specialties.some((slug) => mine.has(slug) || mine.has(parentOf(slug)) || fields.includes(SECOND_FIELD[parentOf(slug)] ?? "")) || complementaryHits(fields, demo.specialties).length > 0;
}

/** Related partners first, then by score; spread across countries so one market does not fill the list. */
function pickVaried<T extends { demo: DemoProfile; score: number }>(rows: T[], limit: number, fields: string[] = []) {
  // The visitor's main field first, then the same field family, then fields next to it, then the rest.
  const families = new Set(fields.map(parentOf));
  const related = (row: T) =>
    !fields.length
      ? 0
      : row.demo.specialties[0] === fields[0]
        ? 3
        : row.demo.specialties.some((slug) => fields.includes(slug) || families.has(parentOf(slug)))
          ? 2
          : relatesToFields(fields, row.demo)
            ? 1
            : 0;
  const sorted = [...rows].sort((a, b) => related(b) - related(a) || b.score - a.score || a.demo.displayName.localeCompare(b.demo.displayName));
  const picked: T[] = [];
  const perCountry = new Map<string, number>();
  for (const row of sorted) {
    if (picked.length >= limit) break;
    const count = perCountry.get(row.demo.country) ?? 0;
    if (count >= 2) continue;
    perCountry.set(row.demo.country, count + 1);
    picked.push(row);
  }
  for (const row of sorted) {
    if (picked.length >= limit) break;
    if (!picked.includes(row)) picked.push(row);
  }
  return picked;
}

/**
 * Possible collaborations for a visitor, scored by the main pairing engine:
 *   - influencer visitor: demo influencers via pairFit (the same rules as member pairings) and demo
 *     businesses via businessFit;
 *   - business visitor: demo influencers via businessFit;
 *   - global page: crossCountry keeps only partners in another country.
 * Only active demos are used. Nothing is saved.
 */
export function possibleCollaborations(
  visitor: MarketingVisitor,
  demos: readonly DemoProfile[],
  options: { limit?: number; crossCountry?: boolean; minScore?: number } = {},
): PossibleCollaborations {
  const limit = options.limit ?? 6;
  const minScore = options.minScore ?? 0;
  const active = demos.filter((demo) => demo.status === "active");
  const visitorCountry = countryName(visitor.country).toLowerCase();
  const allowed = (demo: DemoProfile) => !options.crossCountry || !visitorCountry || countryName(demo.country).toLowerCase() !== visitorCountry;
  const influencerDemos = active.filter((demo) => demo.kind === "influencer" && allowed(demo));
  const businessDemos = active.filter((demo) => demo.kind === "business" && allowed(demo));
  const result: PossibleCollaborations = { title: POSSIBLE_COLLABORATIONS_TITLE, line: POSSIBLE_COLLABORATIONS_LINE, influencers: [], businesses: [] };
  if (visitor.kind === "influencer") {
    const me = visitorAsMember(visitor);
    const people = influencerDemos
      .map((demo) => ({ demo, fit: pairFit(me, demoAsMember(demo)) }))
      .filter((row): row is { demo: DemoProfile; fit: PairFit } => Boolean(row.fit && row.fit.score >= minScore))
      .map((row) => ({ ...row, score: row.fit.score }));
    result.influencers = pickVaried(people, limit, visitor.specialties).map((row) => partnerView(row.demo, row.score, row.fit.reasons));
    const brands = businessDemos
      .map((demo) => ({ demo, fit: businessFit(demoAsBusiness(demo), me) }))
      .filter((row): row is { demo: DemoProfile; fit: BusinessFit } => Boolean(row.fit && row.fit.score >= minScore))
      .map((row) => ({ ...row, score: row.fit.score }));
    result.businesses = pickVaried(brands, limit, visitor.specialties).map((row) =>
      partnerView(row.demo, row.score, row.fit.reasons, row.demo.budgetMax ? { low: row.demo.budgetMin, high: row.demo.budgetMax, currency: "USD", label: "Typical budget" } : undefined),
    );
    return result;
  }
  const business = visitorAsBusiness(visitor);
  const people = influencerDemos
    .map((demo) => ({ demo, fit: businessFit(business, demoAsMember(demo)) }))
    .filter((row): row is { demo: DemoProfile; fit: BusinessFit } => Boolean(row.fit && row.fit.score >= minScore))
    .map((row) => ({ ...row, score: row.fit.score }));
  result.influencers = pickVaried(people, limit, visitor.specialties).map((row) =>
    partnerView(row.demo, row.score, row.fit.reasons, { ...row.fit.estimatedFee, label: "Likely fee per post" }),
  );
  return result;
}
