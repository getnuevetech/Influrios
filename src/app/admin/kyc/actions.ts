"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { hasPermission, verifyAdminStepUp } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { applyKycOverride, asKycCheck, revokeKycOverride, screenKycSubmission } from "@/lib/kyc-compliance";
import { decideCountryReview } from "@/lib/country-review";
import {
  addKycRequirement,
  adminSetCreatorKyc,
  removeKycRequirement,
  reviewDocumentKyc,
} from "@/lib/kyc-document";

function revalidateKycSurfaces() {
  revalidatePath("/admin/kyc");
  revalidatePath("/admin/accounts");
  revalidatePath("/dashboard/kyc");
  revalidatePath("/creator");
  revalidatePath("/creator/earnings");
  revalidatePath("/account");
  revalidatePath("/dashboard/details");
  revalidatePath("/collaboration/hub");
  revalidatePath("/collaboration/contract");
}

export async function actionAddKycRequirement(formData: FormData) {
  await requireAdminAction("kyc.review");
  try {
    await addKycRequirement({
      kind: String(formData.get("kind") ?? ""),
      label: String(formData.get("label") ?? ""),
      required: String(formData.get("required") ?? "") === "1",
      countryCodes: formData.getAll("countryCodes").map((value) => String(value)),
      requiresExpiry: String(formData.get("requiresExpiry") ?? "") === "1",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not add that requirement.";
    redirect(`/admin/kyc?error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?saved=requirement");
}

export async function actionRemoveKycRequirement(formData: FormData) {
  await requireAdminAction("kyc.review");
  try {
    await removeKycRequirement(String(formData.get("id") ?? ""));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not remove that requirement.";
    redirect(`/admin/kyc?error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?saved=removed");
}

export async function actionReviewDocumentKyc(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "verified" && decision !== "rejected") {
    redirect("/admin/kyc?error=Choose%20verified%20or%20rejected.");
  }
  try {
    await reviewDocumentKyc({
      submissionId: String(formData.get("submissionId") ?? ""),
      decision,
      reason: String(formData.get("reason") ?? ""),
      actor: session.email,
      // Admin can complete gateway KYC when the webhook did not land.
      allowGateway: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not review that KYC submission.";
    redirect(`/admin/kyc?error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect(`/admin/kyc?saved=${decision}`);
}

/** Mark a creator account KYC-complete (or rejected) without a pending submission. */
export async function actionAdminSetCreatorKyc(formData: FormData) {
  await requireAdminAction("kyc.review");
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "verified" && decision !== "rejected") {
    redirect("/admin/kyc?error=Choose%20verified%20or%20rejected.");
  }
  try {
    await adminSetCreatorKyc({
      creatorSlug: String(formData.get("creatorSlug") ?? ""),
      decision,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update creator KYC.";
    redirect(`/admin/kyc?error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect(`/admin/kyc?saved=account-${decision}`);
}

export async function actionReviewCountryChange(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "approved" && decision !== "rejected") {
    redirect("/admin/kyc?error=Choose%20approved%20or%20rejected.");
  }
  try {
    await decideCountryReview({
      creatorId: String(formData.get("creatorId") ?? ""),
      actor: session.email,
      decision,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not review that country change.";
    redirect(`/admin/kyc?error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect(`/admin/kyc?saved=country-${decision}`);
}

/**
 * Override one automatic check for one influencer. Needs a written reason and the admin password; a
 * sanctions override also needs the "Override sanctions matches" permission.
 */
export async function actionKycOverride(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const check = asKycCheck(String(formData.get("check") ?? ""));
  const decision = String(formData.get("decision") ?? "");
  try {
    if (!check) throw new Error("Choose which check to override.");
    if (decision !== "clear" && decision !== "block") throw new Error("Choose clear or block.");
    if (check === "sanctions" && !hasPermission(session, "kyc.sanctions_override")) {
      throw new Error("Overriding a sanctions match needs the Override sanctions matches permission.");
    }
    const stepUp = await verifyAdminStepUp(session, String(formData.get("stepUpPassword") ?? ""));
    if (!stepUp.ok) throw new Error(stepUp.error);
    await applyKycOverride({
      creatorSlug: String(formData.get("creatorSlug") ?? ""),
      check,
      decision,
      reason: String(formData.get("reason") ?? ""),
      actor: session.email,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the override.";
    redirect(`/admin/kyc?error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?saved=override");
}

export async function actionRevokeKycOverride(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  try {
    const row = await prisma.kycOverride.findUnique({ where: { id: String(formData.get("id") ?? "") } });
    if (row?.check === "sanctions" && !hasPermission(session, "kyc.sanctions_override")) {
      throw new Error("Revoking a sanctions override needs the Override sanctions matches permission.");
    }
    const stepUp = await verifyAdminStepUp(session, String(formData.get("stepUpPassword") ?? ""));
    if (!stepUp.ok) throw new Error(stepUp.error);
    await revokeKycOverride({ id: String(formData.get("id") ?? ""), actor: session.email });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not revoke the override.";
    redirect(`/admin/kyc?error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?saved=override-revoked");
}

/** Download the sanctions lists now instead of waiting for the daily refresh. */
export async function actionRefreshSanctionsLists() {
  const session = await requireAdminAction("kyc.review");
  const { refreshSanctionsLists } = await import("@/lib/sanctions");
  const results = await refreshSanctionsLists();
  await prisma.auditLog
    .create({ data: { actor: session.email, action: "kyc.sanctions_refresh", objectType: "SanctionsList", objectId: "all", after: results as never } })
    .catch(() => undefined);
  revalidateKycSurfaces();
  const failed = results.filter((row) => !row.ok).map((row) => row.source.toUpperCase());
  redirect(failed.length ? `/admin/kyc?error=${encodeURIComponent(`Could not refresh: ${failed.join(", ")}. The previous copy was kept.`)}` : "/admin/kyc?saved=sanctions-lists");
}

export async function actionRescreenKyc(formData: FormData) {
  await requireAdminAction("kyc.review");
  await screenKycSubmission(String(formData.get("submissionId") ?? "")).catch(() => null);
  revalidateKycSurfaces();
  redirect("/admin/kyc?saved=rescreened");
}

export async function actionSaveKycRetention(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const days = Number(formData.get("days"));
  if (!Number.isInteger(days) || days < 7 || days > 3650) {
    redirect("/admin/kyc?error=Keep%20documents%20between%207%20and%203650%20days.");
  }
  await prisma.marketplaceSettings.upsert({
    where: { id: "default" },
    update: { kycDocumentRetentionDays: days },
    create: { id: "default", reviewWindowHours: 72, kycDocumentRetentionDays: days },
  });
  await prisma.auditLog
    .create({ data: { actor: session.email, action: "kyc.retention", objectType: "MarketplaceSettings", objectId: "default", after: { days } } })
    .catch(() => undefined);
  revalidateKycSurfaces();
  redirect("/admin/kyc?saved=retention");
}
