import { redirect } from "next/navigation";
import { requireAdminPage } from "@/app/admin/guard";

export const dynamic = "force-dynamic";

/**
 * Collaboration operations was removed: dual approval is on Trust, mentorship on Plans & features, guest limits on
 * Guest gates, application expiry on the Opportunity board, run-now checks on Jobs.
 */
export default async function AdminCollaborationOpsPage() {
  await requireAdminPage("collab_finance");
  redirect("/admin/marketplace?tab=exceptions");
}
