"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";

const PATH = "/admin/marketing/waitlist";

/** Email a country's waitlist that Influrios is open there now. */
export async function actionEmailCountryWaitlist(formData: FormData) {
  const session = await requireAdminAction("marketing.edit");
  const country = String(formData.get("country") ?? "");
  if (formData.get("confirm") !== "on") redirect(`${PATH}?error=${encodeURIComponent("Tick the box to confirm the send.")}`);
  const { emailCountryWaitlist } = await import("@/lib/country-waitlist");
  let note = "";
  try {
    const result = await emailCountryWaitlist({ countryCode: country, actor: session.email });
    note = `${result.country}: ${result.sent} sent${result.failed ? `, ${result.failed} failed (${result.firstError})` : ""}${result.left ? `, ${result.left} still waiting (send again)` : ""}.`;
  } catch (error) {
    redirect(`${PATH}?error=${encodeURIComponent(error instanceof Error ? error.message : "Could not send.")}`);
  }
  revalidatePath(PATH);
  redirect(`${PATH}?saved=${encodeURIComponent(note)}`);
}
