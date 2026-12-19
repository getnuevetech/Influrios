import type { Prisma } from "@prisma/client";
import { listPublishedClaimCreators } from "@/lib/claim";
import { publicProfileAllowed } from "@/lib/discovery-access";
import { prisma } from "@/lib/db";
import { COMMERCIAL_MODE, CONTENT_STYLE, ensureDiscoveryFacets } from "@/lib/discovery-facets";
import { rethrowIfNextDynamicError } from "@/lib/next-dynamic";
import { storedCreatorPlan } from "@/lib/entitlements";
import {
  defaultAvatarForGender,
  isDeadSocialAvatar,
  defaultBannerForSeed,
  normalizeProfileGender,
} from "@/lib/profile-media";
import {
  SPECIALTY_TAXONOMY,
  languageOptionsFor,
  locationOptionsFor,
  type CreatorSearchQuery,
  type SeedCreator,
  type SeedSocial,
} from "@/lib/seed-data";
import type { SynonymLink } from "@/lib/taxonomy";

const CACHE_MS = 5_000;

export type TaxonomyNode = {
  slug: string;
  name: string;
  active: boolean;
  children: { slug: string; name: string; active: boolean }[];
};

export type MenuItem = { id: string; menu: string; label: string; href: string; sortOrder: number; visible: boolean };

export type HomepageSection = {
  id: string;
  key: string;
  title: string;
  sortOrder: number;
  enabled: boolean;
  status: "draft" | "published";
  updatedBy: string | null;
};

export const DEFAULT_HOMEPAGE_SECTIONS: Omit<HomepageSection, "id" | "updatedBy">[] = [
  { key: "hero", title: "Hero", sortOrder: 0, enabled: true, status: "published" },
  { key: "categories", title: "Categories", sortOrder: 1, enabled: true, status: "published" },
  { key: "featured", title: "Featured influencers", sortOrder: 2, enabled: true, status: "published" },
  { key: "sponsored", title: "Sponsored", sortOrder: 3, enabled: true, status: "published" },
  { key: "value_proposition", title: "Value proposition", sortOrder: 4, enabled: true, status: "published" },
  { key: "collaboration", title: "Collaboration matches", sortOrder: 5, enabled: true, status: "published" },
  { key: "card_promo", title: "Influencer Card", sortOrder: 6, enabled: true, status: "published" },
  { key: "cta", title: "Closing call to action", sortOrder: 7, enabled: true, status: "published" },
  { key: "statistics", title: "Statistics", sortOrder: 8, enabled: false, status: "draft" },
  { key: "faq", title: "FAQ", sortOrder: 9, enabled: false, status: "draft" },
];

export const DEFAULT_MENUS: { menu: string; label: string; href: string; sortOrder: number }[] = [
  { menu: "header", label: "Home", href: "/", sortOrder: 0 },
  { menu: "header", label: "Discover", href: "/discover", sortOrder: 1 },
  { menu: "header", label: "Categories", href: "/categories", sortOrder: 2 },
  { menu: "header", label: "Collaboration", href: "/collaboration", sortOrder: 3 },
  { menu: "header", label: "For Businesses", href: "/business", sortOrder: 4 },
  { menu: "header", label: "Pricing", href: "/pricing", sortOrder: 5 },
  { menu: "footer_platform", label: "Home", href: "/", sortOrder: 0 },
  { menu: "footer_platform", label: "Discover", href: "/discover", sortOrder: 1 },
  { menu: "footer_platform", label: "Collaboration", href: "/collaboration", sortOrder: 2 },
  { menu: "footer_platform", label: "Influencer Card", href: "/card", sortOrder: 3 },
];

const DEFAULT_SYNONYMS = [
  { term: "woodwork", slug: "woodworking" },
  { term: "makeup-artist", slug: "makeup" },
];

type Cache = {
  at: number;
  creators: SeedCreator[];
  taxonomy: TaxonomyNode[];
  synonyms: SynonymLink[];
  sections: HomepageSection[];
  menus: MenuItem[];
};

let cache: Cache | null = null;

export function invalidateDirectoryCache() {
  cache = null;
}

/** Directory cards do not invent a rank. The status line follows the stored open-to-collab flag. */
export function directoryLabels(openToCollab: boolean): { badge: string; statusLabel: string } {
  return {
    badge: "",
    statusLabel: openToCollab ? "Open to partnerships" : "Not open to partnerships",
  };
}

/** City and country from the stored profile. A blank side is omitted. */
export function profilePlace(city: string, country: string): string {
  return [city.trim(), country.trim()].filter(Boolean).join(", ");
}

function blankCreator(slug: string, name: string): SeedCreator {
  return {
    slug,
    displayName: name,
    title: "",
    bio: "",
    locationCity: "",
    locationCountry: "",
    languages: [],
    avatarColor: "#633CFF",
    image: "/brand/avatars/generic.png",
    coverImage: "/brand/banners/rooftop-crew.png",
    gender: "unspecified",
    badge: "",
    statusLabel: "",
    planTier: "STARTER",
    specialties: [],
    contentStyles: [],
    contentStyleNames: [],
    commercialModes: [],
    commercialModeNames: [],
    socials: [],
    offer: "",
    offerDetails: "",
    offers: [],
    need: "",
    needDetails: "",
    needs: [],
    openToCollab: true,
  };
}

type DirectoryRow = Prisma.CreatorGetPayload<{
  include: {
    specialties: { include: { specialty: true } };
    socialAccounts: true;
    discoveryFacets: { include: { facet: true } };
    collabOffers: true;
    collabNeeds: true;
  };
}>;

function mergeCreator(row: DirectoryRow): SeedCreator {
  const gender = normalizeProfileGender(row.gender);
  const specialties = [...row.specialties]
    .filter((link) => link.specialty.active)
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
    .map((link) => link.specialty.slug);
  const socials: SeedSocial[] = row.socialAccounts.map((social) => ({
    platform: social.platform as SeedSocial["platform"],
    handle: social.handle,
    url: social.url,
    followers: social.followers ?? 0,
    source: social.source,
    refreshedAt: social.refreshedAt ? social.refreshedAt.toISOString() : null,
  }));
  const offers = [...row.collabOffers]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .flatMap((row) => {
      const summary = row.summary.trim();
      if (!summary) return [];
      return [{ summary, details: (row.details ?? "").trim() }];
    });
  const needs = [...row.collabNeeds]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .flatMap((row) => {
      const summary = row.summary.trim();
      if (!summary) return [];
      return [{ summary, details: (row.details ?? "").trim() }];
    });
  const styleLinks = row.discoveryFacets
    .filter((link) => link.facet.kind === CONTENT_STYLE && link.facet.active)
    .sort((a, b) => a.facet.sortOrder - b.facet.sortOrder);
  const modeLinks = row.discoveryFacets
    .filter((link) => link.facet.kind === COMMERCIAL_MODE && link.facet.active)
    .sort((a, b) => a.facet.sortOrder - b.facet.sortOrder);
  const planTier = storedCreatorPlan(row.planTier);
  const avatar =
    row.avatarUrl && !row.avatarUrl.includes("/demo/creators/") && !isDeadSocialAvatar(row.avatarUrl)
      ? row.avatarUrl
      : defaultAvatarForGender(gender);
  const cover = row.coverUrl && !row.coverUrl.includes("/demo/sofia/") ? row.coverUrl : defaultBannerForSeed(row.slug);
  return {
    ...blankCreator(row.slug, row.displayName),
    slug: row.slug,
    displayName: row.displayName,
    title: row.title ?? "",
    bio: row.bio ?? "",
    locationCity: row.locationCity ?? "",
    locationCountry: row.locationCountry ?? "",
    languages: row.languages,
    planTier,
    specialties,
    contentStyles: styleLinks.map((link) => link.facet.slug),
    contentStyleNames: styleLinks.map((link) => link.facet.name),
    commercialModes: modeLinks.map((link) => link.facet.slug),
    commercialModeNames: modeLinks.map((link) => link.facet.name),
    socials,
    offer: offers[0]?.summary ?? "",
    offerDetails: offers[0]?.details ?? "",
    offers,
    need: needs[0]?.summary ?? "",
    needDetails: needs[0]?.details ?? "",
    needs,
    openToCollab: row.openToCollab,
    ...directoryLabels(row.openToCollab),
    image: avatar,
    coverImage: cover,
    gender,
    verified: row.identityVerified === "VERIFIED",
  };
}

async function ensureSpecialties() {
  const rows = await prisma.specialty.findMany({ select: { id: true, slug: true } });
  const bySlug = new Map(rows.map((row) => [row.slug, row.id]));
  for (const [index, parent] of SPECIALTY_TAXONOMY.entries()) {
    let parentId = bySlug.get(parent.slug);
    if (!parentId) {
      try {
        const created = await prisma.specialty.create({
          data: { slug: parent.slug, name: parent.name, sortOrder: index, active: true },
        });
        parentId = created.id;
      } catch (error) {
        const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
        if (code !== "P2002") throw error;
        const existing = await prisma.specialty.findUnique({ where: { slug: parent.slug } });
        if (!existing) throw error;
        parentId = existing.id;
      }
      bySlug.set(parent.slug, parentId);
    }
    for (const [childIndex, child] of (parent.children ?? []).entries()) {
      if (bySlug.has(child.slug)) continue;
      try {
        const created = await prisma.specialty.create({
          data: {
            slug: child.slug,
            name: child.name,
            parentId,
            sortOrder: childIndex,
            active: true,
          },
        });
        bySlug.set(child.slug, created.id);
      } catch (error) {
        const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
        if (code !== "P2002") throw error;
        const existing = await prisma.specialty.findUnique({ where: { slug: child.slug } });
        if (!existing) throw error;
        bySlug.set(child.slug, existing.id);
      }
    }
  }
}

async function ensureDirectory() {
  await ensureSpecialties();
  await ensureDiscoveryFacets();

  const sectionKeys = new Set((await prisma.cmsSection.findMany({ select: { key: true } })).map((row) => row.key));
  for (const section of DEFAULT_HOMEPAGE_SECTIONS) {
    if (sectionKeys.has(section.key)) continue;
    try {
      await prisma.cmsSection.create({ data: section });
    } catch (error) {
      const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
      if (code !== "P2002") throw error;
    }
  }

  // Several first page loads can arrive together; the lock makes only one of them write the menus.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('influrios:default-menus'))`;
    if ((await tx.siteMenuItem.count()) === 0) await tx.siteMenuItem.createMany({ data: DEFAULT_MENUS });
  });

  if ((await prisma.specialtySynonym.count()) === 0) {
    for (const synonym of DEFAULT_SYNONYMS) {
      const specialty = await prisma.specialty.findUnique({ where: { slug: synonym.slug } });
      if (!specialty) continue;
      await prisma.specialtySynonym.create({
        data: { term: synonym.term, specialtyId: specialty.id },
      });
    }
  }

}

async function readDirectory(): Promise<Cache> {
  await ensureDirectory();
  const [rows, specialties, synonymRows, sections, menus] = await Promise.all([
    prisma.creator.findMany({
      where: {
        profileState: { not: "RESTRICTED" },
        OR: [{ card: { is: null } }, { card: { is: { published: true } } }],
      },
      include: {
        specialties: { include: { specialty: true } },
        socialAccounts: true,
        discoveryFacets: { include: { facet: true } },
        collabOffers: true,
        collabNeeds: true,
      },
      orderBy: { displayName: "asc" },
    }),
    prisma.specialty.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    prisma.specialtySynonym.findMany({ include: { specialty: true } }),
    prisma.cmsSection.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.siteMenuItem.findMany({ orderBy: [{ menu: "asc" }, { sortOrder: "asc" }] }),
  ]);

  const dbCreators = rows.map(mergeCreator);
  const slugs = new Set(dbCreators.map((creator) => creator.slug));
  let claims: SeedCreator[] = [];
  try {
    claims = (await listPublishedClaimCreators()).filter((creator) => !slugs.has(creator.slug));
  } catch {
    claims = [];
  }

  const parents = specialties.filter((row) => !row.parentId);
  const taxonomy: TaxonomyNode[] = parents.map((parent) => ({
    slug: parent.slug,
    name: parent.name,
    active: parent.active,
    children: specialties
      .filter((child) => child.parentId === parent.id)
      .map((child) => ({ slug: child.slug, name: child.name, active: child.active })),
  }));

  return {
    at: Date.now(),
    creators: [...dbCreators, ...claims],
    taxonomy,
    synonyms: synonymRows.map((row) => ({ term: row.term, slug: row.specialty.slug })),
    sections: sections.map((section) => ({
      id: section.id,
      key: section.key,
      title: section.title,
      sortOrder: section.sortOrder,
      enabled: section.enabled,
      status: section.status === "draft" ? "draft" : "published",
      updatedBy: section.updatedBy,
    })),
    menus: menus.map((item) => ({
      id: item.id,
      menu: item.menu,
      label: item.label,
      href: item.href,
      sortOrder: item.sortOrder,
      visible: item.visible,
    })),
  };
}

export async function getDirectory(): Promise<Cache> {
  try {
    const { connection } = await import("next/server");
    await connection();
  } catch (error) {
    rethrowIfNextDynamicError(error);
    // Scripts and unit tests have no request scope.
  }
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  try {
    cache = await readDirectory();
    return cache;
  } catch (error) {
    console.error("directory: postgres read failed", error);
    throw error;
  }
}

export async function getDirectoryCreator(slug: string): Promise<SeedCreator | null> {
  const directory = await getDirectory();
  return directory.creators.find((creator) => creator.slug === slug) ?? null;
}

/** Product read API — every match, picker, and ranking path should use this (or getDirectoryCreator). */
export async function listDirectoryCreators(): Promise<SeedCreator[]> {
  const directory = await getDirectory();
  return directory.creators;
}

export async function directoryHasCreator(slug: string): Promise<boolean> {
  return Boolean(await getDirectoryCreator(slug));
}

export { indexCreatorsBySlug } from "@/lib/seed-data";

export async function loadPublicCreator(slug: string): Promise<SeedCreator | null> {
  const row = await prisma.creator.findUnique({
    where: { slug },
    include: {
      specialties: { include: { specialty: true } },
      socialAccounts: true,
      discoveryFacets: { include: { facet: true } },
      collabOffers: true,
      collabNeeds: true,
      card: { select: { published: true } },
    },
  });
  if (!row || !publicProfileAllowed({ profileState: row.profileState, cardPublished: row.card?.published ?? null })) return null;
  return mergeCreator(row);
}

export async function searchDirectory(query: CreatorSearchQuery) {
  const directory = await getDirectory();
  const { searchIndexedCreators } = await import("@/lib/creator-search");
  return searchIndexedCreators(query, directory);
}

export async function publicTaxonomy() {
  const directory = await getDirectory();
  return directory.taxonomy
    .filter((node) => node.active)
    .map((node) => ({
      ...node,
      children: node.children.filter((child) => child.active),
    }));
}

export async function directoryLocations() {
  const directory = await getDirectory();
  return locationOptionsFor(directory.creators);
}

export async function directoryLanguages() {
  const directory = await getDirectory();
  return languageOptionsFor(directory.creators);
}

export async function recordDirectoryEvent(
  eventType: string,
  meta: Record<string, unknown>,
  creatorId?: string | null,
) {
  try {
    const { canonicalDirectoryEvent, withLegacyEventMeta } = await import("@/lib/terminology-events");
    const canonical = canonicalDirectoryEvent(eventType);
    await prisma.analyticsEvent.create({
      data: {
        eventType: canonical,
        metaJson: withLegacyEventMeta(eventType, meta) as Prisma.InputJsonValue,
        creatorId: creatorId ?? undefined,
      },
    });
  } catch (error) {
    console.error("analytics event failed", error);
  }
}

export async function updateSpecialtyActive(input: { actor: string; slug: string; active: boolean }) {
  const before = await prisma.specialty.findUnique({ where: { slug: input.slug } });
  if (!before) throw new Error("Specialty not found");
  const after = await prisma.specialty.update({
    where: { slug: input.slug },
    data: { active: input.active },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor,
      action: "taxonomy.active",
      objectType: "Specialty",
      objectId: after.id,
      before: { active: before.active },
      after: { active: after.active },
    },
  });
  invalidateDirectoryCache();
  (await import("@/lib/specialty-catalog")).invalidateSpecialtyCatalog();
}

/** Add a specialty (top level, or under a parent). Its slug is made once from the name and never changes. */
export async function addSpecialty(input: { actor: string; name: string; parentSlug?: string }) {
  const { specialtySlugFromName, invalidateSpecialtyCatalog } = await import("@/lib/specialty-catalog");
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 60);
  if (name.length < 2) throw new Error("Enter a specialty name.");
  const slug = specialtySlugFromName(name);
  if (!slug) throw new Error("Use letters or numbers in the name.");
  if (await prisma.specialty.findUnique({ where: { slug } })) throw new Error(`A specialty with the link name “${slug}” already exists.`);
  let parentId: string | null = null;
  if (input.parentSlug) {
    const parent = await prisma.specialty.findUnique({ where: { slug: input.parentSlug } });
    if (!parent) throw new Error("That parent specialty no longer exists.");
    if (parent.parentId) throw new Error("Add sub-specialties under a top-level specialty.");
    parentId = parent.id;
  }
  const last = await prisma.specialty.findFirst({ where: { parentId }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
  const row = await prisma.specialty.create({
    data: { slug, name, parentId, sortOrder: (last?.sortOrder ?? -1) + 1, active: true },
  });
  await prisma.auditLog.create({
    data: { actor: input.actor, action: "taxonomy.add", objectType: "Specialty", objectId: row.id, after: { slug, name, parent: input.parentSlug ?? null } },
  });
  invalidateDirectoryCache();
  invalidateSpecialtyCatalog();
  return row;
}

/** Rename a specialty. Only the shown name changes; the slug stays, so profiles, links and synonyms keep pointing at it. */
export async function renameSpecialty(input: { actor: string; slug: string; name: string }) {
  const { invalidateSpecialtyCatalog } = await import("@/lib/specialty-catalog");
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 60);
  if (name.length < 2) throw new Error("Enter a specialty name.");
  const before = await prisma.specialty.findUnique({ where: { slug: input.slug } });
  if (!before) throw new Error("Specialty not found");
  if (before.name === name) return before;
  const after = await prisma.specialty.update({ where: { slug: input.slug }, data: { name } });
  await prisma.auditLog.create({
    data: { actor: input.actor, action: "taxonomy.rename", objectType: "Specialty", objectId: after.id, before: { name: before.name }, after: { name } },
  });
  invalidateDirectoryCache();
  invalidateSpecialtyCatalog();
  return after;
}

export async function addSpecialtySynonym(input: { actor: string; slug: string; term: string }) {
  const term = input.term.toLowerCase().trim().replace(/\s+/g, "-");
  if (!term) throw new Error("Term required");
  const specialty = await prisma.specialty.findUnique({ where: { slug: input.slug } });
  if (!specialty) throw new Error("Specialty not found");
  const row = await prisma.specialtySynonym.create({
    data: { term, specialtyId: specialty.id },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor,
      action: "taxonomy.synonym_add",
      objectType: "SpecialtySynonym",
      objectId: row.id,
      after: { term, slug: input.slug },
    },
  });
  invalidateDirectoryCache();
  const { pushTaxonomySynonyms } = await import("@/lib/creator-search");
  await pushTaxonomySynonyms();
}

export async function removeSpecialtySynonym(input: { actor: string; id: string }) {
  const row = await prisma.specialtySynonym.delete({ where: { id: input.id } });
  await prisma.auditLog.create({
    data: {
      actor: input.actor,
      action: "taxonomy.synonym_remove",
      objectType: "SpecialtySynonym",
      objectId: row.id,
      before: { term: row.term },
    },
  });
  invalidateDirectoryCache();
  const { pushTaxonomySynonyms } = await import("@/lib/creator-search");
  await pushTaxonomySynonyms();
}

export async function updateHomepageSection(input: {
  actor: string;
  key: string;
  sortOrder: number;
  enabled: boolean;
  status: "draft" | "published";
}) {
  const before = await prisma.cmsSection.findUnique({ where: { key: input.key } });
  if (!before) throw new Error("Section not found");
  const after = await prisma.cmsSection.update({
    where: { key: input.key },
    data: {
      sortOrder: input.sortOrder,
      enabled: input.enabled,
      status: input.status,
      updatedBy: input.actor,
    },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor,
      action: "cms.section_update",
      objectType: "CmsSection",
      objectId: after.id,
      before: { sortOrder: before.sortOrder, enabled: before.enabled, status: before.status },
      after: { sortOrder: after.sortOrder, enabled: after.enabled, status: after.status },
    },
  });
  invalidateDirectoryCache();
}

export async function updateMenuItem(input: {
  actor: string;
  id: string;
  label: string;
  href: string;
  sortOrder: number;
  visible: boolean;
}) {
  const before = await prisma.siteMenuItem.findUnique({ where: { id: input.id } });
  if (!before) throw new Error("Menu item not found");
  const after = await prisma.siteMenuItem.update({
    where: { id: input.id },
    data: {
      label: input.label,
      href: input.href,
      sortOrder: input.sortOrder,
      visible: input.visible,
    },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor,
      action: "cms.menu_update",
      objectType: "SiteMenuItem",
      objectId: after.id,
      before: { label: before.label, href: before.href, sortOrder: before.sortOrder, visible: before.visible },
      after: { label: after.label, href: after.href, sortOrder: after.sortOrder, visible: after.visible },
    },
  });
  invalidateDirectoryCache();
}
