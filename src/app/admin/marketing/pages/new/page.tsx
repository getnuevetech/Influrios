import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { actionCreateLandingPage } from "@/app/admin/marketing/pages/landing-actions";
import { PresetFields } from "@/app/admin/marketing/pages/preset-fields";
import { hasPermission } from "@/lib/admin-auth";
import { getLandingContent } from "@/lib/marketing/content";
import { LANDING_TYPES, isLandingPageType } from "@/lib/marketing/landing-types";
import { appOrigin } from "@/lib/marketing/store";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · New landing page" };

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";
const label = "block text-sm font-semibold text-indigo";
const tile = "group cursor-pointer overflow-hidden rounded-2xl border-2 border-border bg-white has-[:checked]:border-violet has-[:checked]:ring-4 has-[:checked]:ring-[#EDE9FE]";

type Params = { guide?: string; type?: string; name?: string; slug?: string; audience?: string; error?: string };

export default async function NewLandingPage({ searchParams }: { searchParams: Promise<Params> }) {
  const session = await requireAdminPage("marketing");
  const canEdit = hasPermission(session, "marketing.edit");
  const params = await searchParams;
  const picked = params.type && isLandingPageType(params.type) ? params.type : "collab";
  const guide = params.guide === "blank" || params.guide === "ai" || (params.guide && isLandingPageType(params.guide)) ? params.guide : picked;
  const thumbs = await Promise.all(LANDING_TYPES.map(async (type) => (await getLandingContent(type.key)).slides[0]?.image ?? ""));
  const host = appOrigin().replace(/^https?:\/\//, "");
  return (
    <div className="max-w-5xl space-y-5">
      <div>
        <Link href="/admin/marketing/pages" className="text-sm text-violet underline">
          ← All landing pages
        </Link>
        <h1 className="font-display text-2xl font-bold text-indigo">New landing page</h1>
        <p className="mt-1 text-sm text-muted">
          Pick a starting point. It only fills in a first layout: every section, design and word stays yours to change, and nothing links the page back
          to it. The page starts as a draft that only admins can open; nothing is public until you publish it.
        </p>
      </div>
      {params.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{params.error}</p> : null}
      <form action={actionCreateLandingPage} className="space-y-5">
        <fieldset disabled={!canEdit} className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className={tile}>
              <input type="radio" name="guide" value="blank" defaultChecked={guide === "blank"} className="sr-only" />
              <span className="flex h-32 items-center justify-center bg-[#F4F1FB] font-display text-4xl text-[#C9C3E6]">+</span>
              <span className="block p-3">
                <span className="block font-semibold text-indigo">Blank page</span>
                <span className="block text-xs text-muted">A hero and the sign-up form; add the rest.</span>
              </span>
            </label>
            {LANDING_TYPES.map((type, index) => (
              <label key={type.key} className={tile}>
                <input type="radio" name="guide" value={type.key} defaultChecked={type.key === guide} className="sr-only" />
                {thumbs[index] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumbs[index]} alt="" className="h-32 w-full object-cover" />
                ) : (
                  <span className="block h-32 bg-[#F4F1FB]" />
                )}
                <span className="block p-3">
                  <span className="block font-semibold text-indigo">Start like {type.path}</span>
                  <span className="block text-xs text-muted">{type.line}</span>
                  <span className="mt-1 inline-block rounded-full bg-[#EDE9FE] px-2 py-0.5 text-[11px] font-bold text-[#6D28D9]">Guide only</span>
                </span>
              </label>
            ))}
            <label className={tile}>
              <input type="radio" name="guide" value="ai" defaultChecked={guide === "ai"} className="sr-only" />
              <span className="flex h-32 items-center justify-center bg-[linear-gradient(135deg,#6D28D9,#0E1440)] font-display text-2xl font-bold text-white">✦ AI</span>
              <span className="block p-3">
                <span className="block font-semibold text-indigo">Let the AI design it</span>
                <span className="block text-xs text-muted">The AI picks the sections, designs, colours, words and photos for the people you describe below.</span>
              </span>
            </label>
          </div>
          <div className="card-surface grid gap-4 p-5 md:grid-cols-2">
            <label className={label}>
              Name (for admins)
              <input name="name" required maxLength={80} defaultValue={params.name ?? ""} placeholder="Fitness creators in Lagos" className={input} />
            </label>
            <label className={label}>
              Address
              <span className="mt-1 flex items-center rounded-lg border border-border bg-white px-3 text-sm font-normal text-indigo">
                <span className="text-muted">{host}/</span>
                <input name="slug" required maxLength={60} defaultValue={params.slug ?? ""} placeholder="fitness-lagos" className="w-full py-2 outline-none" />
              </span>
              <span className="mt-1 block text-xs font-normal text-muted">One part only: lower case letters, numbers and dashes.</span>
            </label>
            <label className={`${label} md:col-span-2`}>
              Who is this page for, and what should it say?
              <textarea
                name="audience"
                rows={3}
                maxLength={600}
                defaultValue={params.audience ?? ""}
                placeholder="Fitness and wellness influencers in Lagos who want to work with local gyms, juice bars and sportswear shops."
                className={input}
              />
              <span className="mt-1 block text-xs font-normal text-muted">The AI writes for these people; kept with the page as your note for later edits.</span>
            </label>
            <PresetFields presets={{}} />
            <label className={label}>
              Sign-up form on this page
              <select name="type" defaultValue={picked} className={input}>
                {LANDING_TYPES.map((type) => (
                  <option key={type.key} value={type.key}>
                    {type.label}: {type.line.toLowerCase()}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs font-normal text-muted">After sending it, visitors get that form&apos;s results. You can change it later.</span>
            </label>
            <label className="flex items-start gap-2 rounded-xl bg-[#F3E8FF] px-3 py-2 text-sm text-indigo md:col-span-2">
              <input type="checkbox" name="ai" defaultChecked className="mt-1" />
              <span>
                <span className="font-semibold">Draft the words and photos with AI</span>
                <span className="block text-xs text-muted">
                  For a page that starts like a built-in page, the AI rewrites every section for the people above and makes new photos in the background.
                  Each section stays yours to change.
                </span>
              </span>
            </label>
          </div>
          <button type="submit" className="btn-primary">
            Create draft and open the builder
          </button>
        </fieldset>
      </form>
    </div>
  );
}
