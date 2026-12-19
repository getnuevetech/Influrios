import { actionDeleteLandingPage } from "@/app/admin/marketing/pages/landing-actions";
import { PresetFields } from "@/app/admin/marketing/pages/preset-fields";
import { actionDiscardSectionDraft, actionPublishSectionDraft, actionSaveLandingSettings } from "@/app/admin/marketing/pages/section-actions";
import type { LandingPageRow } from "@/lib/marketing/landing-pages";
import { LANDING_TYPES } from "@/lib/marketing/landing-types";
import { SectionBuilder } from "./section-builder";

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";
const label = "block text-sm font-semibold text-indigo";

/**
 * The editor of an admin landing page (every one has its own sections): the section builder, publishing a live page's
 * changes, and the page's settings (name, address, search engine words, sign-up form and its starting choices).
 */
export function SectionsArea({ page, canEdit, photosSince }: { page: LandingPageRow; canEdit: boolean; photosSince: string }) {
  const live = page.status === "live";
  const pending = live && page.draftSections !== null;
  return (
    <div className="space-y-4">
      {pending && canEdit ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-[#EDE9FE] px-4 py-3 text-sm text-[#4C1D95]">
          <span className="font-semibold">This live page has unpublished changes.</span>
          <form action={actionPublishSectionDraft}>
            <input type="hidden" name="id" value={page.id} />
            <button type="submit" className="rounded-lg bg-[#16A34A] px-4 py-2 font-semibold text-white">
              Publish changes
            </button>
          </form>
          <form action={actionDiscardSectionDraft}>
            <input type="hidden" name="id" value={page.id} />
            <button type="submit" className="btn-secondary">
              Discard changes
            </button>
          </form>
        </div>
      ) : null}
      <SectionBuilder
        // A reload after publishing or discarding starts the builder from what is now saved.
        key={`${page.updatedAt.toISOString()}:${pending}`}
        pageId={page.id}
        path={`/${page.slug}`}
        live={live}
        initialSections={pending ? page.draftSections! : page.sections}
        initialTheme={pending && page.draftTheme ? page.draftTheme : page.theme}
        hasDraft={pending}
        canEdit={canEdit}
        audience={page.audience}
        photosSince={photosSince}
      />
      <details className="card-surface p-5" open={false}>
        <summary className="cursor-pointer font-semibold text-indigo">Page settings: name, address, search engines, sign-up form</summary>
        <form action={actionSaveLandingSettings} className="mt-4">
          <input type="hidden" name="id" value={page.id} />
          <fieldset disabled={!canEdit} className="grid gap-3 md:grid-cols-2">
            <label className={label}>
              Name (for admins)
              <input name="name" required maxLength={80} defaultValue={page.name} className={input} />
            </label>
            <label className={label}>
              Address
              <span className="mt-1 flex items-center rounded-lg border border-border bg-white px-3 text-sm font-normal text-indigo">
                <span className="text-muted">/</span>
                <input name="slug" required maxLength={60} defaultValue={page.slug} className="w-full py-2 outline-none" />
              </span>
              <span className="mt-1 block text-xs font-normal text-muted">Changing it breaks links already shared with the old address.</span>
            </label>
            <label className={label}>
              Search engine title (optional)
              <input name="seoTitle" maxLength={70} defaultValue={page.seoTitle} placeholder="The hero headline is used when empty" className={input} />
            </label>
            <label className={label}>
              Search engine description (optional)
              <input name="seoDescription" maxLength={160} defaultValue={page.seoDescription} placeholder="The hero text is used when empty" className={input} />
            </label>
            <label className={label}>
              Sign-up form on this page
              <select name="form" defaultValue={page.type} className={input}>
                {LANDING_TYPES.map((type) => (
                  <option key={type.key} value={type.key}>
                    {type.label}: {type.line.toLowerCase()}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs font-normal text-muted">After sending it, visitors get that form&apos;s results, as on {LANDING_TYPES.find((type) => type.key === page.type)?.path}.</span>
            </label>
            <label className={label}>
              Who is this page for (your note, used by the AI)
              <textarea name="audience" rows={2} maxLength={600} defaultValue={page.audience} className={input} />
            </label>
            <PresetFields presets={page.presets} />
            <div className="md:col-span-2">
              <button type="submit" className="rounded-lg bg-indigo px-4 py-2 text-sm font-semibold text-white">
                Save settings
              </button>
            </div>
          </fieldset>
        </form>
      </details>
      {canEdit ? (
        <form action={actionDeleteLandingPage} className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="id" value={page.id} />
          <span className="text-muted">Delete this page: type delete</span>
          <input name="confirm" placeholder="delete" aria-label="Type delete to confirm" className="w-20 rounded border border-border px-2 py-1" />
          <button type="submit" className="text-[#B42318] underline">
            Delete
          </button>
        </form>
      ) : null}
    </div>
  );
}
