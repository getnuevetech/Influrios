"use server";

import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { AI_CAPABILITIES, cleanRouteLimits } from "@/lib/ai-takeover";
import { assignAiFunction, saveProvider } from "@/lib/providers";

function clean(value: FormDataEntryValue | null) {
  return String(value ?? "");
}

export async function actionSaveAiProvider(formData: FormData) {
  await requireAdminAction("ai.edit");
  try {
    await saveProvider({
      id: clean(formData.get("id")) || undefined,
      kind: "ai",
      code: clean(formData.get("code")),
      name: clean(formData.get("name")),
      enabled: formData.get("enabled") === "1",
      baseUrl: clean(formData.get("baseUrl")),
      publicKey: "",
      secret: clean(formData.get("secret")),
      webhook: "",
      model: clean(formData.get("model")),
      capabilities: AI_CAPABILITIES.filter((key) => formData.get(`can_${key}`) === "1"),
      clearSecret: formData.get("clearSecret") === "1",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the AI provider.";
    redirect(`/admin/ai?error=${encodeURIComponent(message)}`);
  }
  redirect("/admin/ai?saved=provider");
}

export async function actionAssignAiFunction(formData: FormData) {
  await requireAdminAction("ai.edit");
  try {
    const limits = cleanRouteLimits({ timeoutSeconds: formData.get("timeoutSeconds"), maxTokens: formData.get("maxTokens") });
    await assignAiFunction({
      functionKey: clean(formData.get("functionKey")),
      providerId: clean(formData.get("providerId")),
      primaryModel: clean(formData.get("primaryModel")),
      secondaryProviderId: clean(formData.get("secondaryProviderId")),
      secondaryModel: clean(formData.get("secondaryModel")),
      ...limits,
      enabled: formData.get("enabled") === "1",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not assign the function.";
    redirect(`/admin/ai?error=${encodeURIComponent(message)}`);
  }
  redirect("/admin/ai?saved=function");
}

export async function actionTestAiProvider(formData: FormData) {
  await requireAdminAction("ai.edit");
  const { testAiProvider } = await import("@/lib/ai-runtime");
  const result = await testAiProvider(clean(formData.get("id")));
  if (!result.ok) redirect(`/admin/ai?error=${encodeURIComponent(`Connection test failed: ${result.error}`)}`);
  redirect(`/admin/ai?tested=${encodeURIComponent(result.model)}`);
}

export async function actionSaveAiTakeover(formData: FormData) {
  await requireAdminAction("ai.edit");
  const { saveAiTakeoverSettings } = await import("@/lib/ai-runtime");
  try {
    await saveAiTakeoverSettings({
      failures: clean(formData.get("failures")),
      windowMinutes: clean(formData.get("windowMinutes")),
      cooldownMinutes: clean(formData.get("cooldownMinutes")),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the takeover settings.";
    redirect(`/admin/ai?error=${encodeURIComponent(message)}`);
  }
  redirect("/admin/ai?saved=takeover");
}
