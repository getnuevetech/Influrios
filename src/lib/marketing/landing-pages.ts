/**
 * Landing pages: the four built-in growth pages and the pages admins make from them (MarketingLandingPage).
 * A page is drawn by its type's view (src/app/{built-in path}/view.tsx) from a LandingView, so an admin page
 * works exactly like the built-in page of its type with its own words, photos and starting choices.
 * Writes only the marketing store.
 */
import { headers } from "next/headers";

import { prisma } from "@/lib/db";
import { getLandingContent, normalizeContent, type LandingContent, type LandingPageKey } from "@/lib/marketing/content";
import { landingType, normalizePresets, singleSegment, type LandingPresets, type LandingStatus, isLandingStatus } from "@/lib/marketing/landing-types";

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
  publishedAt: Date | null;
  updatedAt: Date;
  updatedBy: string;
};

type DbRow = Awaited<ReturnType<typeof prisma.marketingLandingPage.findFirst>>;

export function rowFrom(row: NonNullable<DbRow>): LandingPageRow | null {
  const type = landingType(row.type);
  if (!type) return null;
  return {
    id: row.id,
    slug: row.slug,
    type: type.key,
    name: row.name,
    status: isLandingStatus(row.status) ? row.status : "off",
    content: normalizeContent(type.key, row.content),
    presets: normalizePresets(row.presets),
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    audience: row.audience,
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
