"use server";

import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";
import { prisma } from "@/lib/db";
import {
  acceptAirwallexTerms,
  airwallexBankForm,
  reopenAirwallexIdentityCheck,
  saveAirwallexBankAccount,
} from "@/lib/providers/airwallex-onboarding";

const PAGE = "/creator/earnings/airwallex";

function isRedirect(error: unknown) {
  return typeof error === "object" && error !== null && "digest" in error && String((error as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT");
}

async function currentCreator() {
  const account = await getAccountSession();
  if (!account) redirect(`/login?next=${encodeURIComponent(PAGE)}`);
  const creator = await prisma.creator.findUnique({ where: { userId: account.id }, select: { id: true } });
  if (!creator) redirect("/claim");
  return { account, creator };
}

/** The influencer accepts Airwallex's terms; when, from which IP address and browser is passed to Airwallex. */
export async function actionAcceptAirwallexTerms(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const { account, creator } = await currentCreator();
  if (formData.get("agree") !== "1") redirect(`${PAGE}?error=${encodeURIComponent("Tick the box to accept the terms.")}`);
  const list = await headers();
  const ipAddress = (list.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || list.get("x-real-ip") || "";
  const userAgent = list.get("user-agent") ?? "";
  let url: string | undefined;
  try {
    const result = await acceptAirwallexTerms({
      creatorId: creator.id,
      email: account.email,
      terms: { agreedAt: new Date().toISOString(), ipAddress, userAgent },
    });
    if (!result.ok) throw new Error(result.error);
    url = "url" in result ? result.url : undefined;
  } catch (error) {
    if (isRedirect(error)) throw error;
    redirect(`${PAGE}?error=${encodeURIComponent(error instanceof Error ? error.message.slice(0, 280) : "Could not open the payout account.")}`);
  }
  if (url?.startsWith("https://")) redirect(url);
  redirect(`${PAGE}?saved=account`);
}

export async function actionContinueAirwallexIdentity() {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const { creator } = await currentCreator();
  const result = await reopenAirwallexIdentityCheck(creator.id);
  if (!result.ok) redirect(`${PAGE}?error=${encodeURIComponent(result.error.slice(0, 280))}`);
  redirect(result.url);
}

export async function actionSaveAirwallexBank(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const { creator } = await currentCreator();
  let nameCheck = "";
  try {
    const form = await airwallexBankForm(creator.id);
    if (!form.ok) throw new Error(form.error);
    const values: Record<string, string> = {};
    for (const field of form.fields) values[field.path] = String(formData.get(field.path) ?? "");
    const saved = await saveAirwallexBankAccount({ creatorId: creator.id, values });
    if (!saved.ok) throw new Error(saved.error);
    nameCheck = saved.nameCheck;
  } catch (error) {
    if (isRedirect(error)) throw error;
    redirect(`${PAGE}?error=${encodeURIComponent(error instanceof Error ? error.message.slice(0, 280) : "Could not save the bank account.")}`);
  }
  redirect(`${PAGE}?saved=bank-${nameCheck}`);
}
