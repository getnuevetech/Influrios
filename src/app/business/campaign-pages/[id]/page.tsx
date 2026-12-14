import { CampaignEditorScreen } from "@/components/campaign-pages/screens";

export const dynamic = "force-dynamic";

export default async function EditCampaignPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  return <CampaignEditorScreen audience="business" pageId={id} searchParams={await searchParams} />;
}
