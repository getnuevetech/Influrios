"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { WORDING_KEYS, checkWordingInput, type WordingArea } from "@/lib/wording/catalog";
import { saveWordingArea } from "@/lib/wording/store";

const PATH = "/admin/plans/wording";

async function save(area: WordingArea, formData: FormData, actor: string) {
  const input: Record<string, unknown> = {};
  for (const key of WORDING_KEYS) input[key] = String(formData.get(key) ?? "");
  const checked = checkWordingInput(area, input);
  if (!checked.ok) redirect(`${PATH}?error=${encodeURIComponent(`${checked.error} Nothing changed.`)}#${area}`);
  try {
    await saveWordingArea(area, checked.values, actor);
  } catch (error) {
    console.error("wording save", error);
    redirect(`${PATH}?error=${encodeURIComponent("The wording could not be saved. Nothing changed.")}#${area}`);
  }
  revalidatePath("/", "layout");
  redirect(`${PATH}?saved=${area}#${area}`);
}

/** Plan card lines and usage/limit messages describe plan limits, so they follow Plans & features. */
export async function actionSavePlanWording(formData: FormData) {
  const session = await requireAdminAction("plans.edit");
  const requested = String(formData.get("area") ?? "");
  const area = requested === "limits" ? "limits" : requested === "fees" ? "fees" : requested === "pricing" ? "pricing" : "plans";
  await save(area, formData, session.email);
}

/** Landing page lines show the marketing temporary-account days, so they follow Marketing. */
export async function actionSaveMarketingWording(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  // Country availability wording is visitor-facing marketing text too.
  await save(String(formData.get("area") ?? "") === "availability" ? "availability" : "marketing", formData, session.email);
}

/** Featured placement lines show the package prices and days set with the influencer cards. */
export async function actionSaveFeaturedWording(formData: FormData) {
  const session = await requireAdminAction("cards.edit");
  await save("featured", formData, session.email);
}
