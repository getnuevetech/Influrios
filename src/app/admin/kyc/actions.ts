"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { hasPermission, verifyAdminStepUp } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import {
  applyKycOverride,
  asKycCheck,
  decideSanctionsReview,
  DIFFERING_DETAILS,
  revokeKycOverride,
  revokeSanctionsReview,
  sanctionsState,
  screenKycSubmission,
  submitSanctionsReview,
  type SanctionsFinding,
} from "@/lib/kyc-compliance";
import { decideCountryReview } from "@/lib/country-review";
import {
  addKycRequirement,
  adminSetCreatorKyc,
  removeKycRequirement,
  reviewDocumentKyc,
} from "@/lib/kyc-document";
import { saveSmileIdConfig, setKycVendorCountry } from "@/lib/kyc-vendors";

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
    redirect(`/admin/kyc?tab=countries&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=countries&saved=requirement");
}

export async function actionRemoveKycRequirement(formData: FormData) {
  await requireAdminAction("kyc.review");
  try {
    await removeKycRequirement(String(formData.get("id") ?? ""));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not remove that requirement.";
    redirect(`/admin/kyc?tab=countries&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=countries&saved=removed");
}

export async function actionReviewDocumentKyc(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "verified" && decision !== "rejected") {
    redirect("/admin/kyc?tab=queue&error=Choose%20verified%20or%20rejected.");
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
    redirect(`/admin/kyc?tab=queue&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect(`/admin/kyc?tab=queue&saved=${decision}`);
}

/**
 * Manual KYC on an influencer account: only where the country's gateway can't check identity, with a written
 * reason, the legal name and date of birth checked, a clear sanctions screen and the admin password.
 */
export async function actionAdminSetCreatorKyc(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "verified" && decision !== "rejected") {
    redirect("/admin/kyc?tab=queue&error=Choose%20verified%20or%20rejected.");
  }
  try {
    const stepUp = await verifyAdminStepUp(session, String(formData.get("stepUpPassword") ?? ""));
    if (!stepUp.ok) throw new Error(stepUp.error);
    await adminSetCreatorKyc({
      creatorSlug: String(formData.get("creatorSlug") ?? ""),
      decision,
      actor: session.email,
      reason: String(formData.get("reason") ?? ""),
      legalName: String(formData.get("legalName") ?? ""),
      dateOfBirth: String(formData.get("dateOfBirth") ?? ""),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update creator KYC.";
    redirect(`/admin/kyc?tab=queue&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect(`/admin/kyc?tab=queue&saved=account-${decision}`);
}

export async function actionReviewCountryChange(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "approved" && decision !== "rejected") {
    redirect("/admin/kyc?tab=queue&error=Choose%20approved%20or%20rejected.");
  }
  try {
    await decideCountryReview({
      creatorId: String(formData.get("creatorId") ?? ""),
      actor: session.email,
      decision,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not review that country change.";
    redirect(`/admin/kyc?tab=queue&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect(`/admin/kyc?tab=queue&saved=country-${decision}`);
}

/** Override the bank-name or document-expiry check for one influencer. Needs a written reason and the admin password. */
export async function actionKycOverride(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const check = asKycCheck(String(formData.get("check") ?? ""));
  const decision = String(formData.get("decision") ?? "");
  try {
    if (!check) throw new Error("Choose which check to override.");
    if (decision !== "clear" && decision !== "block") throw new Error("Choose clear or block.");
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
    redirect(`/admin/kyc?tab=queue&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=queue&saved=override");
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
    redirect(`/admin/kyc?tab=queue&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=queue&saved=override-revoked");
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
  redirect(failed.length ? `/admin/kyc?tab=sanctions&error=${encodeURIComponent(`Could not refresh: ${failed.join(", ")}. The previous copy was kept.`)}` : "/admin/kyc?tab=sanctions&saved=sanctions-lists");
}

export async function actionRescreenKyc(formData: FormData) {
  await requireAdminAction("kyc.review");
  await screenKycSubmission(String(formData.get("submissionId") ?? "")).catch(() => null);
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=queue&saved=rescreened");
}

export async function actionSaveKycRetention(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const days = Number(formData.get("days"));
  if (!Number.isInteger(days) || days < 7 || days > 3650) {
    redirect("/admin/kyc?tab=sanctions&error=Keep%20documents%20between%207%20and%203650%20days.");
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
  redirect("/admin/kyc?tab=sanctions&saved=retention");
}

async function sanctionsAdmin(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  if (!hasPermission(session, "kyc.sanctions_override")) {
    throw new Error("Sanctions reviews need the Override sanctions matches permission.");
  }
  const stepUp = await verifyAdminStepUp(session, String(formData.get("stepUpPassword") ?? ""));
  if (!stepUp.ok) throw new Error(stepUp.error);
  return session;
}

/** Submit findings for every open possible match, after opening every stored document. */
export async function actionSubmitSanctionsReview(formData: FormData) {
  try {
    const session = await sanctionsAdmin(formData);
    const submissionId = String(formData.get("submissionId") ?? "");
    const submission = await prisma.creatorKycSubmission.findUnique({ where: { id: submissionId } });
    if (!submission) throw new Error("That KYC submission was not found.");
    const state = await sanctionsState(submission);
    const findings: SanctionsFinding[] = (state.open as { source: string; sourceId: string; listedName?: string }[]).map((match) => {
      const key = `${match.source}:${match.sourceId}`;
      return {
        source: match.source,
        sourceId: match.sourceId,
        listedName: match.listedName ?? "",
        finding: String(formData.get(`finding:${key}`) ?? "") === "different" ? "different" : String(formData.get(`finding:${key}`) ?? "") === "unsure" ? "unsure" : ("" as never),
        differs: formData.getAll(`differs:${key}`).map((value) => String(value)).filter((value) => DIFFERING_DETAILS.some((detail) => detail.id === value)),
        note: String(formData.get(`note:${key}`) ?? ""),
      };
    });
    await submitSanctionsReview({ submissionId, actor: session.email, findings, summary: String(formData.get("summary") ?? "") });
  } catch (error) {
    if (isRedirect(error)) throw error;
    const message = error instanceof Error ? error.message : "Could not save the sanctions review.";
    redirect(`/admin/kyc?tab=queue&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=queue&saved=sanctions-review");
}

export async function actionDecideSanctionsReview(formData: FormData) {
  try {
    const session = await sanctionsAdmin(formData);
    const decision = String(formData.get("decision") ?? "") === "approve" ? "approve" : "return";
    await decideSanctionsReview({ reviewId: String(formData.get("reviewId") ?? ""), actor: session.email, decision, note: String(formData.get("note") ?? "") });
  } catch (error) {
    if (isRedirect(error)) throw error;
    const message = error instanceof Error ? error.message : "Could not decide the sanctions review.";
    redirect(`/admin/kyc?tab=queue&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=queue&saved=sanctions-decision");
}

export async function actionRevokeSanctionsReview(formData: FormData) {
  try {
    const session = await sanctionsAdmin(formData);
    await revokeSanctionsReview({ reviewId: String(formData.get("reviewId") ?? ""), actor: session.email, note: String(formData.get("note") ?? "") });
  } catch (error) {
    if (isRedirect(error)) throw error;
    const message = error instanceof Error ? error.message : "Could not revoke the sanctions review.";
    redirect(`/admin/kyc?tab=queue&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=queue&saved=sanctions-revoked");
}

/** Turn the second-admin approval for sanctions clearances on or off. */
export async function actionSaveSanctionsApproval(formData: FormData) {
  let enabled = true;
  try {
    const session = await sanctionsAdmin(formData);
    enabled = String(formData.get("secondApproval") ?? "") === "1";
    await prisma.marketplaceSettings.upsert({
      where: { id: "default" },
      update: { sanctionsSecondApproval: enabled },
      create: { id: "default", reviewWindowHours: 72, sanctionsSecondApproval: enabled },
    });
    await prisma.auditLog.create({
      data: { actor: session.email, action: "kyc.sanctions_second_approval", objectType: "MarketplaceSettings", objectId: "default", after: { enabled } },
    });
  } catch (error) {
    if (isRedirect(error)) throw error;
    const message = error instanceof Error ? error.message : "Could not save the setting.";
    redirect(`/admin/kyc?tab=sanctions&error=${encodeURIComponent(message)}`);
  }
  revalidateKycSurfaces();
  redirect(`/admin/kyc?tab=sanctions&saved=second-approval-${enabled ? "on" : "off"}`);
}

function isRedirect(error: unknown) {
  return typeof error === "object" && error !== null && "digest" in error && String((error as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT");
}

/** Verify a business, ask it for more information, or reject it. */
// Each decision button posts to its own action, so the decision never depends on the browser sending the
// clicked button's name and value.
export async function actionVerifyBusiness(formData: FormData) {
  await requireAdminAction("kyc.review");
  formData.set("decision", "verify");
  return actionReviewBusinessVerification(formData);
}

export async function actionAskBusinessForInfo(formData: FormData) {
  await requireAdminAction("kyc.review");
  formData.set("decision", "needs_info");
  return actionReviewBusinessVerification(formData);
}

export async function actionRejectBusiness(formData: FormData) {
  await requireAdminAction("kyc.review");
  formData.set("decision", "reject");
  return actionReviewBusinessVerification(formData);
}

export async function actionReviewBusinessVerification(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "verify" && decision !== "needs_info" && decision !== "reject") redirect("/admin/kyc?tab=businesses&error=Choose%20a%20decision.#business-verification");
  const { hasPermission } = await import("@/lib/admin-auth");
  const { reviewBusinessVerification } = await import("@/lib/business-verification");
  const result = await reviewBusinessVerification({
    id: String(formData.get("id") ?? ""),
    decision: decision as "verify" | "needs_info" | "reject",
    note: String(formData.get("note") ?? ""),
    actor: session.email,
    canClearSanctions: hasPermission(session, "kyc.sanctions_override"),
  });
  if (!result.ok) redirect(`/admin/kyc?tab=businesses&error=${encodeURIComponent(result.error)}#business-verification`);
  revalidateKycSurfaces();
  redirect(`/admin/kyc?tab=businesses&saved=business-${result.status}#business-verification`);
}

/** Whether brands must be verified before funding (on by default). */
export async function actionSetBusinessVerificationRequired(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const required = formData.get("required") === "1";
  await prisma.marketplaceSettings.upsert({
    where: { id: "default" },
    update: { businessVerificationRequired: required },
    create: { id: "default", reviewWindowHours: 72, businessVerificationRequired: required },
  });
  await prisma.auditLog
    .create({ data: { actor: session.email, action: "business_verification.required", objectType: "MarketplaceSettings", objectId: "default", after: { required } } })
    .catch(() => undefined);
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=businesses&saved=business-requirement#business-verification");
}

/** Screen one business again (after the lists were refreshed). */
export async function actionRescreenBusinessVerification(formData: FormData) {
  await requireAdminAction("kyc.review");
  const { screenBusinessVerification } = await import("@/lib/business-verification");
  await screenBusinessVerification(String(formData.get("id") ?? ""));
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=businesses&saved=business-rescreened#business-verification");
}

/** Smile ID keys and options. Keys are gateway secrets, so this needs the gateways permission too. */
export async function actionSaveSmileIdConfig(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  if (!hasPermission(session, "gateways.edit")) {
    redirect("/admin/kyc?tab=countries&error=Saving%20Smile%20ID%20keys%20needs%20the%20payment%20gateways%20permission.#kyc-vendors");
  }
  const input = {
    enabled: formData.get("enabled") === "on",
    partnerId: String(formData.get("partnerId") ?? ""),
    apiKey: String(formData.get("apiKey") ?? ""),
    environment: String(formData.get("environment") ?? "sandbox"),
    scriptUrl: String(formData.get("scriptUrl") ?? ""),
    partnerName: String(formData.get("partnerName") ?? ""),
    defaultProduct: String(formData.get("defaultProduct") ?? ""),
  };
  try {
    await saveSmileIdConfig(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save Smile ID.";
    redirect(`/admin/kyc?tab=countries&error=${encodeURIComponent(message)}#kyc-vendors`);
  }
  await prisma.auditLog
    .create({
      data: {
        actor: session.email,
        action: "kyc.vendor_settings",
        objectType: "IntegrationProvider",
        objectId: "kyc:smile_id",
        after: {
          enabled: input.enabled,
          partnerId: input.partnerId.trim(),
          apiKeyChanged: Boolean(input.apiKey.trim()),
          environment: input.environment === "live" ? "live" : "sandbox",
          defaultProduct: input.defaultProduct,
        },
      },
    })
    .catch(() => undefined);
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=countries&saved=smile-id#kyc-vendors");
}

/** Set or clear the fallback ID-check vendor for one country. */
export async function actionSetKycVendorCountry(formData: FormData) {
  const session = await requireAdminAction("kyc.review");
  const countryCode = String(formData.get("countryCode") ?? "");
  const vendor = String(formData.get("vendor") ?? "");
  const product = String(formData.get("product") ?? "");
  try {
    await setKycVendorCountry({ countryCode, vendor, product, actor: session.email });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the country.";
    redirect(`/admin/kyc?tab=countries&error=${encodeURIComponent(message)}#kyc-vendors`);
  }
  await prisma.auditLog
    .create({
      data: {
        actor: session.email,
        action: "kyc.vendor_country",
        objectType: "KycVendorCountry",
        objectId: countryCode.trim().toUpperCase(),
        after: { vendor: vendor || null, product },
      },
    })
    .catch(() => undefined);
  revalidateKycSurfaces();
  redirect("/admin/kyc?tab=countries&saved=vendor-country#kyc-vendors");
}
