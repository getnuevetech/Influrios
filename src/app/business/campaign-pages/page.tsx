import { CampaignListScreen } from "@/components/campaign-pages/screens";

export const dynamic = "force-dynamic";

export default async function CampaignPagesList({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <CampaignListScreen audience="business" searchParams={await searchParams} />;
}
