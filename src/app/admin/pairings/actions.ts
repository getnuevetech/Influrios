"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { dismissPairing, generatePairings, notifyPairing, savePairingSettings } from "@/lib/influencer-pairing";

const PAGE = "/admin/pairings";

export async function actionSavePairingSettings(formData: FormData) {
  await requireAdminAction("matching.manage_optins");
  await savePairingSettings({
    enabled: formData.get("enabled") === "on",
    autoNotify: formData.get("autoNotify") === "on",
    allowTrios: formData.get("allowTrios") === "on",
    minScore: Number(formData.get("minScore")),
    maxPerInfluencer: Number(formData.get("maxPerInfluencer")),
  });
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=settings`);
}

export async function actionFindPairsNow() {
  await requireAdminAction("matching.create_intros");
  const result = await generatePairings();
  revalidatePath(PAGE);
  redirect(
    `${PAGE}?found=${result.created}&sent=${result.notified}&ai=${result.aiExplained}`,
  );
}

export async function actionNotifyPairing(formData: FormData) {
  await requireAdminAction("matching.create_intros");
  const result = await notifyPairing(String(formData.get("id") ?? ""));
  revalidatePath(PAGE);
  if (!result.ok) redirect(`${PAGE}?error=${encodeURIComponent(result.error ?? "Could not send.")}`);
  redirect(`${PAGE}?saved=sent`);
}

export async function actionNotifyAllSuggested() {
  await requireAdminAction("matching.create_intros");
  const { prisma } = await import("@/lib/db");
  const rows = await prisma.influencerPairing.findMany({ where: { status: "suggested" }, select: { id: true }, take: 100 });
  let sent = 0;
  for (const row of rows) if ((await notifyPairing(row.id)).ok) sent += 1;
  revalidatePath(PAGE);
  redirect(`${PAGE}?sent=${sent}`);
}

export async function actionDismissPairing(formData: FormData) {
  await requireAdminAction("matching.advance_intros");
  await dismissPairing(String(formData.get("id") ?? ""));
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=dismissed`);
}
