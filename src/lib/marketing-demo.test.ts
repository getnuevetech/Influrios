import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  CORE_SPECIALTIES,
  DEMO_COUNTRIES,
  OTHER_SPECIALTIES,
  POSSIBLE_COLLABORATIONS_LINE,
  POSSIBLE_COLLABORATIONS_TITLE,
  demoAvatarSvg,
  demoSeedSet,
  parseDemoForm,
  possibleCollaborations,
  visitorAsMember,
  type DemoProfile,
} from "./marketing/demo";
import { businessFit, pairFit, rankCreatorsForBusiness, type BusinessPartner } from "./pairing-groups";
import { SEED_CREATORS, SPECIALTY_TAXONOMY, type SeedCreator } from "./seed-data";

const demos: DemoProfile[] = demoSeedSet().map((row, index) => ({ ...row, id: `d${index}`, status: "active" }));

describe("demo seed set", () => {
  const set = demoSeedSet();
  it("has 70 influencers and 46 businesses, the same on every call", () => {
    assert.equal(set.filter((row) => row.kind === "influencer").length, 70);
    assert.equal(set.filter((row) => row.kind === "business").length, 46);
    assert.deepEqual(demoSeedSet(), set);
  });
  it("gives 12 core fields 4 influencers and 2 businesses, and 22 others 1 and 1", () => {
    for (const slug of CORE_SPECIALTIES) {
      assert.equal(set.filter((row) => row.kind === "influencer" && row.specialties[0] === slug).length, 4, slug);
      assert.equal(set.filter((row) => row.kind === "business" && row.specialties[0] === slug).length, 2, slug);
    }
    assert.equal(OTHER_SPECIALTIES.length, 22);
    for (const slug of OTHER_SPECIALTIES) {
      assert.equal(set.filter((row) => row.kind === "influencer" && row.specialties[0] === slug).length, 1, slug);
      assert.equal(set.filter((row) => row.kind === "business" && row.specialties[0] === slug).length, 1, slug);
    }
    const known = new Set(SPECIALTY_TAXONOMY.flatMap((row) => [row.slug, ...(row.children ?? []).map((child) => child.slug)]));
    for (const row of set) for (const slug of row.specialties) assert.ok(known.has(slug) || slug === "nutrition" || slug === "smart-home" || slug === "interior-design", slug);
  });
  it("uses 8 countries, English for everyone, unique _demo handles and unique seed keys", () => {
    assert.equal(new Set(set.map((row) => row.country)).size, 8);
    assert.deepEqual(new Set(set.map((row) => row.country)), new Set(DEMO_COUNTRIES.map((row) => row.code)));
    assert.ok(set.every((row) => row.languages.includes("English")));
    assert.ok(set.every((row) => row.handle.endsWith("_demo") && row.handle.length <= 30));
    assert.equal(new Set(set.map((row) => row.handle)).size, set.length);
    assert.equal(new Set(set.map((row) => row.seedKey)).size, set.length);
  });
  it("never carries an image file, a link or a verified mark", () => {
    for (const row of set) {
      assert.equal(row.imageUrl, "");
      assert.ok(!JSON.stringify(row).includes("http"));
      assert.ok(!("verified" in row));
    }
  });
});

describe("illustrated avatars", () => {
  it("are self-contained SVG, stable per seed and different across seeds", () => {
    const a = demoAvatarSvg({ kind: "influencer", seed: "beauty-0", name: "Ada" });
    assert.ok(a.startsWith("<svg"));
    assert.ok(!a.includes("<image") && !a.includes("href"));
    assert.equal(a, demoAvatarSvg({ kind: "influencer", seed: "beauty-0", name: "Ada" }));
    const faces = new Set(demoSeedSet().filter((row) => row.kind === "influencer").map((row) => demoAvatarSvg({ kind: row.kind, seed: row.avatarSeed, name: row.displayName })));
    assert.ok(faces.size > 50);
    const tile = demoAvatarSvg({ kind: "business", seed: "x", name: "Amberleaf Beauty" });
    assert.ok(tile.includes(">AB<"));
  });
});

describe("admin form", () => {
  const base = { kind: "influencer", displayName: "Test Person", country: "Nigeria", specialties: "beauty", socials: "INSTAGRAM:1000" };
  it("always ends the handle in _demo", () => {
    const parsed = parseDemoForm({ ...base, handle: "@realname" });
    assert.ok(parsed.ok);
    if (parsed.ok) {
      assert.equal(parsed.values.handle, "realname_demo");
      assert.equal(parsed.values.country, "NG");
    }
  });
  it("refuses bad socials, a missing social, a reversed budget and an unsafe image", () => {
    assert.equal(parseDemoForm({ ...base, socials: "MYSPACE:10" }).ok, false);
    assert.equal(parseDemoForm({ ...base, socials: "" }).ok, false);
    assert.equal(parseDemoForm({ ...base, kind: "business", socials: "", budgetMin: "500", budgetMax: "100" }).ok, false);
    assert.equal(parseDemoForm({ ...base, imageUrl: "javascript:alert(1)" }).ok, false);
    assert.equal(parseDemoForm({ ...base, kind: "business", socials: "", budgetMin: "100", budgetMax: "500" }).ok, true);
  });
});

describe("business fit (added to the main pairing engine)", () => {
  const creator = (over: Partial<SeedCreator>): SeedCreator => ({
    ...visitorAsMember({ key: "c", kind: "influencer", displayName: "Creator", specialties: ["skincare"], country: "US", socials: [{ platform: "INSTAGRAM", followers: 20000 }] }),
    slug: "creator",
    ...over,
  });
  const brand: BusinessPartner = {
    slug: "brand",
    displayName: "Brand",
    title: "",
    bio: "",
    specialties: ["skincare"],
    locationCity: "",
    locationCountry: "United States",
    languages: ["English"],
    platforms: ["INSTAGRAM"],
    budget: { low: 100, high: 500, currency: "USD" },
  };
  it("scores the same field above a complementary one", () => {
    const same = businessFit(brand, creator({}))!;
    const other = businessFit(brand, creator({ slug: "c2", specialties: ["lifestyle"] }))!;
    assert.ok(same && other);
    assert.ok(same.score > other.score);
    assert.ok(same.reasons.includes("Likely fee fits the budget"));
  });
  it("needs a shared country or language, an open influencer and a related field", () => {
    assert.equal(businessFit(brand, creator({ locationCountry: "Germany", languages: ["German"] })), null);
    assert.equal(businessFit(brand, creator({ openToCollab: false })), null);
    assert.equal(businessFit(brand, creator({ specialties: ["automotive"] })), null);
  });
  it("ranks influencers best first", () => {
    const ranked = rankCreatorsForBusiness(brand, [creator({ slug: "a", specialties: ["lifestyle"] }), creator({ slug: "b" })]);
    assert.deepEqual(ranked.map((row) => row.creator.slug), ["b", "a"]);
  });
  it("leaves the influencer pairing rules as they were", () => {
    // pairFit is unchanged: still null for the same person and for anyone not open to collaborations.
    const [a, b] = SEED_CREATORS;
    assert.equal(pairFit(a!, a!), null);
    assert.equal(pairFit(a!, { ...b!, openToCollab: false }), null);
  });
});

describe("possible collaborations", () => {
  const visitor = { key: "v", kind: "influencer" as const, displayName: "Ada", specialties: ["beauty"], country: "NG", socials: [{ platform: "INSTAGRAM" as const, followers: 5000 }] };
  it("uses the agreed title and line, with no badge, link or verified mark", () => {
    const result = possibleCollaborations(visitor, demos);
    assert.equal(result.title, "Possible collaborations");
    assert.equal(POSSIBLE_COLLABORATIONS_TITLE, "Possible collaborations");
    assert.equal(result.line, POSSIBLE_COLLABORATIONS_LINE);
    assert.equal(POSSIBLE_COLLABORATIONS_LINE, "Examples of the partners you could work with on Influrios.");
    assert.ok(result.influencers.length >= 3);
    assert.ok(result.businesses.length >= 3);
    for (const partner of [...result.influencers, ...result.businesses]) {
      const keys = Object.keys(partner);
      assert.ok(!keys.includes("verified") && !keys.includes("badge") && !keys.includes("url") && !keys.includes("href"));
      assert.ok(!/demo\b/i.test(partner.displayName));
    }
  });
  it("puts businesses in the visitor's field first", () => {
    const result = possibleCollaborations(visitor, demos);
    assert.equal(result.businesses[0]!.field, "Beauty");
  });
  it("skips archived demos", () => {
    const archived = demos.map((demo) => ({ ...demo, status: "archived" }));
    const result = possibleCollaborations(visitor, archived);
    assert.equal(result.influencers.length + result.businesses.length, 0);
  });
  it("keeps only other countries on the global page", () => {
    const result = possibleCollaborations(visitor, demos, { crossCountry: true });
    assert.ok(result.influencers.length > 0);
    assert.ok([...result.influencers, ...result.businesses].every((partner) => !partner.place.endsWith("Nigeria")));
  });
  it("gives a business influencers with a likely fee", () => {
    const result = possibleCollaborations({ key: "b", kind: "business", displayName: "Shop", specialties: ["fitness"], country: "US", budgetMin: 200, budgetMax: 2000 }, demos);
    assert.ok(result.influencers.length >= 3);
    assert.equal(result.businesses.length, 0);
    assert.ok(result.influencers.every((partner) => partner.money?.label === "Likely fee per post"));
  });
});

describe("demo accounts stay in the marketing store", () => {
  it("never write to member pairings or member tables", () => {
    const store = readFileSync(new URL("./marketing/demo-store.ts", import.meta.url), "utf8");
    assert.ok(!/prisma\.(influencerPairing|creator|user|shortLink)\./.test(store));
    const demo = readFileSync(new URL("./marketing/demo.ts", import.meta.url), "utf8");
    assert.ok(!demo.includes("prisma"));
  });
});
