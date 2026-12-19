import { redirect } from "next/navigation";
import { requireAdminPage } from "@/app/admin/guard";

export const dynamic = "force-dynamic";

/** Search is now the Search index tab of Taxonomy & search. Old links keep working. */
export default async function AdminSearchPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  await requireAdminPage("search");
  const params = await searchParams;
  const next = new URLSearchParams({ tab: "search" });
  if (params.saved) next.set("saved", params.saved);
  if (params.error) next.set("error", params.error);
  redirect(`/admin/taxonomy?${next.toString()}`);
}
