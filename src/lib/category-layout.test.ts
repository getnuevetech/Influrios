import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { arrangeCategories, orderSpecialties } from "./category-layout";

const cat = (slug: string, children: string[] = []) => ({
  slug,
  name: slug,
  children: children.map((c) => ({ slug: c, name: c })),
});
const all = ["beauty", "fashion", "food", "home-interior", "hair", "travel", "fitness", "tech", "lifestyle"].map((s) => cat(s));

describe("categories page layout (approved design)", () => {
  it("features Beauty, then Fashion, Food, Travel and Tech, and lists the rest", () => {
    const out = arrangeCategories(all);
    assert.equal(out.featured?.slug, "beauty");
    assert.deepEqual(out.tiles.map((t) => t.slug), ["fashion", "food", "travel", "tech"]);
    assert.deepEqual(out.rest.map((t) => t.slug), ["home-interior", "hair", "fitness", "lifestyle"]);
  });

  it("features the chosen category and fills its tile slot", () => {
    const out = arrangeCategories(all, "fitness");
    assert.equal(out.featured?.slug, "fitness");
    assert.deepEqual(out.tiles.map((t) => t.slug), ["beauty", "fashion", "food", "travel"]);
    assert.equal(out.rest.some((t) => t.slug === "fitness"), false);
  });

  it("leads with the busiest specialties, popular ones on ties", () => {
    const kids = ["natural-hair", "protective-styles", "skincare", "makeup", "fragrance"].map((s) => ({ slug: s }));
    assert.deepEqual(orderSpecialties(kids, new Map()).map((k) => k.slug).slice(0, 3), ["skincare", "makeup", "fragrance"]);
    assert.equal(orderSpecialties(kids, new Map([["natural-hair", 4]]))[0]?.slug, "natural-hair");
  });

  it("highlights the current page in the header", () => {
    assert.match(readFileSync("src/components/site-nav-links.tsx", "utf8"), /aria-current/);
  });
});
