import { CampaignAnalyticsScreen } from "@/components/campaign-pages/screens";

export const dynamic = "force-dynamic";

export default async function CampaignPageAnalytics({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  return <CampaignAnalyticsScreen audience="business" pageId={id} searchParams={await searchParams} />;
}
