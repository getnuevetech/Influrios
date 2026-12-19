"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { verifyAdminStepUp } from "@/lib/admin-auth";
import { countryByCode } from "@/lib/countries";
import { hashLegalBody } from "@/lib/legal";
import { prisma } from "@/lib/db";

function clean(value: FormDataEntryValue | null, max: number) {
  return String(value ?? "").trim().slice(0, max);
}

export async function actionPublishLegalVersion(formData: FormData) {
  const session = await requireAdminAction("legal.edit");
  const documentKey = clean(formData.get("documentKey"), 80).toLowerCase().replace(/[^a-z0-9-]/g, "");
  const title = clean(formData.get("title"), 180);
  const version = clean(formData.get("version"), 40);
  const bodyText = clean(formData.get("bodyText"), 200_000);
  const featureTrigger = clean(formData.get("featureTrigger"), 60) || "public";
  const category = clean(formData.get("category"), 40) || "core";
  const effective = clean(formData.get("effectiveDate"), 20);
  // "Save as draft" keeps the current published version live; publish the draft later from the list.
  const asDraft = formData.get("saveAs") === "draft";
  const rawJurisdiction = clean(formData.get("jurisdiction"), 40).toUpperCase();
  const jurisdiction = rawJurisdiction && rawJurisdiction !== "GLOBAL" && countryByCode(rawJurisdiction) ? rawJurisdiction : "global";
  const roleScope = ["all", "public", "creator", "business"].includes(clean(formData.get("roleScope"), 40)) ? clean(formData.get("roleScope"), 40) : "all";
  if (!documentKey || !title || !version || !bodyText || !/^\d{4}-\d{2}-\d{2}$/.test(effective)) {
    redirect("/admin/legal?error=Title%2C%20version%2C%20date%2C%20and%20body%20are%20required");
  }
  const previous = asDraft ? null : await prisma.legalDocument.findFirst({
    where: { documentKey, publishedStatus: "published" },
    orderBy: { effectiveDate: "desc" },
  });
  let created;
  try {
    created = await prisma.legalDocument.create({
    data: {
      documentKey,
      title,
      version,
      effectiveDate: new Date(`${effective}T00:00:00.000Z`),
      featureTrigger,
      category,
      roleScope,
      jurisdiction,
      requiresAcceptance: formData.get("requiresAcceptance") === "on",
      acknowledgementOnly: formData.get("acknowledgementOnly") === "on",
      requiresReacceptance: formData.get("requiresReacceptance") === "on",
      publishedStatus: asDraft ? "draft" : "published",
      bodyText,
      documentHash: hashLegalBody(bodyText),
      supersedesId: previous?.id,
      publishedAt: asDraft ? null : new Date(),
      createdBy: session.email,
    },
  });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "P2002") {
      redirect("/admin/legal?error=That%20version%20already%20exists");
    }
    throw error;
  }
  if (previous) {
    await prisma.legalDocument.update({
      where: { id: previous.id },
      data: { publishedStatus: "superseded" },
    });
  }
  revalidatePath("/admin/legal");
  revalidatePath("/legal");
  revalidatePath(`/legal/${created.documentKey}`);
  redirect(asDraft ? "/admin/legal?saved=draft" : "/admin/legal?saved=1");
}

export async function actionSetLegalStatus(formData: FormData) {
  await requireAdminAction("legal.edit");
  const id = clean(formData.get("id"), 80);
  const status = clean(formData.get("status"), 40);
  if (!id || !["disabled", "archived", "published", "draft"].includes(status)) {
    redirect("/admin/legal?error=Unknown%20status");
  }
  await prisma.legalDocument.update({
    where: { id },
    data: { publishedStatus: status, publishedAt: status === "published" ? new Date() : undefined },
  });
  revalidatePath("/admin/legal");
  revalidatePath("/legal");
  redirect("/admin/legal?saved=1");
}

export async function actionSetReacceptance(formData: FormData) {
  await requireAdminAction("legal.edit");
  const id = clean(formData.get("id"), 80);
  const doc = await prisma.legalDocument.findUnique({ where: { id } });
  if (!doc) redirect("/admin/legal?error=Missing%20document");
  await prisma.legalDocument.update({
    where: { id },
    data: { requiresReacceptance: !doc.requiresReacceptance },
  });
  revalidatePath("/admin/legal");
  redirect("/admin/legal?saved=1");
}

/**
 * Save one country's legal review (Legal -> Countries). Approving or blocking a country changes whether it can be
 * Live, so it needs the admin password and a reason, both kept in the history.
 */
export async function actionSaveCountryLegal(formData: FormData) {
  const session = await requireAdminAction("legal.edit");
  const code = clean(formData.get("countryCode"), 4).toUpperCase();
  const back = (query: string) => `/admin/legal?tab=countries${code ? `&country=${encodeURIComponent(code)}` : ""}&${query}#country-${code}`;
  const step = await verifyAdminStepUp(session, String(formData.get("adminPassword") ?? ""));
  if (!step.ok) redirect(back(`error=${encodeURIComponent(step.error)}`));
  const { saveCountryLegalReview } = await import("@/lib/country-legal");
  const saved = await saveCountryLegalReview({
    countryCode: code,
    status: clean(formData.get("status"), 20),
    requiredDocumentKeys: formData.getAll("requiredDocumentKeys").map((value) => String(value)),
    effectiveFrom: clean(formData.get("effectiveFrom"), 20) || null,
    effectiveTo: clean(formData.get("effectiveTo"), 20) || null,
    notes: clean(formData.get("notes"), 1000),
    reason: clean(formData.get("reason"), 500),
    actor: session.email,
  });
  if (!saved.ok) redirect(back(`error=${encodeURIComponent(saved.error)}`));
  revalidatePath("/admin/legal");
  revalidatePath("/admin/payment-settings");
  redirect(back("saved=country"));
}

/** The influencer agreement a creator accepts before connecting a social network (moved here from Social). */
export async function actionSaveSocialAgreement(formData: FormData) {
  await requireAdminAction("legal.edit");
  const { saveSocialPolicy } = await import("@/lib/social-connect");
  try {
    await saveSocialPolicy({
      version: clean(formData.get("version"), 80),
      termsText: clean(formData.get("termsText"), 50_000),
      policyText: clean(formData.get("policyText"), 50_000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the influencer agreement.";
    redirect(`/admin/legal?error=${encodeURIComponent(message)}#influencer-agreement`);
  }
  revalidatePath("/admin/legal");
  redirect("/admin/legal?saved=agreement#influencer-agreement");
}
