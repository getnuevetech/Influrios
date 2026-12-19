"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { beginMailInvitationTest, saveMailSettings } from "@/lib/mail";

function clean(value: FormDataEntryValue | null, max: number) {
  return String(value ?? "").trim().slice(0, max);
}

export async function actionSaveMailSettings(formData: FormData) {
  await requireAdminAction("mail.edit");
  const enabled = formData.get("enabled") === "on";
  try {
    await saveMailSettings({
      host: clean(formData.get("host"), 200),
      port: Number(formData.get("port") ?? 587),
      username: clean(formData.get("username"), 200),
      fromAddress: clean(formData.get("fromAddress"), 200),
      fromName: clean(formData.get("fromName"), 80),
      password: String(formData.get("password") ?? ""),
      enabled,
      clearSecret: formData.get("clearSecret") === "on",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save SMTP settings.";
    redirect(`/admin/mail?error=${encodeURIComponent(message.slice(0, 300))}`);
  }
  revalidatePath("/admin/mail");
  redirect(enabled ? "/admin/mail?saved=1" : "/admin/mail?saved=1&warn=enabled");
}

/** The support address, set on Support tickets: new tickets and member replies are emailed to it. */
export async function actionSaveSupportSettings(formData: FormData) {
  await requireAdminAction("support.reply");
  const { saveSupportSettings } = await import("@/lib/support");
  const saved = await saveSupportSettings({ email: clean(formData.get("supportEmail"), 200) });
  if (!saved.ok) redirect(`/admin/support?error=${encodeURIComponent(saved.error)}#support-contact`);
  revalidatePath("/admin/support");
  revalidatePath("/support");
  redirect("/admin/support?saved=contact#support-contact");
}

export async function actionSendMailTest(formData: FormData) {
  await requireAdminAction("mail.edit");
  const to = clean(formData.get("to"), 200);
  if (!to.includes("@")) {
    redirect(`/admin/mail?error=${encodeURIComponent("Enter a valid test recipient email.")}`);
  }
  const started = await beginMailInvitationTest(to, (work) => {
    after(() => {
      void work();
    });
  });
  revalidatePath("/admin/mail");
  revalidatePath("/admin/jobs");
  if (!started.ok) {
    redirect(`/admin/mail?error=${encodeURIComponent(started.message.slice(0, 300))}`);
  }
  redirect("/admin/mail?sent=started");
}

