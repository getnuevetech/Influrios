"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { saveIntelligenceNotes } from "@/lib/intelligence";

export async function actionSaveIntelligenceNotes(formData: FormData) {
  await requireAdminAction("intelligence.edit");
  await saveIntelligenceNotes({
    notes: String(formData.get("notes") ?? ""),
    watchedSpecialties: formData.getAll("watched").map(String),
  });
  revalidatePath("/admin/intelligence");
  redirect("/admin/intelligence?saved=1");
}
