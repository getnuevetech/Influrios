"use server";

import { redirect } from "next/navigation";
import { confirmedSpecialtySlugs } from "@/lib/ai-suggest";
import { getCreatorSessionDraft, updateDraftProfile } from "@/lib/claim";
import { storedCreatorPlan } from "@/lib/entitlements";
import { entitlementsForCreatorSlug } from "@/lib/entitlements-db";

export async function actionConfirmSpecialties(formData: FormData) {
  const draft = await getCreatorSessionDraft();
  const draftId = String(formData.get("draftId") ?? "");
  if (!draft || draft.id !== draftId) redirect("/dashboard/details?error=" + encodeURIComponent("Open your draft before confirming specialties."));
  const plan = storedCreatorPlan(draft.planTier);
  const limits = await entitlementsForCreatorSlug(draft.slug, plan);
  const selected = formData.getAll("specialty").map((value) => String(value));
  const specialties = confirmedSpecialtySlugs(selected, limits.specialtiesMax);
  if (!specialties.length) {
    redirect("/dashboard/details?error=" + encodeURIComponent("Choose at least one suggested specialty."));
  }
  try {
    await updateDraftProfile(draft.id, { specialties });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save specialties.";
    redirect(`/dashboard/details?error=${encodeURIComponent(message)}`);
  }
  redirect("/dashboard/details?saved=1#specialties");
}
