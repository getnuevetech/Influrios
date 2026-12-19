"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { retryFailedJob, runSweepNow } from "@/lib/jobs";

export async function actionRetryJob(formData: FormData) {
  await requireAdminAction("jobs.retry");
  const id = String(formData.get("id") ?? "").trim();
  if (id) await retryFailedJob(id);
  const back = String(formData.get("returnTo") ?? "") === "/admin/mail/health" ? "/admin/mail/health" : "/admin/jobs";
  revalidatePath(back);
  redirect(`${back}?retried=1`);
}

export async function actionRunSweepNow(formData: FormData) {
  await requireAdminAction("jobs.retry");
  const kind = String(formData.get("kind") ?? "").trim();
  const result = await runSweepNow(kind);
  revalidatePath("/admin/jobs");
  if (!result.ok) redirect(`/admin/jobs?error=${encodeURIComponent(result.error)}`);
  redirect(`/admin/jobs?ran=${encodeURIComponent(kind)}${result.already ? "&already=1" : ""}`);
}
