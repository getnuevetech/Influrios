import {
  INTRO_FIELDS,
  MAX_INTRO_LINES,
  MAX_INTRO_STEPS,
  MAX_INTERVAL,
  MAX_SLIDES,
  MIN_INTERVAL,
  exampleLinesText,
  type LandingContent,
  type LandingPageKey,
} from "@/lib/marketing/content";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";

function AiMark() {
  return (
    <span className="ml-1 rounded bg-[#F3E8FF] px-1.5 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide text-[#7C3AED]" title="Written by AI; edit it as you like">
      AI
    </span>
  );
}

function Making() {
  return <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/55 text-center text-xs font-semibold text-white">Making photo…</span>;
}

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";
const label = "block text-sm font-semibold text-indigo";

const INTRO_EXAMPLE_HELP: Record<LandingPageKey, string> = {
  card: "The example Cards beside the headline, one per slide. Mix women and men. Each Card shows its QR and short link.",
  collab: "The example under the hero, one per hero slide in the same order, so the photo above matches the example. Use a photo of the place in the example.",
  brief: "",
  global: "The title under the city photos, one per hero slide in the same order. The city labels on the photos are the slide’s city tags below.",
};

const EXAMPLE_HELP: Record<LandingPageKey, string> = {
  card: "The strip under the hero (up to 4 shown). Leave empty to make them from the demo accounts, mixing fields, brand deals and creator collaborations.",
  collab: "The example ticket beside the form, one per slide. Leave empty to make them from the demo accounts.",
  brief: "Example briefs are always made from the demo businesses and the influencers the pairing engine picks for them.",
  global: "The example line under the photo, one per slide (only the title is used). The word “three” is underlined.",
};

/**
 * The words, hero slides and examples of one landing page, as form fields. Used for the four built-in pages
 * (Marketing > Landing pages > Edit) and for admin-made pages; contentFromForm reads them back.
 */
export function LandingContentFields({
  type,
  content,
  path,
  aiFields = [],
  pendingPhotos = [],
  ownPage = false,
}: {
  type: LandingPageKey;
  content: LandingContent;
  path: string;
  /** Admin-made pages: fields the AI wrote and nobody changed, shown with an "AI" mark. */
  aiFields?: string[];
  /** Admin-made pages: photos the AI is still making ("slide:0", "example:1"). */
  pendingPhotos?: string[];
  /** A page made in Marketing > Landing pages (not one of the four built-in pages). */
  ownPage?: boolean;
}) {
  const current = type;
  const ai = (name: string) => (aiFields.includes(name) ? <AiMark /> : null);
  const aiPrefix = (prefix: string) => (aiFields.some((name) => name.startsWith(prefix)) ? <AiMark /> : null);
  const making = (key: string) => pendingPhotos.includes(key);
  const intro = content.intro;
  const introFields = INTRO_FIELDS[current];
  const introExampleRows = [...intro.examples, ...Array.from({ length: Math.max(0, Math.min(2, MAX_SLIDES - intro.examples.length)) }, () => null)];
  const stepRows = Array.from({ length: MAX_INTRO_STEPS }, (_, index) => intro.steps[index] ?? null);
  const slideRows = [...content.slides, ...Array.from({ length: Math.max(0, Math.min(2, MAX_SLIDES - content.slides.length)) }, () => null)];
  const meta = { path };
  return (
    <>
      <section className="space-y-3">
        <div>
          <h2 className="font-semibold text-indigo">Intro page {aiPrefix("intro_")}</h2>
          <p className="text-xs text-muted">
            What visitors see first at {meta.path}. Its button opens the form ({meta.path}?step=form) and keeps the campaign’s UTM tags.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>
            Headline {ai("intro_headline")}
            <input name="intro_headline" defaultValue={intro.headline} maxLength={80} required className={input} />
          </label>
          <label className={label}>
            Highlighted words, in colour (optional) {ai("intro_headlineAccent")}
            <input name="intro_headlineAccent" defaultValue={intro.headlineAccent} maxLength={60} className={input} />
          </label>
        </div>
        <label className={label}>
          Subtitle {ai("intro_subheading")}
          <textarea name="intro_subheading" defaultValue={intro.subheading} maxLength={220} rows={2} required className={input} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>
            Button label {ai("intro_ctaLabel")}
            <input name="intro_ctaLabel" defaultValue={intro.ctaLabel} maxLength={40} required className={input} />
          </label>
          <label className={label}>
            Link beside the button, opens the saved-work sign-in (empty hides it)
            <input name="intro_secondaryLabel" defaultValue={intro.secondaryLabel} maxLength={40} className={input} />
          </label>
        </div>
        {introFields.stepsTitle ? (
          <label className={label}>
            Steps title {ai("intro_stepsTitle")}
            <input name="intro_stepsTitle" defaultValue={intro.stepsTitle} maxLength={80} className={input} />
          </label>
        ) : null}
        {introFields.steps !== "none" ? (
          <div className="space-y-2">
            <p className={label}>
              {current === "global" ? "Example steps (write {1}, {2} and {3} for the slide’s cities)" : current === "card" ? "Steps strip" : "Steps"}
            </p>
            {stepRows.map((step, index) => (
              <div key={index} className={`grid gap-2 ${introFields.steps === "titleLine" ? "sm:grid-cols-2" : ""}`}>
                <input
                  name={`intro_step${index}_title`}
                  defaultValue={step?.title ?? ""}
                  maxLength={60}
                  placeholder={`Step ${index + 1}`}
                  aria-label={`Step ${index + 1}`}
                  className={input}
                />
                {introFields.steps === "titleLine" ? (
                  <input
                    name={`intro_step${index}_line`}
                    defaultValue={step?.line ?? ""}
                    maxLength={100}
                    placeholder="Line under it"
                    aria-label={`Step ${index + 1} line`}
                    className={input}
                  />
                ) : null}
              </div>
            ))}
            <p className="text-xs text-muted">Empty rows are left out.</p>
          </div>
        ) : null}
        <label className={label}>
          Example label {ai("intro_exampleLabel")}
          <input name="intro_exampleLabel" defaultValue={intro.exampleLabel} maxLength={40} required className={input} />
        </label>
        {introFields.examples !== "none" ? (
          <div className="space-y-2">
            <p className="text-xs text-muted">{INTRO_EXAMPLE_HELP[current]} Clear a title to remove that example.</p>
            <ol className="space-y-3">
              {introExampleRows.map((example, index) => (
                <li key={index} className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-[7rem_1fr]">
                  {introFields.examples === "title" ? (
                    <span className="flex h-10 w-28 items-center text-xs font-semibold text-muted">Slide {index + 1}</span>
                  ) : example?.image || making(`example:${index}`) ? (
                    <span className="relative block h-28 w-28">
                      {example?.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={example.image} alt="" className="h-28 w-28 rounded-lg object-cover" />
                      ) : null}
                      {making(`example:${index}`) ? <Making /> : null}
                    </span>
                  ) : (
                    <span className="flex h-28 w-28 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted">
                      Slide {index + 1}
                    </span>
                  )}
                  <div className="grid gap-2">
                    <label className={label}>
                      {introFields.examples === "card" ? "Display name" : "Title"}
                      <input name={`intro_ex${index}_title`} defaultValue={example?.title ?? ""} maxLength={80} className={input} />
                    </label>
                    {introFields.examples === "card" ? (
                      <div className="grid gap-2 sm:grid-cols-3">
                        <label className={label}>
                          Handle
                          <input
                            name={`intro_ex${index}_subtitle`}
                            defaultValue={example?.subtitle ?? ""}
                            maxLength={60}
                            placeholder="amaracole"
                            className={input}
                          />
                        </label>
                        <label className={label}>
                          Specialty
                          <select name={`intro_ex${index}_tag0`} defaultValue={example?.tags[0] ?? ""} className={input}>
                            <option value="">None</option>
                            {SPECIALTY_TAXONOMY.map((row) => (
                              <option key={row.slug} value={row.slug}>
                                {row.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className={label}>
                          City
                          <input name={`intro_ex${index}_tag1`} defaultValue={example?.tags[1] ?? ""} maxLength={40} placeholder="Houston" className={input} />
                        </label>
                      </div>
                    ) : null}
                    {introFields.examples === "collab"
                      ? Array.from({ length: MAX_INTRO_LINES }, (_, line) => (
                          <div key={line} className="grid gap-2 sm:grid-cols-[12rem_1fr]">
                            <input
                              name={`intro_ex${index}_line${line}_label`}
                              defaultValue={example?.lines[line]?.label ?? ""}
                              maxLength={40}
                              placeholder="The salon"
                              aria-label={`Example ${index + 1} partner ${line + 1}`}
                              className={input}
                            />
                            <input
                              name={`intro_ex${index}_line${line}_text`}
                              defaultValue={example?.lines[line]?.text ?? ""}
                              maxLength={120}
                              placeholder="Hosts the shoot and shows the new space."
                              aria-label={`Example ${index + 1} partner ${line + 1} role`}
                              className={input}
                            />
                          </div>
                        ))
                      : null}
                    {introFields.examples === "card" || introFields.examples === "collab" ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className={label}>
                          {introFields.examples === "card" ? "Portrait path or link" : "Photo path or link"}
                          {/* Keyed by the photo, so a photo the AI puts in while the editor is open shows here too. */}
                          <input key={example?.image ?? ""} name={`intro_ex${index}_image`} defaultValue={example?.image ?? ""} placeholder="/uploads/banners/…" className={input} />
                          <input type="hidden" name={`intro_ex${index}_imageWas`} value={example?.image ?? ""} />
                        </label>
                        <label className={label}>
                          Or upload an image
                          <input name={`intro_ex${index}_file`} type="file" accept="image/*" className="mt-1 block w-full text-sm" />
                        </label>
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="text-xs text-muted">Example campaigns are made from the demo businesses, each with a photo of its own field.</p>
        )}
        {introFields.footnote ? (
          <label className={label}>
            Line at the bottom (empty hides it) {ai("intro_footnote")}
            <input name="intro_footnote" defaultValue={intro.footnote} maxLength={160} className={input} />
          </label>
        ) : null}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-semibold text-indigo">Form page</h2>
          <p className="text-xs text-muted">The page the intro button opens ({meta.path}?step=form).</p>
        </div>
        {current === "brief" && !ownPage ? (
          <>
            {/* The built-in Business form keeps its own fixed heading; these are kept as saved. */}
            <input type="hidden" name="headline" value={content.headline} />
            <input type="hidden" name="headlineAccent" value={content.headlineAccent} />
            <input type="hidden" name="subheading" value={content.subheading} />
            <input type="hidden" name="examplesTitle" value={content.examplesTitle} />
            <label className={`${label} sm:w-1/2`}>
              Form button label {ai("ctaLabel")}
              <input name="ctaLabel" defaultValue={content.ctaLabel} maxLength={40} required className={input} />
            </label>
          </>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>
                Headline {ai("headline")}
                <input name="headline" defaultValue={content.headline} maxLength={80} required className={input} />
              </label>
              <label className={label}>
                Second line, in colour (optional) {ai("headlineAccent")}
                <input name="headlineAccent" defaultValue={content.headlineAccent} maxLength={60} className={input} />
              </label>
            </div>
            <label className={label}>
              Subheading {ai("subheading")}
              <input name="subheading" defaultValue={content.subheading} maxLength={160} required className={input} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>
                Button label {ai("ctaLabel")}
                <input name="ctaLabel" defaultValue={content.ctaLabel} maxLength={40} required className={input} />
              </label>
              {current === "brief" ? (
                <input type="hidden" name="examplesTitle" value={content.examplesTitle} />
              ) : (
                <label className={label}>
                  Example section title {ai("examplesTitle")}
                  <input name="examplesTitle" defaultValue={content.examplesTitle} maxLength={60} required className={input} />
                </label>
              )}
            </div>
          </>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-semibold text-indigo">Hero slides {aiPrefix("slide")}</h2>
            <p className="text-xs text-muted">
              Up to {MAX_SLIDES}. Upload an image or give a site path (/marketing/…, /uploads/…) or an https link. Mix women and men. Lower numbers show first.
            </p>
          </div>
          <label className={`${label} w-44`}>
            Seconds per slide
            <input name="intervalSeconds" type="number" min={MIN_INTERVAL} max={MAX_INTERVAL} defaultValue={content.intervalSeconds} className={input} />
          </label>
        </div>
        <ol className="space-y-3">
          {slideRows.map((slide, index) => (
            <li key={index} className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-[7rem_1fr]">
              {slide ? (
                <span className="relative block h-28 w-28">
                  {slide.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={slide.image} alt="" className="h-28 w-28 rounded-lg object-cover" />
                  ) : null}
                  {making(`slide:${index}`) ? <Making /> : null}
                </span>
              ) : (
                <span className="flex h-28 w-28 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted">New slide</span>
              )}
              <div className="grid gap-2 sm:grid-cols-[5rem_1fr]">
                <label className={label}>
                  Order
                  <input name={`slide${index}_order`} type="number" min={1} max={99} defaultValue={index + 1} className={input} />
                </label>
                <label className={label}>
                  Image path or link
                  <input key={slide?.image ?? ""} name={`slide${index}_image`} defaultValue={slide?.image ?? ""} placeholder="/uploads/banners/…" className={input} />
                  <input type="hidden" name={`slide${index}_imageWas`} value={slide?.image ?? ""} />
                </label>
                <span className="hidden sm:block" />
                <label className={label}>
                  Or upload an image
                  <input name={`slide${index}_file`} type="file" accept="image/*" className="mt-1 block w-full text-sm" />
                </label>
                <span className="hidden sm:block" />
                <label className={label}>
                  Description for screen readers
                  <input
                    name={`slide${index}_alt`}
                    defaultValue={slide?.alt ?? ""}
                    maxLength={140}
                    placeholder="A fitness creator in a gym"
                    className={input}
                  />
                </label>
                {current === "global" ? (
                  <>
                    <span className="hidden sm:block" />
                    <label className={label}>
                      City tags on the photo (up to 3, comma separated)
                      <input name={`slide${index}_tags`} defaultValue={slide?.tags.join(", ") ?? ""} placeholder="Houston, Lagos, Accra" className={input} />
                    </label>
                  </>
                ) : current === "brief" ? (
                  <>
                    <span className="hidden sm:block" />
                    <label className={label}>
                      {ownPage
                        ? "Example brief field for this photo (optional, e.g. tech). Every photo is shown in order; a tagged photo slides with a brief of that field."
                        : "Example brief field for this photo (e.g. tech). Untagged photos are not shown; each brief uses its field photo instead."}
                      <input name={`slide${index}_tags`} defaultValue={slide?.tags.join(", ") ?? ""} placeholder="tech" className={input} />
                    </label>
                  </>
                ) : null}
                {slide ? (
                  <>
                    <span className="hidden sm:block" />
                    <label className="flex items-center gap-2 text-sm text-indigo">
                      <input type="checkbox" name={`slide${index}_remove`} />
                      Remove this slide
                    </label>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
        <p className="text-xs text-muted">Save to get more empty rows.</p>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-indigo">Examples {ai("examples")}</h2>
        <p className="text-xs text-muted">{EXAMPLE_HELP[current]}</p>
        {current === "brief" ? null : (
          <label className={label}>
            One per line: Title | pairing line | image path (optional)
            <textarea
              name="examples"
              rows={5}
              defaultValue={exampleLinesText(content.examples)}
              placeholder={
                current === "global"
                  ? "One dish, three cities | Food influencers in three countries"
                  : "Gym launch week | Fitness influencer + local gym | /demo/categories/cat-fitness.jpg"
              }
              className={`${input} font-mono`}
            />
          </label>
        )}
      </section>
    </>
  );
}
