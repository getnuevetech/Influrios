/**
 * Reads a landing page's words, slides and examples back from LandingContentFields (Marketing admin), for
 * the built-in pages and for admin-made ones. Uploaded images are saved like other admin images.
 */
import { introFromForm, normalizeContent, parseExampleLines, slidesFromRows, MAX_SLIDES, type LandingContent, type LandingPageKey } from "@/lib/marketing/content";

export async function contentFromForm(type: LandingPageKey, formData: FormData): Promise<{ ok: true; content: LandingContent } | { ok: false; problem: string }> {
  const { saveUploadedImage } = await import("@/lib/cms");
  const rows = [];
  // Intro example photos: an upload wins over the typed path.
  const introImages: string[] = [];
  try {
    for (let index = 0; index <= MAX_SLIDES; index += 1) {
      if (!formData.has(`slide${index}_image`) && !formData.has(`slide${index}_file`)) continue;
      const uploaded = await saveUploadedImage(formData.get(`slide${index}_file`));
      rows.push({
        image: uploaded ?? String(formData.get(`slide${index}_image`) ?? ""),
        alt: String(formData.get(`slide${index}_alt`) ?? ""),
        tags: String(formData.get(`slide${index}_tags`) ?? ""),
        order: Number(formData.get(`slide${index}_order`) ?? index + 1) || index + 1,
        remove: formData.get(`slide${index}_remove`) === "on",
      });
    }
    for (let index = 0; index < MAX_SLIDES; index += 1) {
      const uploaded = await saveUploadedImage(formData.get(`intro_ex${index}_file`));
      introImages.push(uploaded ?? String(formData.get(`intro_ex${index}_image`) ?? ""));
    }
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : "Could not save the image." };
  }
  const slides = slidesFromRows(rows);
  if (!slides.length) return { ok: false, problem: "Keep at least one slide with an image." };
  const content = normalizeContent(type, {
    slides,
    intervalSeconds: Number(formData.get("intervalSeconds")),
    headline: formData.get("headline"),
    headlineAccent: String(formData.get("headlineAccent") ?? ""),
    subheading: formData.get("subheading"),
    ctaLabel: formData.get("ctaLabel"),
    examplesTitle: formData.get("examplesTitle"),
    examples: parseExampleLines(String(formData.get("examples") ?? "")),
    intro: introFromForm(type, (key) => String(formData.get(key) ?? ""), introImages),
  });
  return { ok: true, content };
}
