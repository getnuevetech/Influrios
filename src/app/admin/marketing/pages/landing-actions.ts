"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireAdminAction } from "@/app/admin/guard";
import { getLandingContent, isLandingPageKey } from "@/lib/marketing/content";
import { GUIDE_THEME, type Guide } from "@/lib/marketing/sections";
import { sectionsFromGuide } from "@/lib/marketing/sections-guide";
import { draftLandingPage, fieldValues, isLandingSection, keepAiMarks, keepNewPhotos, photoTargets, queueLandingPhotos, type LandingSection } from "@/lib/marketing/landing-ai";
import { contentFromForm } from "@/lib/marketing/landing-form";
import {
  createLandingPage,
  deleteLandingPage,
  landingPageById,
  setLandingPageStatus,
  slugTaken,
  saveSectionWork,
  updateLandingPage,
} from "@/lib/marketing/landing-pages";
import { draftSectionsWithAi, queueSectionPhotos } from "@/lib/marketing/sections-ai";
import { cleanSlug, isLandingStatus, normalizePresets, slugProblem } from "@/lib/marketing/landing-types";

const LIST = "/admin/marketing/pages";

function go(path: string, params: Record<string, string> = {}): never {
  const query = new URLSearchParams(params).toString();
  redirect(`${path}${query ? `?${query}` : ""}`);
}

function text(formData: FormData, key: string, max: number) {
  return String(formData.get(key) ?? "").trim().slice(0, max);
}

function presetsFrom(formData: FormData) {
  return normalizePresets({
    specialty: formData.get("preset_specialty"),
    country: formData.get("preset_country"),
    city: formData.get("preset_city"),
    platform: formData.get("preset_platform"),
  });
}

async function checkSlug(slug: string, exceptId = "") {
  const problem = slugProblem(slug);
  if (problem) return problem;
  if (await slugTaken(slug, exceptId)) return "Another landing page already uses that address.";
  return null;
}

/**
 * New page (Marketing > Landing pages > New): a draft of the chosen type. It starts from the built-in page's
 * current words and photos, or from the built-in defaults, and opens in the editor.
 */
export async function actionCreateLandingPage(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  // "guide": the starting layout (blank, a built-in page, or "ai" to let the AI design it); "type": the sign-up form.
  const guide = text(formData, "guide", 20);
  const type = text(formData, "type", 20);
  const name = text(formData, "name", 80);
  const slug = cleanSlug(formData.get("slug"));
  const keep = { guide, type, name, slug, audience: text(formData, "audience", 600) };
  if (!isLandingPageKey(type)) go(`${LIST}/new`, { ...keep, error: "Pick the sign-up form for the page." });
  if (guide !== "blank" && guide !== "ai" && !isLandingPageKey(guide)) go(`${LIST}/new`, { ...keep, error: "Pick where the page starts from." });
  if (!name) go(`${LIST}/new`, { ...keep, error: "Give the page a name." });
  const problem = await checkSlug(slug);
  if (problem) go(`${LIST}/new`, { ...keep, error: problem });
  const start: Guide = guide === "ai" ? "blank" : (guide as Guide);
  const sections = sectionsFromGuide(start, start === "blank" ? undefined : await getLandingContent(start));
  const id = await createLandingPage(
    { type, name, slug, content: await getLandingContent(type), presets: presetsFrom(formData), audience: keep.audience, sections, theme: GUIDE_THEME[start] },
    session.email,
  );
  revalidatePath(LIST);
  // "Let the AI design it" designs the whole page; "Draft the words with AI" rewrites the starting layout's words.
  const useAi = guide === "ai" || (formData.get("ai") === "on" && guide !== "blank");
  if (!useAi) go(`${LIST}/${id}`, { created: "1" });
  const page = await landingPageById(id);
  if (!page) go(LIST, { error: "That page no longer exists." });
  const drafted = await draftSectionsWithAi(page, { mode: guide === "ai" ? "design" : "rewrite", sections });
  if (!drafted.ok) go(`${LIST}/${id}`, { created: "1", error: drafted.message });
  await saveSectionWork(id, { sections: drafted.value.sections, theme: drafted.value.theme ?? GUIDE_THEME[start] }, session.email);
  const photos = drafted.value.scenes.length ? await queueSectionPhotos(page, drafted.value.scenes, session.email) : 0;
  if (photos) runPhotoJobs();
  go(`${LIST}/${id}`, { created: "1", ai: "1" });
}

/** Makes queued AI photos right after the response, as Campaign Pages does; the sweep picks up any left. */
function runPhotoJobs() {
  after(async () => {
    const { processDueJobs } = await import("@/lib/jobs");
    for (let round = 0; round < 3; round += 1) await processDueJobs(8, ["landing_page_image"]).catch((error) => console.error("landing image", error));
  });
}

/** Duplicates a built-in page ("builtin:{type}") or an admin page into a new draft. */
export async function actionDuplicateLandingPage(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const from = text(formData, "from", 60);
  let source: { type: string; name: string; slug: string; content: unknown; presets: unknown; seoTitle?: string; seoDescription?: string; audience?: string } | null = null;
  if (from.startsWith("builtin:")) {
    const type = from.slice(8);
    if (isLandingPageKey(type)) source = { type, name: "", slug: type, content: await getLandingContent(type), presets: {} };
  } else {
    const page = await landingPageById(from);
    if (page) source = page;
  }
  if (!source || !isLandingPageKey(source.type)) go(LIST, { error: "That page no longer exists." });
  let slug = "";
  for (let n = 2; n < 50 && !slug; n += 1) {
    const candidate = cleanSlug(`${source.slug}-copy${n > 2 ? `-${n - 1}` : ""}`);
    if (!(await checkSlug(candidate))) slug = candidate;
  }
  if (!slug) go(LIST, { error: "Could not find a free address for the copy." });
  const id = await createLandingPage(
    {
      type: source.type,
      name: `${source.name || "Copy"} (copy)`.slice(0, 80),
      slug,
      content: source.content as Awaited<ReturnType<typeof getLandingContent>>,
      presets: normalizePresets(source.presets),
      seoTitle: source.seoTitle,
      seoDescription: source.seoDescription,
      audience: source.audience,
    },
    session.email,
  );
  revalidatePath(LIST);
  go(`${LIST}/${id}`, { created: "1" });
}

/** Saves an admin page's settings, words, slides and examples. A live page shows the change at once. */
export async function actionSaveLandingPage(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = text(formData, "id", 40);
  const page = await landingPageById(id);
  if (!page) go(LIST, { error: "That page no longer exists." });
  const here = `${LIST}/${id}`;
  const name = text(formData, "name", 80);
  if (!name) go(here, { error: "Give the page a name." });
  const slug = cleanSlug(formData.get("slug"));
  const problem = slug === page.slug ? null : await checkSlug(slug, id);
  if (problem) go(here, { error: problem });
  keepNewPhotos(formData, page.content);
  const read = await contentFromForm(page.type, formData);
  if (!read.ok) go(here, { error: read.problem });
  const seo = { seoTitle: text(formData, "seoTitle", 70), seoDescription: text(formData, "seoDescription", 160) };
  const content = read.content;
  // A field keeps its "AI" mark only while it still holds what the AI wrote.
  const aiFields = keepAiMarks(page.aiFields, fieldValues(page.content, page), fieldValues(content, seo));
  await updateLandingPage(
    id,
    {
      name,
      slug,
      content,
      presets: presetsFrom(formData),
      ...seo,
      // The note lives in the "Draft with AI" box, which saves it when it drafts.
      audience: formData.has("audience") ? text(formData, "audience", 600) : page.audience,
      aiFields,
    },
    session.email,
  );
  revalidatePath(LIST);
  revalidatePath(here);
  go(here, { saved: "1" });
}

/** Publish, unpublish (back to draft) or turn off. */
export async function actionSetLandingPageStatus(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = text(formData, "id", 40);
  const status = text(formData, "status", 10);
  const page = await landingPageById(id);
  if (!page || !isLandingStatus(status)) go(LIST, { error: "That page no longer exists." });
  await setLandingPageStatus(id, status, session.email);
  revalidatePath(LIST);
  go(`${LIST}/${id}`, { status });
}

/** Deletes an admin page after typing "delete". Its tracked links are archived; its numbers stay in its funnel. */
export async function actionDeleteLandingPage(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = text(formData, "id", 40);
  if (text(formData, "confirm", 10).toLowerCase() !== "delete") go(`${LIST}/${id}`, { error: "Type delete to confirm." });
  const page = await landingPageById(id);
  if (!page) go(LIST, { error: "That page no longer exists." });
  await deleteLandingPage(id, session.email);
  revalidatePath(LIST);
  go(LIST, { deleted: page.name });
}

/**
 * "Draft with AI" in the editor: the chosen sections (or one section's Redraft button), and new photos when
 * asked. The note about the audience is saved first, as the AI reads it.
 */
export async function actionDraftLandingWithAi(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = text(formData, "id", 40);
  const here = `${LIST}/${id}`;
  let page = await landingPageById(id);
  if (!page) go(LIST, { error: "That page no longer exists." });
  if (formData.has("audience")) {
    const audience = text(formData, "audience", 600);
    if (audience !== page.audience) {
      await updateLandingPage(id, { ...page, audience }, session.email);
      page = { ...page, audience };
    }
  }
  const one = text(formData, "section", 20);
  const sections: LandingSection[] = one
    ? isLandingSection(one)
      ? [one]
      : []
    : formData
        .getAll("sections")
        .map(String)
        .filter(isLandingSection);
  const photos = !one && formData.get("photos") === "on";
  if (!sections.length && !photos) go(here, { error: "Pick what the AI should draft." });
  const drafted = await draftLandingPage(page, { sections: page.type === "brief" ? sections.filter((section) => section !== "examples") : sections, photos }, session.email);
  if (!drafted.ok) go(here, { error: drafted.message });
  if (drafted.photos) runPhotoJobs();
  revalidatePath(LIST);
  go(here, { ai: "1", photos: String(drafted.photos) });
}

/** New AI photos for every slide and example, or for one ("slide:2", "example:0"). */
export async function actionNewLandingPhotos(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = text(formData, "id", 40);
  const page = await landingPageById(id);
  if (!page) go(LIST, { error: "That page no longer exists." });
  const which = text(formData, "which", 20);
  const all = photoTargets(page.type, page.content);
  const targets = which ? all.filter((photo) => `${photo.target}:${photo.slot}` === which) : all;
  if (!targets.length) go(`${LIST}/${id}`, { error: "Nothing to make a photo for." });
  const queued = await queueLandingPhotos(page, targets, session.email);
  runPhotoJobs();
  go(`${LIST}/${id}`, { photos: String(queued) });
}
