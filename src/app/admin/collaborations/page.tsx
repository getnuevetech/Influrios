import { redirect } from "next/navigation";
import { requireAdminPage } from "@/app/admin/guard";

export const dynamic = "force-dynamic";

/** Proposals now live on Deals (tab Proposals); their rules are on Plans & features. */
export default async function AdminCollaborationsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  await requireAdminPage("collaborations");
  const params = await searchParams;
  const query = new URLSearchParams({ view: "proposals" });
  if (params.saved) query.set("saved", params.saved);
  if (params.error) query.set("error", params.error);
  redirect(`/admin/deals?${query.toString()}`);
}
