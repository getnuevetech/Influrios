"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { parseExtraPrice, parsePlanTableRow } from "@/lib/campaign-pages/rules";
import { saveCampaignPageMessages, saveCampaignPageSettings, saveCampaignPlanRow } from "@/lib/campaign-pages/settings";
import { CAMPAIGN_MESSAGE_KEYS, checkCampaignMessages } from "@/lib/campaign-pages/messages";

const PATH = "/admin/marketing/campaign-pages";

function text(formData: FormData, key: string) {
  return String(formData.get(key) ?? "");
}

export async function actionSaveCampaignSettings(formData: FormData) {
  const session = await requireAdminAction("campaign_pages.manage");
  const extraPrice = parseExtraPrice(text(formData, "extraPrice"));
  if (!extraPrice.ok) redirect(`${PATH}?error=${encodeURIComponent(`${extraPrice.error} Nothing changed.`)}`);
  try {
    await saveCampaignPageSettings(
      {
        enabled: formData.get("enabled") === "1",
        approvalMode: text(formData, "approvalMode"),
        reviewTargetMinutes: text(formData, "reviewTargetMinutes"),
        extraMaxRunDays: text(formData, "extraMaxRunDays"),
        extraAiCopy: text(formData, "extraAiCopy"),
        extraAiImages: text(formData, "extraAiImages"),
        extraPriceCents: extraPrice.cents,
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

export async function actionSaveCampaignMessages(formData: FormData) {
  const session = await requireAdminAction("campaign_pages.manage");
  const input: Record<string, unknown> = {};
  for (const key of CAMPAIGN_MESSAGE_KEYS) input[key] = text(formData, `msg_${key}`);
  const checked = checkCampaignMessages(input);
  if (!checked.ok) redirect(`${PATH}?error=${encodeURIComponent(`${checked.error} Nothing changed.`)}#wording`);
  try {
    await saveCampaignPageMessages(checked.messages, session.email);
  } catch (error) {
    console.error("campaign messages", error);
    redirect(`${PATH}?error=${encodeURIComponent("The wording could not be saved. Nothing changed.")}#wording`);
  }
  revalidatePath("/creator/campaign-pages");
  revalidatePath("/business/campaign-pages");
  redirect(`${PATH}?saved=wording#wording`);
}

export async function actionSaveCampaignPlan(formData: FormData) {
  const session = await requireAdminAction("plans.edit");
  const planCode = text(formData, "planCode");
  const audience = text(formData, "audience") === "business" ? "business" : "creator";
  const parsed = parsePlanTableRow({
    enabled: formData.get("enabled") === "1",
    max: text(formData, "max"),
    aiCopy: text(formData, "aiCopy"),
    aiImages: text(formData, "aiImages"),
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

const LIST = "/admin/marketing/campaign-pages/list";

export async function actionDecideCampaignReview(formData: FormData) {
  const session = await requireAdminAction("campaign_pages.review");
  const { decideReview } = await import("@/lib/campaign-pages/publish");
  const outcome = text(formData, "outcome") === "approved" ? "approved" : "rejected";
  const reasons = text(formData, "reasons")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (outcome === "rejected" && reasons.length === 0) {
    redirect(`${LIST}?error=${encodeURIComponent("Give at least one reason the owner can fix.")}`);
  }
  const result = await decideReview({ reviewId: text(formData, "reviewId"), outcome, reviewer: session.email, reasons });
  revalidatePath(LIST);
  redirect(result.ok ? `${LIST}?saved=${outcome}` : `${LIST}?error=${encodeURIComponent(result.message ?? "Nothing changed.")}`);
}

export async function actionTakedownCampaignPage(formData: FormData) {
  const session = await requireAdminAction("campaign_pages.review");
  const { setTakedown } = await import("@/lib/campaign-pages/publish");
  const takenDown = text(formData, "takenDown") === "1";
  await setTakedown({ pageId: text(formData, "pageId"), admin: session.email, takenDown, reason: text(formData, "reason") });
  revalidatePath(LIST);
  redirect(`${LIST}?filter=${takenDown ? "taken_down" : "all"}&saved=${takenDown ? "takedown" : "restored"}`);
}

export async function actionMarkCampaignCreditRefunded(formData: FormData) {
  const session = await requireAdminAction("billing.edit");
  const { markCreditRefunded } = await import("@/lib/campaign-pages/purchase");
  const done = await markCreditRefunded({ creditId: text(formData, "creditId"), actor: session.email });
  if (!done.ok) redirect(`${PATH}?error=${encodeURIComponent(done.error)}#purchases`);
  revalidatePath(PATH);
  redirect(`${PATH}?saved=refund#purchases`);
}
