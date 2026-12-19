"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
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
import { GUIDE_THEME, isThemeKey, normalizeSections } from "@/lib/marketing/sections";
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
