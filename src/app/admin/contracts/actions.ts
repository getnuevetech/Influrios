"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { getAdminSession, hasPermission } from "@/lib/admin-auth";
import { deleteContractDocumentAsSuperAdmin, saveContractTemplate } from "@/lib/contract-document";
import { voidContractDocument } from "@/lib/signed-funding-apply";
import { prisma } from "@/lib/db";
import { setProductSwitch } from "@/lib/product-switches";

/** AI wording suggestions on contract drafts (Tailor this draft). Off by default; nothing signs on its own. */
export async function actionSetContractAiSwitch(formData: FormData) {
  const session = await requireAdminAction("contracts.templates");
  const on = formData.get("on") === "on";
  await setProductSwitch("contract_ai_tailor", on);
  await prisma.auditLog
    .create({ data: { actor: session.email, action: "product_switch.set", objectType: "ProductSwitch", objectId: "contract_ai_tailor", after: { on } } })
    .catch(() => undefined);
  revalidatePath("/admin/contracts");
  redirect("/admin/contracts?saved=ai-switch");
}

export async function actionSaveContractTemplate(formData: FormData) {
  await requireAdminAction("contracts.templates");
  const result = await saveContractTemplate(String(formData.get("body") ?? ""));
  if (!result.ok) {
    redirect(`/admin/contracts?error=${encodeURIComponent(result.error)}`);
  }
  revalidatePath("/admin/contracts");
  redirect("/admin/contracts?saved=1");
}

export async function actionDeleteContractDocument(formData: FormData) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "contracts.delete")) {
    redirect(
      "/admin/deals?status=awaiting&error=" +
        encodeURIComponent("Deleting a draft needs the “Delete unused drafts” feature on your access level."),
    );
  }
  if (formData.get("confirm") !== "on") {
    redirect("/admin/deals?status=awaiting&error=" + encodeURIComponent("Confirm the deletion. Nothing was deleted."));
  }
  const result = await deleteContractDocumentAsSuperAdmin(String(formData.get("id") ?? ""));
  if (!result.ok) {
    redirect(`/admin/deals?status=awaiting&error=${encodeURIComponent(result.error)}`);
  }
  revalidatePath("/admin/contracts");
  revalidatePath("/collaboration/contracts");
  revalidatePath("/admin/deals");
  redirect("/admin/deals?status=awaiting&saved=draft_deleted");
}

export async function actionVoidContractDocument(formData: FormData) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "contracts.void")) {
    redirect(
      "/admin/deals?status=awaiting&error=" +
        encodeURIComponent("Voiding needs the “Void agreements” feature on your access level."),
    );
  }
  const id = String(formData.get("id") ?? "").trim();
  const result = await voidContractDocument({
    id,
    actor: session.email,
    reason: String(formData.get("reason") ?? ""),
  });
  if (!result.ok) redirect(`/admin/deals?status=awaiting&error=${encodeURIComponent(result.error)}`);
  revalidatePath("/admin/contracts");
  revalidatePath(`/admin/deals/${id}`);
  revalidatePath("/admin/deals");
  redirect("/admin/deals?status=awaiting&saved=agreement_voided");
}
