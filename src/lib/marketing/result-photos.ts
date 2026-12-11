/**
 * Photos for the result pages' "Possible collaborations" cards (boards 02–05): each card gets a field photo
 * from the partner's own fields first, then the visitor's field, then general fields, never the same photo
 * twice on one page. Pure: the caller passes the demo profiles it already loaded.
 */
import { categoryImageFor } from "@/lib/seed-data";

/** Neighbouring fields whose photos still read as the same world, so a beauty page never shows a latte. */
const RELATED_FIELDS: Record<string, string[]> = {
  beauty: ["hair", "fashion", "luxury", "health", "weddings", "lifestyle"],
  hair: ["beauty", "fashion", "weddings", "lifestyle"],
  fashion: ["beauty", "luxury", "photography", "lifestyle"],
  fitness: ["health", "sports", "outdoors", "dance"],
  health: ["fitness", "food", "outdoors", "spirituality"],
  sports: ["fitness", "outdoors", "health"],
  food: ["travel", "home", "health", "lifestyle"],
  travel: ["outdoors", "food", "photography", "luxury"],
  tech: ["gaming", "science", "business", "photography", "education"],
  gaming: ["tech", "entertainment", "music"],
  music: ["dance", "entertainment", "art"],
  business: ["finance", "tech", "education", "real-estate"],
  finance: ["business", "real-estate", "education"],
  parenting: ["home", "education", "lifestyle", "pets"],
  home: ["diy", "real-estate", "lifestyle", "parenting"],
};

const FALLBACK_FIELDS = ["lifestyle", "business", "photography", "entertainment", "education", "travel", "food", "music"];

export function photoPicker(demos: readonly { id: string; specialties: string[] }[], ownSpecialty: string) {
  const byId = new Map(demos.map((demo) => [demo.id, demo.specialties]));
  const used = new Set<string>();
  return (partnerId: string, extraFields: string[] = []) => {
    const own = byId.get(partnerId) ?? [];
    const fields = [...own, ...extraFields, ownSpecialty, ...own.flatMap((field) => RELATED_FIELDS[field] ?? []), ...(RELATED_FIELDS[ownSpecialty] ?? []), ...FALLBACK_FIELDS];
    const image = fields.map((field) => categoryImageFor(field)).find((src) => src && !used.has(src)) ?? categoryImageFor(ownSpecialty);
    used.add(image);
    return image;
  };
}
