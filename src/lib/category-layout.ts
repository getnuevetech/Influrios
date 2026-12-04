/** Layout of the public Categories page (approved design): one featured category, four tiles, the rest listed. */
export type CategoryNode = { slug: string; name: string; children: { slug: string; name: string }[] };

/** The approved layout leads with these after the featured category. */
const MOSAIC_ORDER = ["beauty", "fashion", "food", "travel", "tech"];

/** Featured first, then four more for the mosaic; the rest are listed by name. */
export function arrangeCategories(categories: CategoryNode[], featuredSlug?: string) {
  const bySlug = new Map(categories.map((row) => [row.slug, row]));
  const featured = (featuredSlug && bySlug.get(featuredSlug)) || bySlug.get(MOSAIC_ORDER[0]) || categories[0] || null;
  const preferred = [...MOSAIC_ORDER, ...categories.map((row) => row.slug)];
  const tiles: CategoryNode[] = [];
  for (const slug of preferred) {
    const row = bySlug.get(slug);
    if (!row || row.slug === featured?.slug || tiles.some((tile) => tile.slug === row.slug)) continue;
    tiles.push(row);
    if (tiles.length === 4) break;
  }
  const shown = new Set([featured?.slug, ...tiles.map((tile) => tile.slug)]);
  return { featured, tiles, rest: categories.filter((row) => !shown.has(row.slug)) };
}


/** Well-known specialties first when influencer counts tie (e.g. an empty directory). */
const POPULAR_SPECIALTIES = [
  "skincare", "makeup", "fragrance",
  "streetwear", "sustainable-fashion", "menswear",
  "recipes", "restaurant-reviews", "baking",
  "budget-travel", "luxury-travel", "adventure-travel",
  "consumer-tech", "smart-home", "apps",
  "training", "nutrition", "yoga",
  "interior-design", "hair-styling",
];

/** Specialties with the most influencers first; popular ones break ties, then the catalog order. */
export function orderSpecialties<T extends { slug: string }>(children: T[], counts: Map<string, number>): T[] {
  const rank = (slug: string) => {
    const index = POPULAR_SPECIALTIES.indexOf(slug);
    return index === -1 ? POPULAR_SPECIALTIES.length : index;
  };
  return children
    .map((child, index) => ({ child, index }))
    .sort(
      (a, b) =>
        (counts.get(b.child.slug) ?? 0) - (counts.get(a.child.slug) ?? 0) ||
        rank(a.child.slug) - rank(b.child.slug) ||
        a.index - b.index,
    )
    .map((row) => row.child);
}
