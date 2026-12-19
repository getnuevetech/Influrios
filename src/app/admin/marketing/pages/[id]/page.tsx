import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminPage } from "@/app/admin/guard";
import { SectionsArea } from "./sections-area";
import { sectionPhotosSince } from "@/lib/marketing/sections-ai";
import { actionDuplicateLandingPage, actionSetLandingPageStatus } from "@/app/admin/marketing/pages/landing-actions";
import { hasPermission } from "@/lib/admin-auth";
import { landingPageById, landingPageStats } from "@/lib/marketing/landing-pages";
import { landingType } from "@/lib/marketing/landing-types";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { appOrigin } from "@/lib/marketing/store";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Edit landing page" };


const STATUS_NOTE = {
  draft: "Draft: only admins can open it.",
  live: "Live: anyone with the address can open it.",
  off: "Turned off: visitors get page not found; admins can still open it.",
} as const;

type Params = { saved?: string; created?: string; status?: string; error?: string; published?: string; discarded?: string };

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
          {path} · Sign-up form: {type.label} · {STATUS_NOTE[page.status]} · Last 30 days: {numbers.visits} visits, {numbers.saved} saved.
        </p>
      </div>
      {query.created ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Draft made. Edit it below, then publish.</p> : null}
      {query.published ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Changes published. Visitors see them now.</p> : null}
      {query.discarded ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Unpublished changes discarded.</p> : null}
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
      <SectionsArea page={page} canEdit={canEdit} photosSince={await sectionPhotosSince(page.id)} />
    </div>
  );
}
