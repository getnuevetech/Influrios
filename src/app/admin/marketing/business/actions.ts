"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { prisma } from "@/lib/db";
import { REVIEW_STATUSES, setReviewStatus } from "@/lib/marketing/brief-store";

export async function actionSetReviewStatus(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const id = String(formData.get("id") ?? "");
  const raw = String(formData.get("status") ?? "");
  const status = (REVIEW_STATUSES as readonly string[]).includes(raw) ? (raw as (typeof REVIEW_STATUSES)[number]) : "in_review";
  const noteRaw = formData.get("note");
  await setReviewStatus(id, status, session.email, noteRaw === null ? undefined : String(noteRaw)).catch(() => undefined);
  await prisma.auditLog
    .create({ data: { actor: session.email, action: "marketing_review_updated", objectType: "MarketingReviewRequest", objectId: id, after: { status } } })
    .catch(() => undefined);
  revalidatePath("/admin/marketing/business");
  redirect("/admin/marketing/business?done=1");
}
