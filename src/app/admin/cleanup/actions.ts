"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { applyCleanup } from "@/lib/test-data-cleanup";

export async function actionApplyCleanup(formData: FormData) {
  const session = await requireAdminAction("accounts.cleanup");
  const ids = (key: string) => formData.getAll(key).map(String).filter(Boolean);
  const result = await applyCleanup(
    { listings: ids("listing"), accounts: ids("account"), shortLinks: ids("shortLink"), optIns: ids("optIn") },
    session.email,
  );
  for (const path of ["/admin/cleanup", "/admin/marketplace-listings", "/admin/accounts", "/admin/short-links", "/admin/matching", "/collaboration"]) {
    revalidatePath(path);
  }
  redirect(
    `/admin/cleanup?done=${encodeURIComponent(
      `${result.listings} listings closed, ${result.accounts} accounts suspended, ${result.shortLinks} short links suspended, ${result.optIns} sample opt-ins removed`,
    )}`,
  );
}
