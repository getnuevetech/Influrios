"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getAccountSession } from "@/lib/accounts";
import { accountAudience } from "@/lib/account-audience";
import { allowMediaUpload } from "@/lib/upload-limits";
import { saveCampaignUpload } from "@/lib/campaign-pages/media";
import { archiveCampaignPage, saveCampaignDraft } from "@/lib/campaign-pages/pages";
import { checkCampaignAccess, endCampaignPage, resolveCampaignOwner } from "@/lib/campaign-pages/store";
import { campaignBasePath, type CampaignAudience } from "@/lib/campaign-pages/paths";

/**
 * Every action re-reads the session and the owner, and checks the audience against the signed-in role,
 * so a posted audience or page id can never act on another account.
 */
async function currentOwner(audienceInput: FormDataEntryValue | null) {
  const session = await getAccountSession().catch(() => null);
  if (!session) return null;
  const audience: CampaignAudience = audienceInput === "business" ? "business" : "creator";
  if (accountAudience(session) !== audience) return null;
  const owner = await resolveCampaignOwner({ userId: session.id, audience });
  return owner ? { owner, session, audience } : null;
}

export type DraftState = { ok: boolean; error?: string; field?: string; pageId?: string; savedAt?: string } | null;

export async function actionSaveCampaignDraft(_prev: DraftState, formData: FormData): Promise<DraftState> {
  const found = await currentOwner(formData.get("audience"));
  if (!found) return { ok: false, error: "Sign in again to save this page." };
  let content: unknown = {};
  try {
    content = JSON.parse(String(formData.get("content") ?? "{}"));
  } catch {
    return { ok: false, error: "The page could not be read. Reload and try again." };
  }
  const pageId = String(formData.get("pageId") ?? "") || null;
  const result = await saveCampaignDraft({
    owner: found.owner,
    actorUserId: found.session.id,
    pageId,
    code: String(formData.get("code") ?? ""),
    timeZone: String(formData.get("timeZone") ?? ""),
    content,
  });
  if (!result.ok) return { ok: false, error: result.error, field: result.field };
  const base = campaignBasePath(found.audience);
  revalidatePath(base);
  if (!pageId) redirect(`${base}/${result.pageId}?saved=1`);
  return { ok: true, pageId: result.pageId, savedAt: new Date().toISOString() };
}

export type UploadState = { ok: boolean; error?: string; assetId?: string } | null;

export async function actionUploadCampaignImage(_prev: UploadState, formData: FormData): Promise<UploadState> {
  const found = await currentOwner(formData.get("audience"));
  if (!found) return { ok: false, error: "Sign in again to upload." };
  const blocked = await checkCampaignAccess(found.owner, "draft");
  if (blocked) return { ok: false, error: blocked.message };
  if (!allowMediaUpload([`campaign:${found.owner.key}`])) return { ok: false, error: "Too many uploads. Try again in a few minutes." };
  const file = formData.get("image");
  if (!(file instanceof File)) return { ok: false, error: "Choose an image to upload." };
  const pageId = String(formData.get("pageId") ?? "") || null;
  const result = await saveCampaignUpload({ owner: found.owner, file, pageId });
  return result.ok ? { ok: true, assetId: result.assetId } : { ok: false, error: result.error };
}

export async function actionArchiveCampaignPage(formData: FormData) {
  const found = await currentOwner(formData.get("audience"));
  if (!found) redirect("/login");
  const base = campaignBasePath(found.audience);
  const result = await archiveCampaignPage(found.owner, String(formData.get("pageId") ?? ""), found.session.id);
  revalidatePath(base);
  redirect(result.ok ? `${base}?notice=archived` : `${base}?error=${encodeURIComponent(result.error)}`);
}

export async function actionEndCampaignPage(formData: FormData) {
  const found = await currentOwner(formData.get("audience"));
  if (!found) redirect("/login");
  const base = campaignBasePath(found.audience);
  const result = await endCampaignPage({ owner: found.owner, pageId: String(formData.get("pageId") ?? ""), actorUserId: found.session.id });
  revalidatePath(base);
  redirect(result.ok ? `${base}?notice=ended` : `${base}?error=${encodeURIComponent(result.refusal.message)}`);
}
