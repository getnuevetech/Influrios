"use server";

import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";
import { getAdminSession } from "@/lib/admin-auth";
import {
  isMessageAudience,
  postContractMessage,
  resolveContractPartyForSession,
  signNativeContractParty,
} from "@/lib/contract-document";

export async function actionSignNativeContract(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const documentId = String(formData.get("documentId") ?? "").trim();
  const account = await getAccountSession().catch(() => null);
  if (!account) {
    redirect(`/login?next=${encodeURIComponent(`/collaboration/contracts/${documentId}`)}`);
  }
  const agreed = formData.get("agree") === "on" || formData.get("agree") === "1";
  if (!agreed) {
    redirect(
      `/collaboration/contracts/${documentId}?error=${encodeURIComponent("Confirm that you agree before signing.")}`,
    );
  }
  const result = await signNativeContractParty({
    documentId,
    userId: account.id,
    email: account.email,
    typedName: String(formData.get("typedName") ?? ""),
    signatureInkJson: String(formData.get("signatureInk") ?? ""),
  });
  if (!result.ok) {
    redirect(`/collaboration/contracts/${documentId}?error=${encodeURIComponent(result.error)}`);
  }
  revalidatePath(`/collaboration/contracts/${documentId}`);
  revalidatePath("/account");
  revalidatePath("/collaboration/contract");
  const signed = result.status === "signed" ? "1" : "0";
  redirect(`/collaboration/contracts/${documentId}?signed=${signed}`);
}

export async function actionPostContractMessage(formData: FormData) {
  const documentId = String(formData.get("documentId") ?? "").trim();
  const audienceRaw = String(formData.get("audience") ?? "");
  if (!isMessageAudience(audienceRaw)) {
    redirect(`/collaboration/contracts/${documentId}?error=${encodeURIComponent("Choose who can read this message.")}`);
  }
  const account = await getAccountSession().catch(() => null);
  const admin = await getAdminSession().catch(() => null);
  const party = account ? await resolveContractPartyForSession(documentId, account) : null;
  const result = await postContractMessage({
    documentId,
    body: String(formData.get("body") ?? ""),
    audience: audienceRaw,
    recipientPartyId: String(formData.get("recipientPartyId") ?? ""),
    senderName: party?.name || admin?.name || account?.name || "Influrios",
    senderUserId: party ? account?.id : null,
    senderAdminId: party ? null : admin?.userId,
    senderEmail: party?.email || account?.email || null,
    viewerPartyId: party?.id,
    admin: admin ? { roleId: admin.roleId, permissions: admin.permissions } : null,
  });
  const returnTo = String(formData.get("returnTo") ?? "");
  const funding = await import("@/lib/db").then(({ prisma }) =>
    prisma.contractDocument.findUnique({ where: { id: documentId }, select: { fundingId: true } }),
  );
  const workspace = funding?.fundingId ? `/collaboration/work/${funding.fundingId}?tab=messages` : "";
  const back = returnTo === workspace ? workspace : `/collaboration/contracts/${documentId}`;
  if (!result.ok) {
    redirect(`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent(result.error)}`);
  }
  revalidatePath(`/collaboration/contracts/${documentId}`);
  if (funding?.fundingId) revalidatePath(`/collaboration/work/${funding.fundingId}`);
  revalidatePath("/creator/messages");
  revalidatePath("/account");
  redirect(`${back}${back.includes("?") ? "&" : "?"}sent=1`);
}
