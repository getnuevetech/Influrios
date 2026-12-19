/**
 * Example collaborations for the landing pages, made from the demo accounts by the main pairing engine:
 * a demo influencer from each of several fields is paired, in turn, with a demo business (brand deal) and
 * with another demo influencer (creator collaboration). Nothing is saved.
 */
import { categoryImageFor, specialtyLabel } from "@/lib/seed-data";
import { possibleCollaborations, type DemoProfile, type PossiblePartner } from "@/lib/marketing/demo";

export type DemoExample = {
  key: string;
  title: string;
  /** "Tech influencer + tech business". */
  line: string;
  /** "Femi Balogun × Ivory Lane Devices". */
  names: string;
  image: string;
  kind: "business" | "influencer";
  specialty: string;
};

/** Fields shown first, so the examples cover different kinds of creators. */
export const EXAMPLE_FIELDS = ["tech", "fitness", "food", "beauty", "travel", "gaming", "fashion", "finance", "music", "parenting"];

function firstName(name: string) {
  return name.split(" ")[0] || name;
}

function title(lead: DemoProfile, partner: PossiblePartner) {
  const mine = specialtyLabel(lead.specialties[0] ?? "");
  if (partner.kind === "business") return `${partner.displayName} launch with ${firstName(lead.displayName)}`;
  return partner.field === mine ? `${mine} duo: ${firstName(lead.displayName)} and ${firstName(partner.displayName)}` : `${mine} meets ${partner.field}`;
}

/**
 * Up to `count` examples across different fields, alternating brand deals and creator collaborations.
 * Same demos in, same examples out.
 */
export function demoExamples(demos: readonly DemoProfile[], count = 6, fields: readonly string[] = EXAMPLE_FIELDS): DemoExample[] {
  const influencers = demos.filter((demo) => demo.kind === "influencer" && demo.status === "active");
  const examples: DemoExample[] = [];
  const used = new Set<string>();
  const order = [...fields, ...new Set(influencers.map((demo) => demo.specialties[0] ?? ""))].filter(Boolean);
  for (const field of order) {
    if (examples.length >= count) break;
    if (examples.some((example) => example.specialty === field)) continue;
    const lead = influencers.find((demo) => demo.specialties[0] === field && !used.has(demo.id));
    if (!lead) continue;
    const result = possibleCollaborations(
      {
        key: `example:${lead.id}`,
        kind: "influencer",
        displayName: lead.displayName,
        specialties: lead.specialties,
        city: lead.city,
        country: lead.country,
        languages: lead.languages,
        socials: lead.socials,
      },
      demos.filter((demo) => demo.id !== lead.id),
      { limit: 3 },
    );
    const wantBusiness = examples.length % 2 === 0;
    const partner =
      (wantBusiness ? result.businesses : result.influencers).find((row) => !used.has(row.id)) ??
      (wantBusiness ? result.influencers : result.businesses).find((row) => !used.has(row.id));
    if (!partner) continue;
    used.add(lead.id);
    used.add(partner.id);
    const mine = specialtyLabel(lead.specialties[0] ?? "");
    examples.push({
      key: `${lead.id}-${partner.id}`,
      title: title(lead, partner),
      line: `${mine} influencer + ${partner.field.toLowerCase()} ${partner.kind === "business" ? "business" : "influencer"}`,
      names: `${lead.displayName} × ${partner.displayName}`,
      image: categoryImageFor(field),
      kind: partner.kind,
      specialty: field,
    });
  }
  return examples;
}

export type BriefExample = {
  key: string;
  title: string;
  rows: [string, string][];
  specialty: string;
  /** Short campaign name for the intro card, such as "Launch a new tech product". */
  campaign?: string;
  /** Three short tags for the intro card, such as ["Tech reviewers", "Short videos", "Product review"]. */
  tags?: string[];
};

/** The intro card's campaign name and tags for each field. */
const CAMPAIGN_CARDS: Record<string, [string, string[]]> = {
  tech: ["Launch a new tech product", ["Tech reviewers", "Short videos", "Product review"]],
  fitness: ["Fill a new fitness class", ["Fitness coaches", "Workout reels", "Studio visit"]],
  food: ["Promote a new menu", ["Food creators", "Tasting videos", "Local review"]],
  beauty: ["Launch a new beauty line", ["Beauty creators", "Tutorials", "Before and after"]],
  travel: ["Promote a new travel package", ["Travel creators", "Vlogs", "Destination guide"]],
  gaming: ["Launch a new game", ["Gaming streamers", "Live streams", "Gameplay review"]],
  fashion: ["Launch a new collection", ["Fashion creators", "Try-on videos", "Lookbook"]],
  finance: ["Grow a new finance app", ["Finance educators", "Explainers", "App walkthrough"]],
  music: ["Promote a new release", ["Music creators", "Short videos", "Live session"]],
  parenting: ["Launch a new family product", ["Parenting creators", "Day in the life", "Honest review"]],
};

/** Campaign name and tags for an example brief's intro card. */
export function campaignCard(brief: Pick<BriefExample, "specialty" | "campaign" | "tags">): { campaign: string; tags: string[] } {
  const known = CAMPAIGN_CARDS[brief.specialty];
  const label = specialtyLabel(brief.specialty) || "Brand";
  return {
    campaign: brief.campaign || known?.[0] || `Launch a new ${label.toLowerCase()} offer`,
    tags: brief.tags?.length ? brief.tags : known?.[1] ?? [`${label} influencers`, "Short videos", "Honest review"],
  };
}

function dollars(value: number) {
  return `$${value.toLocaleString("en-US")}`;
}

/**
 * Example campaign briefs for the business page: a demo business from each of several fields, with the
 * demo influencers the main pairing engine picks for it.
 */
export function demoBriefExamples(demos: readonly DemoProfile[], count = 4, fields: readonly string[] = EXAMPLE_FIELDS): BriefExample[] {
  const businesses = demos.filter((demo) => demo.kind === "business" && demo.status === "active");
  const examples: BriefExample[] = [];
  for (const field of fields) {
    if (examples.length >= count) break;
    const business = businesses.find((demo) => demo.specialties[0] === field);
    if (!business) continue;
    const result = possibleCollaborations(
      {
        key: `example:${business.id}`,
        kind: "business",
        displayName: business.displayName,
        specialties: business.specialties,
        city: business.city,
        country: business.country,
        languages: business.languages,
        budgetMin: business.budgetMin,
        budgetMax: business.budgetMax,
      },
      demos,
      { limit: 2 },
    );
    const picks = result.influencers.slice(0, 2);
    if (!picks.length) continue;
    const label = specialtyLabel(field).toLowerCase();
    examples.push({
      key: business.id,
      title: `${business.displayName}: new ${label} launch`,
      specialty: field,
      rows: [
        ["Goal", `Build awareness for ${business.displayName}${business.city ? ` in ${business.city}` : ""}.`],
        ["Influencer fit", `${picks.map((partner) => `${partner.displayName} (${partner.field.toLowerCase()})`).join(" and ")}, paired by Influrios.`],
        ["Deliverables", "Short-form videos, stories with a link and one honest review post."],
        [
          "Budget and timing",
          business.budgetMax
            ? `${dollars(business.budgetMin)} to ${dollars(business.budgetMax)} per influencer, over about 4 weeks.`
            : "A budget range and campaign window to be confirmed.",
        ],
      ],
    });
  }
  return examples;
}

/**
 * One hero photo per example brief, so the photo always shows the brief beside it (a tech brief never sits
 * next to a salon). An admin slide is used when one of its tags names the brief's field ("tech" or "Tech");
 * otherwise the field's own category photo.
 */
export function briefHeroSlides(
  briefs: readonly Pick<BriefExample, "specialty" | "title">[],
  adminSlides: readonly { image: string; alt: string; tags: string[] }[],
  photoFor: (specialty: string) => string = categoryImageFor,
): { image: string; alt: string; tags: string[] }[] {
  const used = new Set<string>();
  return briefs.map((brief) => {
    const names = [brief.specialty, specialtyLabel(brief.specialty)].map((name) => name.trim().toLowerCase());
    const tagged = adminSlides.find((slide) => !used.has(slide.image) && slide.tags.some((tag) => names.includes(tag.trim().toLowerCase())));
    if (tagged) {
      used.add(tagged.image);
      return { image: tagged.image, alt: tagged.alt || brief.title, tags: [] };
    }
    return { image: photoFor(brief.specialty), alt: `Example: ${brief.title}`, tags: [] };
  });
}

/**
 * An admin-made Business page shows every one of its own hero photos, in the admin's order. Each photo is
 * paired with an example brief: one of the photo's tagged field when there is one, else the next brief in turn.
 * Returns the photos and, index for index, the brief that slides with each.
 */
export function ownBriefHeroSlides<B extends Pick<BriefExample, "specialty" | "title">>(
  briefs: readonly B[],
  adminSlides: readonly { image: string; alt: string; tags: string[] }[],
): { slides: { image: string; alt: string; tags: string[] }[]; briefs: B[] } {
  if (!briefs.length || !adminSlides.length) return { slides: [], briefs: [] };
  const used = new Set<B>();
  let next = 0;
  const paired = adminSlides.map((slide) => {
    const names = slide.tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean);
    const tagged = names.length
      ? briefs.find((brief) => !used.has(brief) && [brief.specialty, specialtyLabel(brief.specialty)].some((name) => names.includes(name.trim().toLowerCase())))
      : undefined;
    let brief = tagged;
    if (!brief) {
      // The next brief not yet shown; once all are shown, they repeat in order.
      const unused = briefs.filter((row) => !used.has(row));
      brief = unused.length ? unused[0] : briefs[next++ % briefs.length];
    }
    used.add(brief);
    return { slide: { image: slide.image, alt: slide.alt || brief.title, tags: [] as string[] }, brief };
  });
  return { slides: paired.map((row) => row.slide), briefs: paired.map((row) => row.brief) };
}

/** Influencer photos for the intro hero, by field (men and women); other fields use their category photo. */
const FIELD_INFLUENCERS: Record<string, string> = {
  tech: "/demo/creators/creator-jordan.jpg",
  gaming: "/demo/creators/creator-jordan.jpg",
  fitness: "/demo/creators/creator-marcus.jpg",
  sports: "/demo/creators/creator-marcus.jpg",
  beauty: "/demo/creators/creator-amara.jpg",
  hair: "/demo/creators/creator-amara.jpg",
  fashion: "/demo/creators/creator-sofia.jpg",
  travel: "/demo/creators/creator-daniel.jpg",
  home: "/demo/creators/creator-priya.jpg",
  parenting: "/demo/creators/creator-priya.jpg",
  lifestyle: "/demo/creators/creator-priya.jpg",
};

/** An influencer of the brief's own field when one is pictured, else the field's category photo. */
export function influencerPhotoFor(specialty: string): string {
  return FIELD_INFLUENCERS[specialty] ?? categoryImageFor(specialty);
}
