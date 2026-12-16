"use server";

import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { redirect } from "next/navigation";
import { getAccountSession } from "@/lib/accounts";

function back(path: string, error: string) {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}`);
}

export async function actionStartPeerCollaboration(formData: FormData) {
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/collaboration/pairings");
  const pairingId = String(formData.get("pairingId") ?? "");
  const slugs = formData.getAll("memberSlug").map(String);
  const roles: Record<string, string> = {};
  for (const slug of slugs) roles[slug] = String(formData.get(`role_${slug}`) ?? "");
  const custom = formData.get("customSplit") === "on";
  const proposedSplit = custom ? slugs.map((slug) => Math.round(Number(formData.get(`share_${slug}`) ?? 0) * 100)) : null;
  const { startPeerCollaboration } = await import("@/lib/peer-collaboration");
  const result = await startPeerCollaboration({
    userId: account.id,
    pairingId,
    title: String(formData.get("title") ?? ""),
    scope: String(formData.get("scope") ?? ""),
    roles,
    proposedSplit,
  });
  if (!result.ok) back(`/collaboration/peer/new?pairing=${encodeURIComponent(pairingId)}`, result.error);
  else redirect(`/collaboration/peer/${result.id}`);
}

export async function actionAnswerSplit(formData: FormData) {
  const account = await getAccountSession();
  if (!account) redirect("/login");
  const id = String(formData.get("id") ?? "");
  const { answerProposedSplit } = await import("@/lib/peer-collaboration");
  const result = await answerProposedSplit({ userId: account.id, id, accept: formData.get("accept") === "yes" });
  if (!result.ok) back(`/collaboration/peer/${id}`, result.error);
  redirect(`/collaboration/peer/${id}`);
}

export async function actionAcceptSplit(formData: FormData) {
  formData.set("accept", "yes");
  return actionAnswerSplit(formData);
}

export async function actionDeclineSplit(formData: FormData) {
  formData.set("accept", "no");
  return actionAnswerSplit(formData);
}

export async function actionSignAndPay(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const account = await getAccountSession();
  if (!account) redirect("/login");
  const id = String(formData.get("id") ?? "");
  const { signAndPay } = await import("@/lib/peer-collaboration");
  const result = await signAndPay({ userId: account.id, email: account.email, id, typedName: String(formData.get("typedName") ?? "") });
  if (!result.ok) back(`/collaboration/peer/${id}`, result.error);
  else if (!result.paid && result.url) redirect(result.url);
  else redirect(`/collaboration/peer/${id}?paid=1`);
}
