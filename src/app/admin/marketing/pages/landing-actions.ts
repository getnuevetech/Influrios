"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireAdminAction } from "@/app/admin/guard";
import { getLandingContent, isLandingPageKey } from "@/lib/marketing/content";
import { GUIDE_THEME, type Guide, type LandingSection, type ThemeKey } from "@/lib/marketing/sections";
import { sectionsFromGuide } from "@/lib/marketing/sections-guide";
import {
  createLandingPage,
  deleteLandingPage,
  landingPageById,
  setLandingPageStatus,
  slugTaken,
  saveSectionWork,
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
  let source: {
    type: string;
    name: string;
    slug: string;
    content: unknown;
    presets: unknown;
    seoTitle?: string;
    seoDescription?: string;
    audience?: string;
    sections?: LandingSection[];
    theme?: ThemeKey;
  } | null = null;
  if (from.startsWith("builtin:")) {
    const type = from.slice(8);
    // A copy of a built-in page is its own page, with sections made from that page's words and photos.
    if (isLandingPageKey(type)) {
      const content = await getLandingContent(type);
      source = { type, name: "", slug: type, content, presets: {}, sections: sectionsFromGuide(type, content), theme: GUIDE_THEME[type] };
    }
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
      sections: source.sections,
      theme: source.theme,
    },
    session.email,
  );
  revalidatePath(LIST);
  go(`${LIST}/${id}`, { created: "1" });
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
