"use server";

import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCreatorSessionDraft } from "@/lib/claim";
import { countryCodeFromLocation } from "@/lib/contract-wizard";
import { prisma } from "@/lib/db";
import { appOrigin } from "@/lib/creator-og";
import { listKycRequirements, startVendorKycSubmission, submitDocumentKyc } from "@/lib/kyc-document";
import { resolveKycRoute } from "@/lib/kyc-routing";
import { kycVendorAdapter } from "@/lib/kyc-vendors";

function isNextRedirect(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof (error as { digest?: unknown }).digest === "string" &&
    String((error as { digest: string }).digest).startsWith("NEXT_REDIRECT")
  );
}

async function creatorContext() {
  const draft = await getCreatorSessionDraft();
  if (!draft) redirect("/claim");
  const creator = await prisma.creator.findUnique({ where: { slug: draft.slug } });
  const countryCode = countryCodeFromLocation(draft.locationCountry) ?? "";
  // KYC follows the country's payment gateway, so the type is never picked by hand.
  const route = await resolveKycRoute(countryCode || null);
  return { draft, creator, countryCode, route };
}

function asUploadFile(value: FormDataEntryValue | null): File | null {
  if (!value || typeof value === "string") return null;
  if (typeof (value as File).arrayBuffer !== "function") return null;
  if ((value as File).size <= 0) return null;
  return value as File;
}

export async function actionSubmitDocumentKyc(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const { draft, creator, countryCode, route } = await creatorContext();
  if (!countryCode) redirect("/dashboard/kyc?error=Set%20your%20country%20on%20your%20profile%20first.");
  if (route.type !== "government_id") {
    redirect("/dashboard/kyc?error=Your%20country%20uses%20a%20different%20KYC%20type.");
  }
  const requirements = await listKycRequirements(countryCode);
  const details: Record<string, string> = {};
  const files: { requirementId: string; file: File }[] = [];
  const expiries: Record<string, string> = {};
  for (const requirement of requirements) {
    if (requirement.kind === "detail") {
      details[requirement.id] = String(formData.get(`detail:${requirement.id}`) ?? "");
    } else {
      const file = asUploadFile(formData.get(`document:${requirement.id}`));
      if (file) files.push({ requirementId: requirement.id, file });
      if (requirement.requiresExpiry) expiries[requirement.id] = String(formData.get(`expiry:${requirement.id}`) ?? "");
    }
  }
  try {
    await submitDocumentKyc({
      slug: draft.slug,
      countryCode,
      creatorId: creator?.id ?? null,
      legalName: String(formData.get("legalName") ?? ""),
      dateOfBirth: String(formData.get("dateOfBirth") ?? ""),
      details,
      files,
      expiries,
    });
  } catch (error) {
    if (isNextRedirect(error)) throw error;
    const message = error instanceof Error ? error.message : "Could not submit KYC.";
    redirect(`/dashboard/kyc?error=${encodeURIComponent(message.slice(0, 280))}`);
  }
  revalidatePath("/dashboard/kyc");
  redirect("/dashboard/kyc?saved=submitted");
}

export type VendorKycStart = { ok: true; browser: Record<string, unknown> } | { ok: false; error: string };

/** Start the fallback vendor ID check (Smile ID) for the influencer's country and return what the browser needs. */
export async function actionStartVendorKyc(): Promise<VendorKycStart> {
  await requireSensitiveStepUp({ returnTo: "/dashboard/kyc" });
  const { draft, creator, countryCode, route } = await creatorContext();
  if (!countryCode) return { ok: false, error: "Set your country on your profile first." };
  if (route.type !== "vendor" || !route.vendor) return { ok: false, error: "Your country uses a different KYC type." };
  const existing = await prisma.creatorKycSubmission.findUnique({ where: { creatorSlug: draft.slug }, select: { status: true } });
  if (existing?.status === "verified") return { ok: false, error: "Your identity check is already complete." };
  const adapter = await kycVendorAdapter(route.vendor.vendor);
  if (!adapter) return { ok: false, error: `${route.vendor.vendorName} is not available right now. Try again later.` };
  try {
    const launch = await adapter.start({
      userId: draft.slug,
      countryCode,
      product: route.vendor.product,
      callbackUrl: `${appOrigin()}/api/kyc/${route.vendor.vendor.replace("_", "-")}/callback`,
    });
    await startVendorKycSubmission({
      slug: draft.slug,
      creatorId: creator?.id ?? null,
      countryCode,
      vendor: launch.vendor,
      jobId: launch.jobId,
    });
    revalidatePath("/dashboard/kyc");
    return { ok: true, browser: launch.browser };
  } catch (error) {
    if (isNextRedirect(error)) throw error;
    console.error("vendor kyc start", error);
    return { ok: false, error: `Could not start the ${route.vendor.vendorName} check. Try again in a minute.` };
  }
}

/** Kora looks the ID number up in the national register (Nigeria, Kenya). */
export async function actionSubmitKoraKyc(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const { draft, creator, countryCode, route } = await creatorContext();
  if (!countryCode) redirect("/dashboard/kyc?error=Set%20your%20country%20on%20your%20profile%20first.");
  if (route.type !== "gateway" || route.gateway !== "kora") {
    redirect("/dashboard/kyc?error=Your%20country%20uses%20a%20different%20KYC%20type.");
  }
  if (formData.get("consent") !== "1") redirect("/dashboard/kyc?error=Agree%20to%20the%20register%20check%20first.");
  let outcome = "";
  try {
    const { runKoraIdentityCheck } = await import("@/lib/providers/kora-identity-check");
    const result = await runKoraIdentityCheck({
      slug: draft.slug,
      creatorId: creator?.id ?? null,
      countryCode,
      idType: String(formData.get("idType") ?? ""),
      idNumber: String(formData.get("idNumber") ?? ""),
      legalName: String(formData.get("legalName") ?? ""),
      dateOfBirth: String(formData.get("dateOfBirth") ?? ""),
    });
    outcome = result.outcome;
  } catch (error) {
    if (isNextRedirect(error)) throw error;
    const message = error instanceof Error ? error.message : "Could not check the ID.";
    redirect(`/dashboard/kyc?error=${encodeURIComponent(message.slice(0, 280))}`);
  }
  revalidatePath("/dashboard/kyc");
  redirect(`/dashboard/kyc?saved=${outcome === "verified" ? "verified" : "sent-for-review"}`);
}
