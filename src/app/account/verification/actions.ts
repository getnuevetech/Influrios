"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";

/** A member asks Influrios to check a payment verification task again. Member action, not an admin one. */
export async function actionRecheckVerification(formData: FormData) {
  const { getAccountSession } = await import("@/lib/accounts");
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/account/verification");
  const checkKey = String(formData.get("checkKey") ?? "").trim();
  const role = String(formData.get("role") ?? "paying_business");
  if (!checkKey) redirect("/account/verification?error=" + encodeURIComponent("Choose a verification task."));
  await prisma.paymentVerificationTask.upsert({
    where: { userId_role_checkKey: { userId: account.id, role, checkKey } },
    create: { userId: account.id, role, checkKey, status: "in_review", ownerLabel: "Influrios review" },
    update: { status: "in_review" },
  });
  revalidatePath("/account/verification");
  redirect("/account/verification?rechecked=1");
}
