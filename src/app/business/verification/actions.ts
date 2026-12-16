"use server";

import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";
import { getWorkspace } from "@/lib/business";
import { BUSINESS_DOCUMENT_KINDS, readPeople, submitBusinessVerification, type BusinessDocumentKind } from "@/lib/business-verification";

const field = (formData: FormData, name: string, max = 200) => String(formData.get(name) ?? "").trim().slice(0, max);

export async function actionSubmitBusinessVerification(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/business/verification");
  if (account.role !== "BUSINESS" && account.role !== "AGENCY") redirect("/creator");
  const workspace = await getWorkspace(account.id);
  const people = readPeople(
    [0, 1, 2, 3].map((index) => ({
      name: formData.get(`person${index}_name`),
      dateOfBirth: formData.get(`person${index}_dob`),
      role: formData.get(`person${index}_role`),
      ownershipPct: formData.get(`person${index}_pct`),
    })),
  );
  const files = BUSINESS_DOCUMENT_KINDS.map((doc) => ({ kind: doc.kind as BusinessDocumentKind, file: formData.get(`doc_${doc.kind}`) as File | null }))
    .filter((item): item is { kind: BusinessDocumentKind; file: File } => item.file !== null && typeof item.file === "object" && item.file.size > 0);
  const result = await submitBusinessVerification({
    workspaceId: workspace.businessId,
    actor: account.id,
    details: {
      legalName: field(formData, "legalName"),
      tradingName: field(formData, "tradingName"),
      registrationNumber: field(formData, "registrationNumber", 80),
      countryCode: field(formData, "countryCode", 2).toUpperCase(),
      addressLine1: field(formData, "addressLine1"),
      city: field(formData, "city", 120),
      region: field(formData, "region", 120),
      postalCode: field(formData, "postalCode", 40),
      website: field(formData, "website", 300),
      people,
    },
    files,
  });
  if (!result.ok) redirect(`/business/verification?error=${encodeURIComponent(result.error)}`);
  redirect("/business/verification?submitted=1");
}
