import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { GetYourCardView } from "@/app/get-your-card/view";
import { CollabIdeasView } from "@/app/collab-ideas/view";
import { CampaignBriefView } from "@/app/campaign-brief/view";
import { GlobalCollabView } from "@/app/global-collab/view";
import { TrafficBeacon } from "@/components/marketing/traffic-beacon";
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
  const admin = await getAdminSession().catch(() => null);
  return admin && hasPermission(admin, "marketing.view") ? { page, preview: true } : null;
}

function one(params: Params, key: string) {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export async function generateMetadata({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Params> }): Promise<Metadata> {
  const loaded = await load((await params).slug);
  if (!loaded) return {};
  const { page, preview } = loaded;
  const query = await searchParams;
  const intro = page.content.intro;
  const base = {
    title: page.seoTitle || `${[intro.headline, intro.headlineAccent].filter(Boolean).join(" ")} · Influrios`,
    description: page.seoDescription || intro.subheading,
  };
  // Previews, results and sign-in steps are private to the visitor.
  return preview || one(query, "r") || one(query, "step") ? { ...base, robots: { index: false, follow: false } } : base;
}

export default async function AdminLandingPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Params> }) {
  const loaded = await load((await params).slug);
  if (!loaded) notFound();
  const { page, preview } = loaded;
  const View = VIEWS[page.type];
  // The editor's preview frame (?admin_preview=1) is not a visit.
  const framed = Boolean(one(await searchParams, "admin_preview"));
  return (
    <>
      {preview ? (
        <p className="bg-[#FEF3C7] px-4 py-2 text-center text-sm font-semibold text-[#92400E]" role="status">
          Preview: this page is {page.status === "draft" ? "a draft" : "turned off"}. Only admins can open it.
        </p>
      ) : null}
      <View searchParams={searchParams} landing={viewFor(page)} />
      {preview || framed ? null : <TrafficBeacon page={landingType(page.type)!.funnel} landing={page.id} />}
    </>
  );
}
