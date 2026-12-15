"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { changeFeatureOverride, createFeatureOverride, type OverrideScope } from "@/lib/feature-overrides";

const BASE = "/admin/plans/overrides";

function back(key: "saved" | "error", value: string): never {
  redirect(`${BASE}?${key}=${encodeURIComponent(value)}`);
}

export async function actionCreateFeatureOverride(formData: FormData) {
  const session = await requireAdminAction("plans.edit");
  const scopeRaw = String(formData.get("scope") ?? "");
  const scope: OverrideScope = scopeRaw === "country" || scopeRaw === "plan" ? scopeRaw : "account";
  const result = await createFeatureOverride({
    actor: session.email,
    scope,
    target: String(formData.get("target") ?? ""),
    featureKey: String(formData.get("featureKey") ?? ""),
    value: String(formData.get("value") ?? ""),
    planCode: String(formData.get("planCode") ?? ""),
    note: String(formData.get("note") ?? ""),
  });
  if (!result.ok) back("error", result.error);
  revalidatePath(BASE);
  back("saved", "added");
}

export async function actionChangeFeatureOverride(formData: FormData) {
  const session = await requireAdminAction("plans.edit");
  const actionRaw = String(formData.get("action") ?? "");
  const action = actionRaw === "pause" || actionRaw === "resume" ? actionRaw : "delete";
  const result = await changeFeatureOverride({ actor: session.email, id: String(formData.get("id") ?? ""), action });
  if (!result.ok) back("error", result.error);
  revalidatePath(BASE);
  back("saved", action);
}
