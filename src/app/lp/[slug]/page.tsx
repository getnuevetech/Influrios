import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { GetYourCardView } from "@/app/get-your-card/view";
import { CollabIdeasView } from "@/app/collab-ideas/view";
import { CampaignBriefView } from "@/app/campaign-brief/view";
import { GlobalCollabView } from "@/app/global-collab/view";
import { LandingSections } from "@/components/marketing/landing-sections";
import { TrafficBeacon } from "@/components/marketing/traffic-beacon";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { newSection, themeFor, visibleSections, type LandingSection } from "@/lib/marketing/sections";
import { FormFocus } from "./form-focus";
import { getAdminSession, hasPermission } from "@/lib/admin-auth";
import type { LandingPageKey } from "@/lib/marketing/content";
import { landingPageBySlug, viewFor, type LandingPageRow } from "@/lib/marketing/landing-pages";
import { cleanSlug, landingType } from "@/lib/marketing/landing-types";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

const VIEWS: Record<LandingPageKey, typeof GetYourCardView> = {
  card: GetYourCardView,
  collab: CollabIdeasView,
  brief: CampaignBriefView,
  global: GlobalCollabView,
};

/**
 * A landing page an admin made in Marketing > Landing pages, at influrios.com/{slug}: next.config.ts sends a
 * one-part address here (a fallback rewrite) only when no route or file of the site answers it, and reserved
 * addresses can't be saved. The middleware sends /lp/{slug} itself to /{slug}. Live pages are public; drafts and pages turned off open only for admins who
 * can see Marketing, as a preview.
 */
async function load(slug: string): Promise<{ page: LandingPageRow; preview: boolean } | null> {
  const clean = cleanSlug(slug);
  if (!clean || clean !== slug) return null;
  const page = await landingPageBySlug(clean);
  if (!page) return null;
  if (page.status === "live") return { page, preview: false };
  return (await canPreview()) ? { page, preview: true } : null;
}

async function canPreview() {
  const admin = await getAdminSession().catch(() => null);
  return Boolean(admin && hasPermission(admin, "marketing.view"));
}

function one(params: Params, key: string) {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/**
 * Every admin page draws its own sections for the landing itself and its form step (?step=form, a form error
 * or values passed in); it never shows a built-in page. Results, codes and sign-in steps (?r=, ?d=, ?member=,
 * other steps) are the funnel's own screens, as on the built-in page.
 */
function showsSections(params: Params) {
  if (one(params, "r") || one(params, "d") || one(params, "member")) return false;
  const step = one(params, "step");
  return !step || step === "form";
}

/** Whether the visitor came for the form, so the page opens at it. */
function wantsForm(params: Params) {
  return Boolean(one(params, "step") || one(params, "error"));
}

function heroOf(sections: LandingSection[]) {
  return visibleSections(sections).find((section) => section.kind === "hero") ?? visibleSections(sections)[0];
}

export async function generateMetadata({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Params> }): Promise<Metadata> {
  const loaded = await load((await params).slug);
  if (!loaded) return {};
  const { page, preview } = loaded;
  const query = await searchParams;
  const intro = page.content.intro;
  const hero = heroOf(page.sections);
  const headline = hero ? [hero.title, hero.accent] : [intro.headline, intro.headlineAccent];
  const base = {
    title: page.seoTitle || `${headline.filter(Boolean).join(" ")} · Influrios`,
    description: page.seoDescription || (hero ? hero.line.slice(0, 160) : intro.subheading),
  };
  // Previews, results and sign-in steps are private to the visitor.
  return preview || one(query, "r") || one(query, "step") ? { ...base, robots: { index: false, follow: false } } : base;
}

export default async function AdminLandingPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Params> }) {
  const loaded = await load((await params).slug);
  if (!loaded) notFound();
  const { page, preview } = loaded;
  const View = VIEWS[page.type];
  const query = await searchParams;
  // The editor's preview frame (?admin_preview=1) is not a visit.
  const framed = Boolean(one(query, "admin_preview"));
  // The builder's preview of a live page's unpublished edits (?draft=1), for admins only.
  const draft = one(query, "draft") === "1" && page.draftSections ? await canPreview() : false;
  const chosen = draft ? page.draftSections! : page.sections;
  // A page whose sections were all removed or hidden still shows its sign-up form.
  const sections = visibleSections(chosen).length ? chosen : [newSection("form")];
  const theme = draft ? page.draftTheme || page.theme : page.theme;
  if (showsSections(query)) {
    // The page's sign-up form belongs to its funnel, which has its own switch in Marketing settings.
    const settings = await getIntakeSettings();
    if (!settings[landingType(page.type)!.switchKey]) notFound();
    return (
      <>
        {preview ? <PreviewNote status={page.status} /> : null}
        {draft ? <DraftNote /> : null}
        <LandingSections sections={sections} theme={themeFor(theme)} landing={viewFor(page)} params={query} error={one(query, "error").slice(0, 300)} />
        {wantsForm(query) ? <FormFocus /> : null}
        {preview || framed || draft ? null : <TrafficBeacon page={landingType(page.type)!.funnel} landing={page.id} />}
      </>
    );
  }
  return (
    <>
      {preview ? <PreviewNote status={page.status} /> : null}
      <View searchParams={searchParams} landing={viewFor(page)} />
      {preview || framed ? null : <TrafficBeacon page={landingType(page.type)!.funnel} landing={page.id} />}
    </>
  );
}

function PreviewNote({ status }: { status: LandingPageRow["status"] }) {
  return (
    <p className="bg-[#FEF3C7] px-4 py-2 text-center text-sm font-semibold text-[#92400E]" role="status">
      Preview: this page is {status === "draft" ? "a draft" : "turned off"}. Only admins can open it.
    </p>
  );
}

function DraftNote() {
  return (
    <p className="bg-[#EDE9FE] px-4 py-2 text-center text-sm font-semibold text-[#5B21B6]" role="status">
      Preview of unpublished changes. Visitors still see the published page.
    </p>
  );
}
