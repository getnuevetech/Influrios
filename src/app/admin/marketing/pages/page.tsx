import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { actionResetLandingContent, actionSaveLandingContent } from "@/app/admin/marketing/actions";
import { hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import {
  DEFAULT_CONTENT,
  LANDING_PAGES,
  MAX_INTERVAL,
  MAX_SLIDES,
  MIN_INTERVAL,
  exampleLinesText,
  getLandingContent,
  isLandingPageKey,
  type LandingPageKey,
} from "@/lib/marketing/content";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Landing pages" };

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";
const label = "block text-sm font-semibold text-indigo";

const EXAMPLE_HELP: Record<LandingPageKey, string> = {
  card: "The strip under the hero (up to 4 shown). Leave empty to make them from the demo accounts, mixing fields, brand deals and creator collaborations.",
  collab: "The example ticket beside the form, one per slide. Leave empty to make them from the demo accounts.",
  brief: "Example briefs are always made from the demo businesses and the influencers the pairing engine picks for them.",
  global: "The example line under the photo, one per slide (only the title is used). The word “three” is underlined.",
};

export default async function AdminLandingPagesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; saved?: string; reset?: string; error?: string }>;
}) {
  const session = await requireAdminPage("marketing");
  const canEdit = hasPermission(session, "marketing.edit");
  const params = await searchParams;
  const current: LandingPageKey = params.page && isLandingPageKey(params.page) ? params.page : "card";
  const meta = LANDING_PAGES.find((page) => page.key === current)!;
  const [content, row] = await Promise.all([
    getLandingContent(current),
    prisma.marketingPageContent.findUnique({ where: { page: current }, select: { updatedAt: true, updatedBy: true } }).catch(() => null),
  ]);
  const slideRows = [...content.slides, ...Array.from({ length: Math.max(0, Math.min(2, MAX_SLIDES - content.slides.length)) }, () => null)];
  return (
    <div className="max-w-4xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Landing pages</h1>
        <p className="mt-1 text-sm text-muted">
          Hero slides, headlines, buttons and examples for the four marketing pages. The hero changes slide on its own, pauses while
          a visitor points at it or types in the form, and stays still for visitors who turn motion off. Every save is written to the
          audit log.
        </p>
      </div>
      <nav className="flex flex-wrap gap-2" aria-label="Landing pages">
        {LANDING_PAGES.map((page) => (
          <Link
            key={page.key}
            href={`/admin/marketing/pages?page=${page.key}`}
            aria-current={page.key === current ? "page" : undefined}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${page.key === current ? "bg-indigo text-white" : "border border-border text-indigo hover:bg-[#F4F1FB]"}`}
          >
            {page.name}
          </Link>
        ))}
      </nav>
      {params.saved ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Saved. The page shows it now.</p> : null}
      {params.reset ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Back to the built-in content.</p> : null}
      {params.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{params.error}</p> : null}
      <p className="text-sm text-muted">
        <a href={meta.path} target="_blank" rel="noreferrer" className="font-semibold text-indigo underline">
          Open {meta.path}
        </a>{" "}
        · {row ? `Last saved ${row.updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC by ${row.updatedBy || "unknown"}.` : "Using the built-in content."}
      </p>
      <form action={actionSaveLandingContent} className="card-surface space-y-6 p-5">
        <input type="hidden" name="page" value={current} />
        <fieldset disabled={!canEdit} className="space-y-6">
          <section className="space-y-3">
            <h2 className="font-semibold text-indigo">Headline and button</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>
                Headline
                <input name="headline" defaultValue={content.headline} maxLength={80} required className={input} />
              </label>
              <label className={label}>
                Second line, in colour (optional)
                <input name="headlineAccent" defaultValue={content.headlineAccent} maxLength={60} className={input} />
              </label>
            </div>
            <label className={label}>
              Subheading
              <input name="subheading" defaultValue={content.subheading} maxLength={160} required className={input} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>
                Button label
                <input name="ctaLabel" defaultValue={content.ctaLabel} maxLength={40} required className={input} />
              </label>
              <label className={label}>
                Example section title
                <input name="examplesTitle" defaultValue={content.examplesTitle} maxLength={60} required className={input} />
              </label>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-semibold text-indigo">Hero slides</h2>
                <p className="text-xs text-muted">
                  Up to {MAX_SLIDES}. Upload an image or give a site path (/marketing/…, /uploads/…) or an https link. Mix women and men. Lower
                  numbers show first.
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
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={slide.image} alt="" className="h-28 w-28 rounded-lg object-cover" />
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
                      <input name={`slide${index}_image`} defaultValue={slide?.image ?? ""} placeholder="/uploads/banners/…" className={input} />
                    </label>
                    <span className="hidden sm:block" />
                    <label className={label}>
                      Or upload an image
                      <input name={`slide${index}_file`} type="file" accept="image/*" className="mt-1 block w-full text-sm" />
                    </label>
                    <span className="hidden sm:block" />
                    <label className={label}>
                      Description for screen readers
                      <input name={`slide${index}_alt`} defaultValue={slide?.alt ?? ""} maxLength={140} placeholder="A fitness creator in a gym" className={input} />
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
                          Example brief field for this photo (e.g. tech). Untagged photos are not shown; each brief uses its field photo instead.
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
            <h2 className="font-semibold text-indigo">Examples</h2>
            <p className="text-xs text-muted">{EXAMPLE_HELP[current]}</p>
            {current === "brief" ? null : (
              <label className={label}>
                One per line: Title | pairing line | image path (optional)
                <textarea
                  name="examples"
                  rows={5}
                  defaultValue={exampleLinesText(content.examples)}
                  placeholder={current === "global" ? "One dish, three cities | Food influencers in three countries" : "Gym launch week | Fitness influencer + local gym | /demo/categories/cat-fitness.jpg"}
                  className={`${input} font-mono`}
                />
              </label>
            )}
          </section>

          <button type="submit" className="rounded-lg bg-indigo px-4 py-2 text-sm font-semibold text-white">
            Save {meta.name.toLowerCase()}
          </button>
        </fieldset>
      </form>
      {canEdit && row ? (
        <form action={actionResetLandingContent} className="text-sm">
          <input type="hidden" name="page" value={current} />
          <button type="submit" className="text-muted underline">
            Reset {meta.name.toLowerCase()} to the built-in content ({DEFAULT_CONTENT[current].slides.length} slides)
          </button>
        </form>
      ) : null}
    </div>
  );
}
