"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { DEFAULT_CONTENT, getLandingContent, isLandingPageKey } from "@/lib/marketing/content";
import { contentFromForm } from "@/lib/marketing/landing-form";
import {
  createLandingPage,
  deleteLandingPage,
  landingPageById,
  setLandingPageStatus,
  slugTaken,
  updateLandingPage,
} from "@/lib/marketing/landing-pages";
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
  const type = text(formData, "type", 20);
  const name = text(formData, "name", 80);
  const slug = cleanSlug(formData.get("slug"));
  const keep = { type, name, slug, audience: text(formData, "audience", 600) };
  if (!isLandingPageKey(type)) go(`${LIST}/new`, { ...keep, error: "Pick the kind of page." });
  if (!name) go(`${LIST}/new`, { ...keep, error: "Give the page a name." });
  const problem = await checkSlug(slug);
  if (problem) go(`${LIST}/new`, { ...keep, error: problem });
  const content = formData.get("start") === "defaults" ? DEFAULT_CONTENT[type] : await getLandingContent(type);
  const id = await createLandingPage({ type, name, slug, content, presets: presetsFrom(formData), audience: keep.audience }, session.email);
  revalidatePath(LIST);
  go(`${LIST}/${id}`, { created: "1" });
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
  const read = await contentFromForm(page.type, formData);
  if (!read.ok) go(here, { error: read.problem });
  await updateLandingPage(
    id,
    {
      name,
      slug,
      content: read.content,
      presets: presetsFrom(formData),
      seoTitle: text(formData, "seoTitle", 70),
      seoDescription: text(formData, "seoDescription", 160),
      audience: text(formData, "audience", 600),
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
