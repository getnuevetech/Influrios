import { redirect } from "next/navigation";
import { requireAdminPage } from "@/app/admin/guard";

export const dynamic = "force-dynamic";

/** Referrals are sign-up tracking on Marketing → Tracked links now. Old links keep working. */
export default async function AdminReferralsPage() {
  await requireAdminPage("referrals");
  redirect("/admin/marketing/links#referral-signups");
}
