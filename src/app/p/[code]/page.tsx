import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CampaignPageView } from "@/components/campaign-pages/page-view";
import { CampaignPublicLayout } from "@/components/campaign-pages/public-layout";
import { CampaignVisitBeacon } from "@/components/campaign-pages/visit-beacon";
import { loadPublicCampaign } from "@/lib/campaign-pages/public";
import { cleanPlacementCode } from "@/lib/campaign-pages/tracking";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ code: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const view = await loadPublicCampaign(code).catch(() => ({ kind: "missing" as const }));
  if (view.kind === "live") {
    return {
      title: view.content.headline || view.content.name,
      description: view.content.summary.slice(0, 160),
      openGraph: view.imageUrl ? { images: [view.imageUrl] } : undefined,
    };
  }
  return { title: "Campaign page", robots: { index: false, follow: false } };
}

/** Pages that can't show the campaign still use the campaign frame, without the platform menu. */
function Message({
  title,
  text,
  ownerName = "",
  pageName = "",
  ownerImageUrl = "",
  code = "",
  branding = "visible",
}: {
  branding?: "visible" | "reduced" | "minimal";
  title: string;
  text: string;
  ownerName?: string;
  pageName?: string;
  ownerImageUrl?: string;
  code?: string;
}) {
  const body = (
    <div className="mx-auto max-w-xl px-6 py-20 text-center">
      <h1 className="text-2xl font-extrabold text-indigo">{title}</h1>
      <p className="mt-2 text-[#4E5872]">{text}</p>
    </div>
  );
  return (
    <CampaignPublicLayout ownerName={ownerName || "Campaign page"} pageName={pageName} ownerImageUrl={ownerImageUrl} code={code} branding={branding}>
      {body}
    </CampaignPublicLayout>
  );
}

export default async function PublicCampaignPage({ params, searchParams }: Props) {
  const { code } = await params;
  const query = (await searchParams) ?? {};
  const placement = cleanPlacementCode(typeof query.s === "string" ? query.s : "") ?? "";
  const view = await loadPublicCampaign(code);
  if (view.kind === "missing") notFound();
  if (view.kind === "unavailable") return <Message title="This page is unavailable" text="This campaign page can't be shown right now." code={code} />;
  if (view.kind === "upcoming") {
    return (
      <Message
        title="Coming soon"
        pageName={view.title}
        text={`This campaign starts on ${view.startsOn}. Check back then.`}
        ownerName={view.ownerName}
        ownerImageUrl={view.ownerImageUrl}
        code={view.code}
        branding={view.branding}
      />
    );
  }
  // The button goes through /p/{code}/go so the click is counted, keeping the link it was shared with.
  const ctaHref = view.kind === "live" ? `/p/${view.code}/go${placement ? `?s=${placement}` : ""}` : view.content.ctaUrl;
  const note = view.kind === "paused" ? "This campaign is paused right now." : view.kind === "ended" ? "This campaign has ended." : undefined;
  return (
    <CampaignPublicLayout ownerName={view.ownerName} pageName={view.content.name} ownerImageUrl={view.ownerImageUrl} code={view.code} branding={view.branding}>
      <div className="md:hidden">
        <CampaignPageView content={view.content} ownerName={view.ownerName} imageUrl={view.imageUrl} device="mobile" ctaHref={ctaHref} disabledNote={note} />
      </div>
      <div className="hidden md:block md:py-6">
        <CampaignPageView content={view.content} ownerName={view.ownerName} imageUrl={view.imageUrl} device="desktop" ctaHref={ctaHref} disabledNote={note} />
      </div>
      {view.kind === "live" ? <CampaignVisitBeacon code={view.code} placement={placement} /> : null}
    </CampaignPublicLayout>
  );
}
