import { prisma } from "@/lib/db";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";

export type SpecialtyCatalog = { slug: string; name: string; children?: { slug: string; name: string }[] }[];

let cached: { at: number; rows: SpecialtyCatalog } | null = null;
const TTL_MS = 60_000;

/**
 * The live specialty list for pickers and checks: what admins added, renamed or turned off on Taxonomy & search,
 * active rows only, in admin order. Falls back to the built-in catalog when the database can't be read.
 */
export async function getSpecialtyCatalog(): Promise<SpecialtyCatalog> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.rows;
  try {
    const rows = await prisma.specialty.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, slug: true, name: true, parentId: true },
    });
    const parents = rows.filter((row) => !row.parentId);
    if (parents.length === 0) return SPECIALTY_TAXONOMY;
    const tree = parents.map((parent) => ({
      slug: parent.slug,
      name: parent.name,
      children: rows.filter((row) => row.parentId === parent.id).map((row) => ({ slug: row.slug, name: row.name })),
    }));
    cached = { at: Date.now(), rows: tree };
    return tree;
  } catch {
    return SPECIALTY_TAXONOMY;
  }
}

/** Forget the cached list after an admin change. */
export function invalidateSpecialtyCatalog() {
  cached = null;
}

/** A top-level specialty that is on (signup, landing and brief pickers choose from these). */
export async function isLiveParentSpecialty(slug: string) {
  return (await getSpecialtyCatalog()).some((row) => row.slug === slug);
}

export function specialtySlugFromName(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}
