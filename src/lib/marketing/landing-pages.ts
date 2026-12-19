/**
 * Landing pages: the four built-in growth pages and the pages admins make from them (MarketingLandingPage).
 * A page is drawn by its type's view (src/app/{built-in path}/view.tsx) from a LandingView, so an admin page
 * works exactly like the built-in page of its type with its own words, photos and starting choices.
 * Writes only the marketing store.
 */
import { headers } from "next/headers";

import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { getLandingContent, normalizeContent, type LandingContent, type LandingPageKey } from "@/lib/marketing/content";
import { GUIDE_THEME, normalizeSections, type LandingSection, type ThemeKey, isThemeKey } from "@/lib/marketing/sections";
import { sectionsFromGuide } from "@/lib/marketing/sections-guide";
import { landingType, normalizePresets, RESERVED_SLUGS, singleSegment, type LandingPresets, type LandingStatus, isLandingStatus } from "@/lib/marketing/landing-types";

export type LandingView = {
  type: LandingPageKey;
  /** Where the page lives: the built-in path, or "/{slug}" for an admin page. */
  path: string;
  /** The admin page's id; "" for a built-in page. */
  pageId: string;
  content: LandingContent;
  presets: LandingPresets;
};

export type LandingPageRow = {
  id: string;
  slug: string;
  type: LandingPageKey;
  name: string;
  status: LandingStatus;
  content: LandingContent;
  presets: LandingPresets;
  seoTitle: string;
  seoDescription: string;
  audience: string;
  /** Editor fields the AI wrote and nobody changed since. */
  aiFields: string[];
  /** The page's own sections. An older page made before sections gets them from its words and photos. */
  sections: LandingSection[];
  theme: ThemeKey;
  /** A live page's unpublished section edits (null when there are none). */
  draftSections: LandingSection[] | null;
  draftTheme: ThemeKey | "";
  publishedAt: Date | null;
  updatedAt: Date;
  updatedBy: string;
};

type DbRow = Awaited<ReturnType<typeof prisma.marketingLandingPage.findFirst>>;

/**
 * A page made before pages had their own sections: none saved and no theme picked (every page made since
 * gets a theme). It is shown with sections made from its own words and photos, never as its type's page.
 */
export function isOlderPage(row: { sections: unknown; theme: string }) {
  return !row.theme && !normalizeSections(row.sections).length;
}

export function rowFrom(row: NonNullable<DbRow>): LandingPageRow | null {
  const type = landingType(row.type);
  if (!type) return null;
  const content = normalizeContent(type.key, row.content);
  const older = isOlderPage(row);
  return {
    id: row.id,
    slug: row.slug,
    type: type.key,
    name: row.name,
    status: isLandingStatus(row.status) ? row.status : "off",
    content,
    presets: normalizePresets(row.presets),
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    audience: row.audience,
    aiFields: Array.isArray(row.aiFields) ? row.aiFields.filter((key): key is string => typeof key === "string").slice(0, 400) : [],
    sections: older ? sectionsFromGuide(type.key, content) : normalizeSections(row.sections),
    theme: older ? GUIDE_THEME[type.key] : isThemeKey(row.theme) ? row.theme : "midnight",
    draftSections: row.draftSections === null || row.draftSections === undefined ? null : normalizeSections(row.draftSections),
    draftTheme: isThemeKey(row.draftTheme) ? row.draftTheme : "",
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

/** The built-in page of a type, with the copy saved in Marketing > Landing pages. */
export async function builtInLanding(type: LandingPageKey): Promise<LandingView> {
  const meta = landingType(type)!;
  return { type, path: meta.path, pageId: "", content: await getLandingContent(type), presets: {} };
}

export async function landingPageBySlug(slug: string): Promise<LandingPageRow | null> {
  if (!slug) return null;
  const row = await prisma.marketingLandingPage.findUnique({ where: { slug } }).catch(() => null);
  return row ? rowFrom(row) : null;
}

export function viewFor(page: LandingPageRow): LandingView {
  return { type: page.type, path: `/${page.slug}`, pageId: page.id, content: page.content, presets: page.presets };
}

/**
 * Where a landing form's server action sends the visitor back to: the admin page the form was posted from
 * when it is a live page of the same type, otherwise the built-in page. Server actions post to the page's own
 * URL, which the middleware passes on as x-pathname.
 */
export async function actionLandingPath(type: LandingPageKey): Promise<string> {
  const builtIn = landingType(type)!.path;
  const path = (await headers()).get("x-pathname") ?? "";
  if (!path || path === builtIn) return builtIn;
  const page = await landingPageBySlug(singleSegment(path));
  if (!page || page.type !== type || page.status === "off") return builtIn;
  // Drafts are only opened by admins on the preview link; their forms still return to the draft.
  return `/${page.slug}`;
}

// ---- Admin side (Marketing > Landing pages) ----

export async function listLandingPages(): Promise<LandingPageRow[]> {
  const rows = await prisma.marketingLandingPage.findMany({ orderBy: { createdAt: "asc" } }).catch(() => []);
  const pages = rows.map(rowFrom).filter((row): row is LandingPageRow => Boolean(row));
  await saveOlderPages(rows, pages);
  return pages;
}

/**
 * Saves the sections an older page is shown with, once, so the builder and the public page work from the
 * same saved copy. Runs when admins open Marketing > Landing pages or the page itself.
 */
async function saveOlderPages(rows: NonNullable<DbRow>[], pages: LandingPageRow[]) {
  const older = new Set(rows.filter(isOlderPage).map((row) => row.id));
  for (const page of pages) {
    if (!older.has(page.id)) continue;
    // Only while still older: an admin's save in the meantime wins.
    const moved = await prisma.marketingLandingPage
      .updateMany({ where: { id: page.id, theme: "" }, data: { sections: json(page.sections), theme: page.theme } })
      .catch(() => ({ count: 0 }));
    if (moved.count) await audit("system", "marketing_landing_page_sections_started", page.id).catch(() => undefined);
  }
}

/** Live admin pages whose type is switched on, for the sitemap. Empty when the database can't be read. */
export async function sitemapLandingPages(): Promise<{ path: string; updatedAt: Date }[]> {
  const rows = await prisma.marketingLandingPage
    .findMany({ where: { status: "live" }, select: { slug: true, type: true, updatedAt: true }, orderBy: { createdAt: "asc" } })
    .catch(() => []);
  if (!rows.length) return [];
  const { getIntakeSettings } = await import("@/lib/marketing/settings");
  const settings = await getIntakeSettings().catch(() => null);
  if (!settings) return [];
  return rows.flatMap((row) => {
    const type = landingType(row.type);
    return type && settings[type.switchKey] && !RESERVED_SLUGS.has(row.slug) ? [{ path: `/${row.slug}`, updatedAt: row.updatedAt }] : [];
  });
}

export async function landingPageById(id: string): Promise<LandingPageRow | null> {
  if (!id) return null;
  const row = await prisma.marketingLandingPage.findUnique({ where: { id } }).catch(() => null);
  const page = row ? rowFrom(row) : null;
  if (row && page) await saveOlderPages([row], [page]);
  return page;
}

async function audit(actor: string, action: string, id: string) {
  await prisma.auditLog.create({ data: { actor, action, objectType: "MarketingLandingPage", objectId: id } }).catch(() => undefined);
}

/** The address is free when no other admin page has it and it isn't reserved. */
export async function slugTaken(slug: string, exceptId = ""): Promise<boolean> {
  const row = await prisma.marketingLandingPage.findUnique({ where: { slug }, select: { id: true } }).catch(() => null);
  return Boolean(row && row.id !== exceptId);
}

export type LandingPageInput = {
  type: LandingPageKey;
  name: string;
  slug: string;
  content: LandingContent;
  presets: LandingPresets;
  seoTitle?: string;
  seoDescription?: string;
  audience?: string;
  sections?: LandingSection[];
  theme?: ThemeKey;
};

function json(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

/** A new page starts as a draft; only admins see it until it is published. */
export async function createLandingPage(input: LandingPageInput, actor: string) {
  const row = await prisma.marketingLandingPage.create({
    data: {
      type: input.type,
      name: input.name.slice(0, 80),
      slug: input.slug,
      status: "draft",
      content: json(input.content),
      presets: json(input.presets),
      seoTitle: (input.seoTitle ?? "").slice(0, 70),
      seoDescription: (input.seoDescription ?? "").slice(0, 160),
      audience: (input.audience ?? "").slice(0, 600),
      // Every page has its own sections: none given means its type's guide, from the words it starts with.
      sections: json(input.sections?.length ? normalizeSections(input.sections) : sectionsFromGuide(input.type, normalizeContent(input.type, input.content))),
      theme: input.theme || GUIDE_THEME[input.type],
      createdBy: actor,
      updatedBy: actor,
    },
  });
  await audit(actor, "marketing_landing_page_created", row.id);
  return row.id;
}

export async function updateLandingPage(id: string, input: Omit<LandingPageInput, "type"> & { aiFields?: string[] }, actor: string) {
  await prisma.marketingLandingPage.update({
    where: { id },
    data: {
      name: input.name.slice(0, 80),
      slug: input.slug,
      content: json(input.content),
      presets: json(input.presets),
      seoTitle: (input.seoTitle ?? "").slice(0, 70),
      seoDescription: (input.seoDescription ?? "").slice(0, 160),
      ...(input.audience === undefined ? {} : { audience: input.audience.slice(0, 600) }),
      ...(input.aiFields === undefined ? {} : { aiFields: input.aiFields.slice(0, 400) }),
      ...(input.sections === undefined ? {} : { sections: json(normalizeSections(input.sections)) }),
      ...(input.theme === undefined ? {} : { theme: input.theme }),
      updatedBy: actor,
    },
  });
  await audit(actor, "marketing_landing_page_saved", id);
}

export async function setLandingPageStatus(id: string, status: LandingStatus, actor: string) {
  await prisma.marketingLandingPage.update({
    where: { id },
    data: { status, updatedBy: actor, ...(status === "live" ? { publishedAt: new Date() } : {}) },
  });
  await audit(actor, `marketing_landing_page_${status === "live" ? "published" : status === "off" ? "turned_off" : "unpublished"}`, id);
}

/**
 * Saves the section builder's work. A live page keeps showing its published sections: the edits wait as a
 * draft, seen only in the admin preview, until "Publish changes". A draft or turned-off page saves straight away.
 */
export async function saveSectionWork(id: string, input: { sections: LandingSection[]; theme: ThemeKey }, actor: string): Promise<"draft" | "saved" | null> {
  const page = await landingPageById(id);
  if (!page) return null;
  const sections = json(normalizeSections(input.sections));
  if (page.status === "live") {
    await prisma.marketingLandingPage.update({ where: { id }, data: { draftSections: sections, draftTheme: input.theme, updatedBy: actor } });
    return "draft";
  }
  await prisma.marketingLandingPage.update({ where: { id }, data: { sections, theme: input.theme, draftSections: Prisma.DbNull, draftTheme: "", updatedBy: actor } });
  return "saved";
}

/** Puts a live page's unpublished section edits live. */
export async function publishSectionDraft(id: string, actor: string) {
  const page = await landingPageById(id);
  if (!page?.draftSections) return false;
  await prisma.marketingLandingPage.update({
    where: { id },
    data: { sections: json(page.draftSections), theme: page.draftTheme || page.theme, draftSections: Prisma.DbNull, draftTheme: "", updatedBy: actor },
  });
  await audit(actor, "marketing_landing_page_sections_published", id);
  return true;
}

/** Throws away a live page's unpublished section edits. */
export async function discardSectionDraft(id: string, actor: string) {
  await prisma.marketingLandingPage.update({ where: { id }, data: { draftSections: Prisma.DbNull, draftTheme: "", updatedBy: actor } });
  await audit(actor, "marketing_landing_page_sections_discarded", id);
}

export async function deleteLandingPage(id: string, actor: string) {
  await prisma.marketingLandingPage.delete({ where: { id } });
  await prisma.marketingTrackedLink.updateMany({ where: { landingPageId: id }, data: { archived: true } }).catch(() => undefined);
  await audit(actor, "marketing_landing_page_deleted", id);
}

/** Visits and saves per admin page over the last `days` days, from the funnel events. */
export async function landingPageStats(days = 30, now = new Date()): Promise<Map<string, { visits: number; saved: number }>> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const grouped = await prisma.marketingEvent
    .groupBy({ by: ["landingPageId", "eventType"], where: { landingPageId: { not: "" }, createdAt: { gte: since } }, _count: { _all: true } })
    .catch(() => []);
  const out = new Map<string, { visits: number; saved: number }>();
  for (const row of grouped) {
    const entry = out.get(row.landingPageId) ?? { visits: 0, saved: 0 };
    if (row.eventType === "visit") entry.visits += row._count._all;
    else if (SAVED_EVENTS.has(row.eventType)) entry.saved += row._count._all;
    out.set(row.landingPageId, entry);
  }
  return out;
}

/** The "saved" step of each funnel (Card saved, ideas saved, brief saved, concept saved). */
const SAVED_EVENTS = new Set(["saved", "ideas_saved", "brief_saved", "concept_saved"]);

/** A form's starting value: the one in the link, else the admin page's starting choice, else "". */
export function startValue(params: Record<string, string | string[] | undefined>, landing: LandingView, key: keyof LandingPresets): string {
  const value = params[key];
  return ((Array.isArray(value) ? value[0] : value) ?? "") || landing.presets[key] || "";
}
