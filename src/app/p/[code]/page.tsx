import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CampaignPageView } from "@/components/campaign-pages/page-view";
import { loadPublicCampaign } from "@/lib/campaign-pages/public";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ code: string }> };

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

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-[#F5F7FB] px-4 py-8">
      <div className="mx-auto max-w-4xl overflow-hidden rounded-3xl border border-[#E6ECF7] bg-white shadow-sm">{children}</div>
    </main>
  );
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <Frame>
      <div className="px-6 py-16 text-center">
        <h1 className="text-2xl font-extrabold text-indigo">{title}</h1>
        <p className="mt-2 text-[#4E5872]">{text}</p>
        <Link href="/" className="mt-6 inline-block text-sm font-semibold text-violet hover:underline">
          Go to Influrios
        </Link>
      </div>
    </Frame>
  );
}

export default async function PublicCampaignPage({ params }: Props) {
  const { code } = await params;
  const view = await loadPublicCampaign(code);
  if (view.kind === "missing") notFound();
  if (view.kind === "unavailable") return <Message title="This page is unavailable" text="This campaign page can't be shown right now." />;
  if (view.kind === "upcoming") {
    return <Message title={`${view.ownerName}${view.title ? `: ${view.title}` : ""}`} text={`This campaign starts on ${view.startsOn}. Check back then.`} />;
  }
  const note = view.kind === "paused" ? "This campaign is paused right now." : view.kind === "ended" ? "This campaign has ended." : undefined;
  return (
    <main className="min-h-screen bg-[#F5F7FB] sm:px-4 sm:py-8">
      <div className="mx-auto max-w-4xl overflow-hidden bg-white sm:rounded-3xl sm:border sm:border-[#E6ECF7] sm:shadow-sm">
        <div className="md:hidden">
          <CampaignPageView content={view.content} ownerName={view.ownerName} imageUrl={view.imageUrl} device="mobile" ctaHref={view.content.ctaUrl} disabledNote={note} />
        </div>
        <div className="hidden md:block">
          <CampaignPageView content={view.content} ownerName={view.ownerName} imageUrl={view.imageUrl} device="desktop" ctaHref={view.content.ctaUrl} disabledNote={note} />
        </div>
      </div>
      <p className="mx-auto mt-4 max-w-4xl px-4 text-center text-xs text-[#8A93A8]">
        Made with Influrios ·{" "}
        <Link href={`/support?topic=${encodeURIComponent("Report a problem")}&ref=${encodeURIComponent(`campaign-page:${view.code}`)}`} className="underline">
          Report this page
        </Link>
      </p>
    </main>
  );
}
