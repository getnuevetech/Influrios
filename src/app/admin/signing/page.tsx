import { redirect } from "next/navigation";
import { requireAdminPage } from "@/app/admin/guard";

export const dynamic = "force-dynamic";

/** Document signing now lives on Contracts (tab Signing). */
export default async function AdminSigningPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  await requireAdminPage("signing");
  const params = await searchParams;
  const query = new URLSearchParams({ tab: "signing" });
  if (params.saved) query.set("saved", params.saved);
  if (params.error) query.set("error", params.error);
  redirect(`/admin/contracts?${query.toString()}`);
}
