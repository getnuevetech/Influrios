"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { markAllNoticesRead } from "@/lib/account-notices";
import { getAccountSession } from "@/lib/accounts";
import { noticeReturnPath } from "@/lib/notice-filters";

/** "Mark all as read": clears the unread flag on every notice. Action required is untouched. */
export async function actionMarkAllNoticesRead(formData: FormData) {
  const back = noticeReturnPath(formData.get("back"));
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(back)}`);
  await markAllNoticesRead(account.id).catch(() => 0);
  // The bell lives in the shared member layout: refresh it with the page.
  revalidatePath("/", "layout");
  redirect(back);
}
