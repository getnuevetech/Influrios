"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";
import { respondToPairing } from "@/lib/influencer-pairing";

export async function actionRespondToPairing(formData: FormData) {
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/collaboration/pairings");
  const response = formData.get("response") === "interested" ? "interested" : "not_now";
  const result = await respondToPairing(account.id, String(formData.get("id") ?? ""), response);
  revalidatePath("/collaboration/pairings");
  if (!result.ok) redirect(`/collaboration/pairings?error=${encodeURIComponent(result.error ?? "Could not save your answer.")}`);
  redirect(`/collaboration/pairings?answered=${result.status}`);
}
