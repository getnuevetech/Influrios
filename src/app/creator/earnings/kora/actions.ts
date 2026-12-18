"use server";

import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";
import { countryCodeFromLocation } from "@/lib/contract-wizard";
import { prisma } from "@/lib/db";
import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { saveKoraPayoutAccount } from "@/lib/providers/kora-payouts";

const PAGE = "/creator/earnings/kora";

/** Save (or change) where Kora pays the influencer. Changing it runs the name check again. */
export async function actionSaveKoraPayout(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification on bank changes (security review M8).
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(PAGE)}`);
  const creator = await prisma.creator.findUnique({ where: { userId: account.id }, select: { id: true, locationCountry: true } });
  if (!creator) redirect("/claim");
  const country = countryCodeFromLocation(creator.locationCountry ?? null) ?? "";
  const method = String(formData.get("method") ?? "");
  const saved = await saveKoraPayoutAccount({
    creatorId: creator.id,
    country,
    method,
    code: String(formData.get(method === "momo" ? "operator" : "bank") ?? ""),
    number: String(formData.get("number") ?? ""),
  }).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : "Could not save the payout account." }));
  if (!saved.ok) redirect(`${PAGE}?error=${encodeURIComponent(saved.error.slice(0, 280))}`);
  redirect(`${PAGE}?saved=${encodeURIComponent(saved.nameCheck)}`);
}
