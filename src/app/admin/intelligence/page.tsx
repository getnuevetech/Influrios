import { redirect } from "next/navigation";
import { requireAdminPage } from "@/app/admin/guard";

export const dynamic = "force-dynamic";

/** Intelligence is now the Insights tab of Managed matching. Old links keep working. */
export default async function AdminIntelligencePage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  await requireAdminPage("intelligence");
  const { saved } = await searchParams;
  redirect(`/admin/matching?tab=insights${saved ? "&saved=1" : ""}`);
}
