import { redirect } from "next/navigation";
import { requireAnyAdminModule } from "@/app/admin/guard";

export const dynamic = "force-dynamic";

/** Finance is now the Exceptions and Refunds tabs of Money operations. Old links keep working. */
export default async function AdminFinancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireAnyAdminModule(["collab_finance", "marketplace"]);
  const query = await searchParams;
  const next = new URLSearchParams();
  next.set("tab", query.settlement || query.queued ? "refunds" : "exceptions");
  for (const key of ["error", "saved", "queued", "settlement"]) {
    const value = query[key];
    if (value) next.set(key, value);
  }
  redirect(`/admin/marketplace?${next.toString()}`);
}
