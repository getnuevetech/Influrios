import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminPage } from "@/app/admin/guard";
import { LandingContentFields } from "@/app/admin/marketing/pages/content-fields";
import {
  actionDeleteLandingPage,
  actionDuplicateLandingPage,
  actionSaveLandingPage,
  actionSetLandingPageStatus,
} from "@/app/admin/marketing/pages/landing-actions";
import { PresetFields } from "@/app/admin/marketing/pages/preset-fields";
import { hasPermission } from "@/lib/admin-auth";
import { landingPageById, landingPageStats } from "@/lib/marketing/landing-pages";
import { landingType } from "@/lib/marketing/landing-types";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { appOrigin } from "@/lib/marketing/store";
import { PreviewFrame } from "./preview-frame";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Edit landing page" };

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";
const label = "block text-sm font-semibold text-indigo";

const STATUS_NOTE = {
  draft: "Draft: only admins can open it.",
  live: "Live: anyone with the address can open it.",
  off: "Turned off: visitors get page not found; admins can still open it.",
} as const;

type Params = { saved?: string; created?: string; status?: string; error?: string };

export default async function EditLandingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const session = await requireAdminPage("marketing");
  const canEdit = hasPermission(session, "marketing.edit");
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const page = await landingPageById(id);
  if (!page) notFound();
  const type = landingType(page.type)!;
  const [settings, stats] = await Promise.all([getIntakeSettings(), landingPageStats(30)]);
  const numbers = stats.get(page.id) ?? { visits: 0, saved: 0 };
  const path = `/${page.slug}`;
  const typeOn = settings[type.switchKey];
  return (
    <div className="space-y-5">
      <div>
        <Link href="/admin/marketing/pages" className="text-sm text-violet underline">
          ← All landing pages
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-bold text-indigo">{page.name}</h1>
          <span className="rounded-full bg-[#F1F1F5] px-2.5 py-0.5 text-xs font-semibold text-indigo">{STATUS_NOTE[page.status].split(":")[0]}</span>
        </div>
        <p className="mt-1 text-sm text-muted">
          {appOrigin().replace(/^https?:\/\//, "")}
          {path} · {type.label}, works like {type.path} · {STATUS_NOTE[page.status]} · Last 30 days: {numbers.visits} visits, {numbers.saved} saved.
        </p>
      </div>
      {query.created ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Draft made. Edit it below, then publish.</p> : null}
      {query.saved ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Saved.{page.status === "live" ? " The live page shows it now." : ""}</p> : null}
      {query.status ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">{STATUS_NOTE[page.status]}</p> : null}
      {query.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{query.error}</p> : null}
      {typeOn ? null : (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {type.label} pages are switched off in{" "}
          <Link href="/admin/marketing/settings" className="underline">
            Marketing settings
          </Link>
          , so this page shows page not found to everyone until that is on.
        </p>
      )}
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          {page.status !== "live" ? (
            <form action={actionSetLandingPageStatus}>
              <input type="hidden" name="id" value={page.id} />
              <input type="hidden" name="status" value="live" />
              <button type="submit" className="rounded-lg bg-[#16A34A] px-4 py-2 text-sm font-semibold text-white">
                Publish
              </button>
            </form>
          ) : (
            <form action={actionSetLandingPageStatus}>
              <input type="hidden" name="id" value={page.id} />
              <input type="hidden" name="status" value="off" />
              <button type="submit" className="btn-secondary">
                Turn off
              </button>
            </form>
          )}
          {page.status === "off" ? (
            <form action={actionSetLandingPageStatus}>
              <input type="hidden" name="id" value={page.id} />
              <input type="hidden" name="status" value="draft" />
              <button type="submit" className="btn-secondary">
                Back to draft
              </button>
            </form>
          ) : null}
          <form action={actionDuplicateLandingPage}>
            <input type="hidden" name="from" value={page.id} />
            <button type="submit" className="btn-secondary">
              Duplicate
            </button>
          </form>
          <Link href={`/admin/marketing/links`} className="text-sm text-violet underline">
            Make a tracked link
          </Link>
        </div>
      ) : null}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <form action={actionSaveLandingPage} className="card-surface space-y-6 p-5">
          <input type="hidden" name="id" value={page.id} />
          <fieldset disabled={!canEdit} className="space-y-6">
            <section className="grid gap-3 md:grid-cols-2">
              <h2 className="font-semibold text-indigo md:col-span-2">Page</h2>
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
                <input name="seoTitle" maxLength={70} defaultValue={page.seoTitle} placeholder="The headline is used when empty" className={input} />
              </label>
              <label className={label}>
                Search engine description (optional)
                <input name="seoDescription" maxLength={160} defaultValue={page.seoDescription} placeholder="The subtitle is used when empty" className={input} />
              </label>
              <label className={`${label} md:col-span-2`}>
                Who is this page for (your note)
                <textarea name="audience" rows={2} maxLength={600} defaultValue={page.audience} className={input} />
              </label>
              <PresetFields presets={page.presets} />
            </section>
            <LandingContentFields type={page.type} content={page.content} path={path} />
            <button type="submit" className="rounded-lg bg-indigo px-4 py-2 text-sm font-semibold text-white">
              Save page
            </button>
          </fieldset>
        </form>
        <div className="space-y-4 xl:sticky xl:top-4">
          <PreviewFrame src={path} version={page.updatedAt.toISOString()} />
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
      </div>
    </div>
  );
}
