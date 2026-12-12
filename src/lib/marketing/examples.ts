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

export type BriefExample = { key: string; title: string; rows: [string, string][]; specialty: string };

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
): { image: string; alt: string; tags: string[] }[] {
  const used = new Set<string>();
  return briefs.map((brief) => {
    const names = [brief.specialty, specialtyLabel(brief.specialty)].map((name) => name.trim().toLowerCase());
    const tagged = adminSlides.find((slide) => !used.has(slide.image) && slide.tags.some((tag) => names.includes(tag.trim().toLowerCase())));
    if (tagged) {
      used.add(tagged.image);
      return { image: tagged.image, alt: tagged.alt || brief.title, tags: [] };
    }
    return { image: categoryImageFor(brief.specialty), alt: `Example: ${brief.title}`, tags: [] };
  });
}
