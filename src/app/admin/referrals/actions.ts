"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { saveReferralTracking } from "@/lib/referrals";

/** Turn referral sign-up tracking on or off (Marketing → Tracked links). Referrals carry no reward. */
export async function actionSaveReferralProgram(formData: FormData) {
  await requireAdminAction("referrals.edit");
  await saveReferralTracking(formData.get("enabled") === "1");
  revalidatePath("/admin/marketing/links");
  redirect("/admin/marketing/links?referrals=saved#referral-signups");
}
