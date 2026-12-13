"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { parsePlanTableRow } from "@/lib/campaign-pages/rules";
import { saveCampaignPageSettings, saveCampaignPlanRow } from "@/lib/campaign-pages/settings";

const PATH = "/admin/marketing/campaign-pages";

function text(formData: FormData, key: string) {
  return String(formData.get(key) ?? "");
}

export async function actionSaveCampaignSettings(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  try {
    await saveCampaignPageSettings(
      {
        enabled: formData.get("enabled") === "1",
        approvalMode: text(formData, "approvalMode"),
        reviewTargetMinutes: text(formData, "reviewTargetMinutes"),
        extraMaxRunDays: text(formData, "extraMaxRunDays"),
        extraAiCopy: text(formData, "extraAiCopy"),
        extraAiImages: text(formData, "extraAiImages"),
        imageRetentionDays: text(formData, "imageRetentionDays"),
        blockedHosts: text(formData, "blockedHosts"),
      },
      session.email,
    );
  } catch (error) {
    console.error("campaign settings", error);
    redirect(`${PATH}?error=${encodeURIComponent("The settings could not be saved. Nothing changed.")}`);
  }
  revalidatePath("/pricing");
  redirect(`${PATH}?saved=settings`);
}

export async function actionSaveCampaignPlan(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const planCode = text(formData, "planCode");
  const audience = text(formData, "audience") === "business" ? "business" : "creator";
  const parsed = parsePlanTableRow({
    enabled: formData.get("enabled") === "1",
    max: text(formData, "max"),
    aiCopy: text(formData, "aiCopy"),
    aiImages: text(formData, "aiImages"),
    extraPrice: text(formData, "extraPrice"),
  });
  if (!parsed.ok) redirect(`${PATH}?error=${encodeURIComponent(`${planCode}: ${parsed.error}`)}#plans`);
  try {
    await saveCampaignPlanRow({ actor: session.email, planCode, audience, values: parsed.values });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The plan could not be saved.";
    redirect(`${PATH}?error=${encodeURIComponent(`${planCode}: ${message}`)}#plans`);
  }
  revalidatePath("/pricing");
  redirect(`${PATH}?saved=${encodeURIComponent(planCode)}#plans`);
}
