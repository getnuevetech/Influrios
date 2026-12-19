/**
 * Starting layouts for landing pages made in Marketing > Landing pages: a blank page, or a copy of a built-in
 * page's words, photos, steps and examples laid into sections. Server side (reads the built-in content).
 */
import { DEFAULT_CONTENT, fillCities, normalizeContent, type LandingContent } from "@/lib/marketing/content";
import { blank, item, newSection, normalizeSections, type Guide, type LandingSection } from "@/lib/marketing/sections";

// ---------------------------------------------------------------------------
// Starting layouts
// ---------------------------------------------------------------------------

/**
 * A first layout for a new page. "blank" is a hero and the form; a built-in page's guide copies that page's
 * words, photos, steps and examples into sections of the same kinds. The result is the page's own copy.
 */
export function sectionsFromGuide(guide: Guide, current?: LandingContent): LandingSection[] {
  if (guide === "blank") return [newSection("hero"), { ...newSection("form"), ctaLabel: "" }];
  const content = current ?? normalizeContent(guide, DEFAULT_CONTENT[guide]);
  const intro = content.intro;
  // Global steps name the first photo's cities ({1}, {2}, {3}); the copy keeps the words, not the placeholders.
  const cities = (text: string) => fillCities(text, content.slides[0]?.tags ?? []);
  const hero: LandingSection = {
    ...blank("hero"),
    design: guide === "global" ? "trio" : guide === "collab" ? "full" : guide === "brief" ? "splitLeft" : "split",
    title: intro.headline,
    accent: intro.headlineAccent,
    line: intro.subheading,
    ctaLabel: intro.ctaLabel,
    secondaryLabel: intro.secondaryLabel,
    intervalSeconds: content.intervalSeconds,
    items: content.slides.map((slide) => item({ image: slide.image, title: slide.alt })),
  };
  const sections: LandingSection[] = [hero];
  if (intro.steps.length) {
    sections.push({ ...blank("steps"), design: guide === "brief" ? "numbered" : "cards", title: intro.stepsTitle || "How it works", items: intro.steps.map((step) => item({ title: cities(step.title), line: cities(step.line) })) });
  }
  const examples = intro.examples.length
    ? intro.examples.map((example) => item({ image: example.image, title: example.title, line: example.subtitle ? `@${example.subtitle}` : example.lines.map((line) => [line.label, line.text].filter(Boolean).join(": ")).join(" · ") }))
    : content.examples.map((example) => item({ image: example.image, title: example.title, line: example.line }));
  if (examples.length) sections.push({ ...blank("examples"), design: examples.every((row) => row.image) ? "photoGrid" : "tickets", title: intro.exampleLabel || content.examplesTitle, items: examples.slice(0, 8) });
  sections.push({ ...blank("form"), design: "side", title: [content.headline, content.headlineAccent].filter(Boolean).join(" "), line: content.subheading, ctaLabel: content.ctaLabel });
  if (intro.footnote) sections.push({ ...blank("cta"), title: intro.footnote, ctaLabel: intro.ctaLabel });
  return normalizeSections(sections);
}
