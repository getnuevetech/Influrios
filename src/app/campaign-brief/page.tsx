import type { Metadata } from "next";
import { builtInLanding } from "@/lib/marketing/landing-pages";
import { CampaignBriefView } from "./view";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

function one(params: Params, key: string) {
  const value = params[key];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<Params> }): Promise<Metadata> {
  const params = await searchParams;
  const base = {
    title: "Build your influencer campaign · Influrios",
    description: "Turn your goals into an influencer campaign brief you can review and share, with influencers who fit it.",
  };
  return one(params, "r") || one(params, "step") ? { ...base, robots: { index: false, follow: false } } : base;
}

export default async function CampaignBriefPage({ searchParams }: { searchParams: Promise<Params> }) {
  return <CampaignBriefView searchParams={searchParams} landing={await builtInLanding("brief")} />;
}
