"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireAdminAction } from "@/app/admin/guard";
import { isLandingPageKey } from "@/lib/marketing/content";
import {
  discardSectionDraft,
  landingPageById,
  publishSectionDraft,
  saveSectionWork,
  slugTaken,
  updateLandingPage,
  startOwnSections,
} from "@/lib/marketing/landing-pages";
import { cleanSlug, normalizePresets, slugProblem } from "@/lib/marketing/landing-types";
import { GUIDE_THEME, isThemeKey, normalizeSections, SECTION_META, type LandingSection, type ThemeKey } from "@/lib/marketing/sections";
import { draftSectionsWithAi, queueSectionPhotos, SECTION_TARGET, type SectionsAiMode } from "@/lib/marketing/sections-ai";
import { sectionsFromGuide } from "@/lib/marketing/sections-guide";
import { prisma } from "@/lib/db";

const LIST = "/admin/marketing/pages";

function text(formData: FormData, key: string, max: number) {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

function go(path: string, params: Record<string, string> = {}): never {
  const query = new URLSearchParams(params).toString();
  redirect(`${path}${query ? `?${query}` : ""}`);
}

/**
 * The section builder saves as you work (called from the builder, not a form). A live page keeps its published
 * sections and the edits wait as a draft; any other page saves straight away.
 */
export async function actionSaveSectionWork(input: { id: string; sections: unknown; theme: string }): Promise<{ ok: true; state: "draft" | "saved" } | { ok: false; message: string }> {
  const session = await requireAdminAction("marketing.edit");
  const id = String(input.id ?? "").slice(0, 40);
  if (!isThemeKey(input.theme)) return { ok: false, message: "Pick a colour theme." };
  const sections = normalizeSections(input.sections);
  if (!sections.length) return { ok: false, message: "A page needs at least one section." };
  const state = await saveSectionWork(id, { sections, theme: input.theme }, session.email);
  if (!state) return { ok: false, message: "That page no longer exists." };
  return { ok: true, state };
}

/** A photo uploaded in the builder; returns its site path to put in the section. */
export async function actionUploadSectionImage(formData: FormData): Promise<{ ok: true; path: string } | { ok: false; message: string }> {
  await requireAdminAction("marketing.edit");
  const { saveUploadedImage } = await import("@/lib/cms");
  try {
    const path = await saveUploadedImage(formData.get("file"));
    return path ? { ok: true, path } : { ok: false, message: "Choose an image file." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not upload that image." };
  }
}

export async function actionPublishSectionDraft(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = text(formData, "id", 40);
  const done = await publishSectionDraft(id, session.email);
  revalidatePath(LIST);
  go(`${LIST}/${id}`, done ? { published: "1" } : { error: "There were no unpublished changes." });
}

export async function actionDiscardSectionDraft(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = text(formData, "id", 40);
  await discardSectionDraft(id, session.email);
  go(`${LIST}/${id}`, { discarded: "1" });
}

/** Name, address, search engine words, the sign-up form the page carries, and the form's starting choices. */
export async function actionSaveLandingSettings(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = text(formData, "id", 40);
  const page = await landingPageById(id);
  if (!page) go(LIST, { error: "That page no longer exists." });
  const here = `${LIST}/${id}`;
  const name = text(formData, "name", 80);
  if (!name) go(here, { error: "Give the page a name." });
  const slug = cleanSlug(formData.get("slug"));
  if (slug !== page.slug) {
    const problem = slugProblem(slug) ?? ((await slugTaken(slug, id)) ? "Another landing page already uses that address." : null);
    if (problem) go(here, { error: problem });
  }
  const form = text(formData, "form", 20);
  if (isLandingPageKey(form) && form !== page.type) {
    await prisma.marketingLandingPage.update({ where: { id }, data: { type: form } });
  }
  await updateLandingPage(
    id,
    {
      name,
      slug,
      content: page.content,
      presets: normalizePresets({
        specialty: formData.get("preset_specialty"),
        country: formData.get("preset_country"),
        city: formData.get("preset_city"),
        platform: formData.get("preset_platform"),
      }),
      seoTitle: text(formData, "seoTitle", 70),
      seoDescription: text(formData, "seoDescription", 160),
      audience: formData.has("audience") ? text(formData, "audience", 600) : page.audience,
    },
    session.email,
  );
  revalidatePath(LIST);
  go(here, { saved: "1" });
}

/** An older page gets its own sections, made from its current words and photos, and opens in the builder. */
export async function actionUseOwnSections(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = text(formData, "id", 40);
  const page = await landingPageById(id);
  if (!page) go(LIST, { error: "That page no longer exists." });
  if (!page.sections.length) await startOwnSections(id, sectionsFromGuide(page.type, page.content), GUIDE_THEME[page.type], session.email);
  revalidatePath(LIST);
  go(`${LIST}/${id}`, { sections: "1" });
}

/** Makes queued AI photos right after the response; the sweep picks up any left. */
function runPhotoJobs() {
  after(async () => {
    const { processDueJobs } = await import("@/lib/jobs");
    for (let round = 0; round < 4; round += 1) await processDueJobs(8, ["landing_page_image"]).catch((error) => console.error("landing image", error));
  });
}

type AiAnswer =
  | { ok: true; sections: LandingSection[]; theme: ThemeKey; state: "draft" | "saved"; photos: number; since: string }
  | { ok: false; message: string };

/**
 * The builder's AI: design the whole page, rewrite every section's words, or rewrite one section. Works on the
 * builder's current sections, saves the result like any edit, and queues the photos the AI described.
 */
export async function actionSectionsAi(input: {
  id: string;
  sections: unknown;
  theme: string;
  mode: SectionsAiMode;
  sectionId?: string;
  audience?: string;
  photos: boolean;
}): Promise<AiAnswer> {
  const session = await requireAdminAction("marketing.edit");
  const id = String(input.id ?? "").slice(0, 40);
  let page = await landingPageById(id);
  if (!page) return { ok: false, message: "That page no longer exists." };
  if (!["design", "rewrite", "section"].includes(input.mode)) return { ok: false, message: "Pick what the AI should do." };
  if (typeof input.audience === "string" && input.audience.trim().slice(0, 600) !== page.audience) {
    const audience = input.audience.trim().slice(0, 600);
    await updateLandingPage(id, { ...page, audience }, session.email);
    page = { ...page, audience };
  }
  const current = normalizeSections(input.sections);
  const since = new Date().toISOString();
  const drafted = await draftSectionsWithAi(page, { mode: input.mode, sections: current, sectionId: input.sectionId });
  if (!drafted.ok) return drafted;
  const theme = drafted.value.theme ?? (isThemeKey(input.theme) ? input.theme : page.theme);
  const state = await saveSectionWork(id, { sections: drafted.value.sections, theme }, session.email);
  if (!state) return { ok: false, message: "That page no longer exists." };
  await prisma.auditLog.create({ data: { actor: session.email, action: `marketing_landing_page_ai_${input.mode}`, objectType: "MarketingLandingPage", objectId: id } }).catch(() => undefined);
  const photos = input.photos && drafted.value.scenes.length ? await queueSectionPhotos(page, drafted.value.scenes, session.email) : 0;
  if (photos) runPhotoJobs();
  return { ok: true, sections: drafted.value.sections, theme, state, photos, since };
}

/** New AI photos for one section, from what each photo shows now (its description, else the section's words). */
export async function actionSectionPhotos(input: { id: string; sections: unknown; theme: string; sectionId: string }): Promise<{ ok: true; photos: number; since: string } | { ok: false; message: string }> {
  const session = await requireAdminAction("marketing.edit");
  const id = String(input.id ?? "").slice(0, 40);
  const page = await landingPageById(id);
  if (!page) return { ok: false, message: "That page no longer exists." };
  const sections = normalizeSections(input.sections);
  const section = sections.find((row) => row.id === input.sectionId);
  if (!section) return { ok: false, message: "Save the page first." };
  // The builder's current work is saved first, so the photos land in the section as it is now.
  if (isThemeKey(input.theme)) await saveSectionWork(id, { sections, theme: input.theme }, session.email);
  const about = [section.title, section.accent, section.line].filter(Boolean).join(". ").slice(0, 200);
  const scenes =
    section.kind === "text"
      ? [{ sectionId: section.id, slot: -1, scene: about || "An influencer creating content" }]
      : section.items.map((row, slot) => ({ sectionId: section.id, slot, scene: row.title || about || "An influencer creating content" }));
  if (!scenes.length || !(section.kind === "text" || SECTION_META[section.kind].items?.fields.includes("image"))) return { ok: false, message: "This section has no photos." };
  const since = new Date().toISOString();
  const photos = await queueSectionPhotos(page, scenes, session.email);
  runPhotoJobs();
  return { ok: true, photos, since };
}

/** The builder polls this while photos are being made: how many are left, and the ones made since `since`. */
export async function actionSectionPhotoStatus(input: { id: string; since: string }) {
  await requireAdminAction("marketing.edit");
  const since = new Date(input.since);
  const where = { pageId: String(input.id ?? "").slice(0, 40), target: { startsWith: SECTION_TARGET } };
  const [pending, rows] = await Promise.all([
    prisma.marketingLandingImage.count({ where: { ...where, status: "pending" } }),
    prisma.marketingLandingImage.findMany({
      where: { ...where, status: { in: ["ready", "failed"] }, updatedAt: { gte: Number.isNaN(since.getTime()) ? new Date() : since } },
      select: { id: true, target: true, slot: true, path: true, status: true, error: true },
    }),
  ]);
  return {
    pending,
    ready: rows.filter((row) => row.status === "ready").map((row) => ({ id: row.id, sectionId: row.target.slice(SECTION_TARGET.length), slot: row.slot, path: row.path })),
    failed: rows.filter((row) => row.status === "failed").map((row) => row.error).slice(0, 1),
  };
}
