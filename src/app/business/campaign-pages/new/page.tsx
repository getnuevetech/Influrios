import { CampaignEditorScreen } from "@/components/campaign-pages/screens";

export const dynamic = "force-dynamic";

export default async function NewCampaignPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <CampaignEditorScreen audience="business" pageId={null} searchParams={await searchParams} />;
}
