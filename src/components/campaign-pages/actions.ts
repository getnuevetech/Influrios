"use server";

import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";

import { getAccountSession } from "@/lib/accounts";
import { accountAudience } from "@/lib/account-audience";
import { allowMediaUpload } from "@/lib/upload-limits";
import { saveCampaignUpload } from "@/lib/campaign-pages/media";
import { archiveCampaignPage, saveCampaignDraft } from "@/lib/campaign-pages/pages";
import { checkCampaignAccess, endCampaignPage, resolveCampaignOwner } from "@/lib/campaign-pages/store";
import { campaignRoleAllows } from "@/lib/campaign-pages/capacity";
import { pauseCampaignPage, resumeCampaignPage, submitForReview } from "@/lib/campaign-pages/publish";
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

export type DraftState = {
  ok: boolean;
  error?: string;
  field?: string;
  pageId?: string;
  savedAt?: string;
  /** The page is approved: these saved changes are not live and must be sent for review again. */
  needsReview?: boolean;
  submitted?: "page" | "changes";
  issues?: { field: string; message: string }[];
  action?: "upgrade" | "buy_extra";
} | null;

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
  if (formData.get("intent") === "submit") {
    const sent = await submitForReview({ owner: found.owner, pageId: result.pageId, actorUserId: found.session.id });
    if (!sent.ok) {
      if (!pageId) redirect(`${base}/${result.pageId}?saved=1&submit_error=${encodeURIComponent(sent.message)}`);
      return {
        ok: false,
        pageId: result.pageId,
        error: sent.message,
        field: sent.issues?.[0]?.field,
        issues: sent.issues,
        action: sent.refusal?.action,
      };
    }
    revalidatePath(base);
    // Start the review right after the response instead of waiting for the next job run.
    // Only review jobs: older queued jobs of other kinds must not keep this one waiting.
    after(async () => {
      const { processDueJobs } = await import("@/lib/jobs");
      await processDueJobs(4, ["campaign_page_review"]).catch((error) => console.error("campaign review", error));
    });
    redirect(`${base}?notice=${sent.kind === "page" ? "submitted" : "changes"}`);
  }
  if (!pageId) redirect(`${base}/${result.pageId}?saved=1`);
  return { ok: true, pageId: result.pageId, savedAt: new Date().toISOString(), needsReview: result.needsReview };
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

export type DeleteImageState = { ok: boolean; error?: string; assetId?: string; at?: number } | null;

/** The X on an AI image in the editor. The chosen image (even if not saved yet) is never deleted. */
export async function actionDeleteCampaignImage(_prev: DeleteImageState, formData: FormData): Promise<DeleteImageState> {
  const assetId = String(formData.get("assetId") ?? "");
  const found = await currentOwner(formData.get("audience"));
  if (!found) return { ok: false, error: "Sign in again to delete images.", assetId, at: Date.now() };
  const blocked = await checkCampaignAccess(found.owner, "draft");
  if (blocked) return { ok: false, error: blocked.message, assetId, at: Date.now() };
  const { deleteOwnerAiImage } = await import("@/lib/campaign-pages/retention");
  const result = await deleteOwnerAiImage({ ownerKey: found.owner.key, assetId, chosenAssetId: String(formData.get("chosenAssetId") ?? "") });
  return result.ok ? { ok: true, assetId, at: Date.now() } : { ok: false, error: result.error, assetId, at: Date.now() };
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

export async function actionPauseCampaignPage(formData: FormData) {
  const found = await currentOwner(formData.get("audience"));
  if (!found) redirect("/login");
  const base = campaignBasePath(found.audience);
  const result = await pauseCampaignPage({ owner: found.owner, pageId: String(formData.get("pageId") ?? ""), actorUserId: found.session.id });
  revalidatePath(base);
  redirect(result.ok ? `${base}?notice=paused` : `${base}?error=${encodeURIComponent(result.message)}`);
}

export async function actionResumeCampaignPage(formData: FormData) {
  const found = await currentOwner(formData.get("audience"));
  if (!found) redirect("/login");
  const base = campaignBasePath(found.audience);
  const result = await resumeCampaignPage({ owner: found.owner, pageId: String(formData.get("pageId") ?? ""), actorUserId: found.session.id });
  revalidatePath(base);
  redirect(result.ok ? `${base}?notice=resumed` : `${base}?error=${encodeURIComponent(result.message)}`);
}

async function ownerName(found: NonNullable<Awaited<ReturnType<typeof currentOwner>>>) {
  const { prisma } = await import("@/lib/db");
  if (found.owner.workspaceId) {
    const ws = await prisma.businessWorkspace.findUnique({ where: { id: found.owner.workspaceId }, select: { name: true } });
    return ws?.name || found.session.name || "Business";
  }
  const creator = await prisma.creator.findUnique({ where: { userId: found.session.id }, select: { displayName: true } });
  return creator?.displayName || found.session.name || "Influencer";
}

export type CopyState = {
  ok: boolean;
  error?: string;
  draft?: { headline: string; summary: string; details: string; ctaLabel: string };
  at?: number;
} | null;

/** Draft copy with AI. The draft fills the editor for the owner to review; nothing is saved until they save. */
export async function actionDraftCampaignCopy(_prev: CopyState, formData: FormData): Promise<CopyState> {
  const found = await currentOwner(formData.get("audience"));
  if (!found) return { ok: false, error: "Sign in again to use AI." };
  const { cleanContent } = await import("@/lib/campaign-pages/content");
  const { draftCopyFor } = await import("@/lib/campaign-pages/ai");
  let content: unknown = {};
  try {
    content = JSON.parse(String(formData.get("content") ?? "{}"));
  } catch {
    return { ok: false, error: "The page could not be read. Reload and try again." };
  }
  const result = await draftCopyFor({
    owner: found.owner,
    ownerName: await ownerName(found),
    content: cleanContent(content),
    secondOption: formData.get("secondOption") === "1",
  });
  return result.ok ? { ok: true, draft: result.draft, at: Date.now() } : { ok: false, error: result.message };
}

export type ImageRequestState = { ok: boolean; error?: string; assetId?: string; at?: number } | null;

/** Start an AI image. The editor polls for it; it never replaces the chosen image until "Use this image". */
export async function actionRequestCampaignImage(_prev: ImageRequestState, formData: FormData): Promise<ImageRequestState> {
  const found = await currentOwner(formData.get("audience"));
  if (!found) return { ok: false, error: "Sign in again to use AI." };
  const { cleanContent } = await import("@/lib/campaign-pages/content");
  const { requestCampaignImage } = await import("@/lib/campaign-pages/ai");
  let content: unknown = {};
  try {
    content = JSON.parse(String(formData.get("content") ?? "{}"));
  } catch {
    return { ok: false, error: "The page could not be read. Reload and try again." };
  }
  const result = await requestCampaignImage({
    owner: found.owner,
    content: cleanContent(content),
    pageId: String(formData.get("pageId") ?? "") || null,
    secondOption: formData.get("secondOption") === "1",
  });
  if (!result.ok) return { ok: false, error: result.message };
  after(async () => {
    const { processDueJobs } = await import("@/lib/jobs");
    await processDueJobs(4, ["campaign_page_image"]).catch((error) => console.error("campaign image", error));
  });
  return { ok: true, assetId: result.assetId, at: Date.now() };
}

/** Buy one extra page: off to the payment page of the buyer's country gateway; the credit appears when it confirms the payment. */
export async function actionBuyCampaignPage(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const found = await currentOwner(formData.get("audience"));
  if (!found) redirect("/login");
  const base = campaignBasePath(found.audience);
  const { headers } = await import("next/headers");
  const { resolveAppOrigin } = await import("@/lib/billing");
  const { startExtraPagePurchase } = await import("@/lib/campaign-pages/purchase");
  const h = await headers();
  const origin = resolveAppOrigin({ proto: h.get("x-forwarded-proto"), host: h.get("x-forwarded-host") ?? h.get("host") });
  const started = await startExtraPagePurchase({ owner: found.owner, actorUserId: found.session.id, email: found.session.email, returnUrl: `${origin}${base}` });
  if (!started.ok) redirect(`${base}?error=${encodeURIComponent(started.error)}`);
  redirect(started.url);
}

export async function actionAddCampaignLink(formData: FormData) {
  const found = await currentOwner(formData.get("audience"));
  if (!found) redirect("/login");
  const pageId = String(formData.get("pageId") ?? "");
  const back = `${campaignBasePath(found.audience)}/${pageId}/analytics`;
  if (!campaignRoleAllows(found.owner.role, "draft")) redirect(`${back}?error=${encodeURIComponent("Your role can't add links.")}`);
  const { createPlacement } = await import("@/lib/campaign-pages/tracking");
  const made = await createPlacement({ owner: found.owner, actorUserId: found.session.id, pageId, name: formData.get("name"), source: formData.get("source") });
  if (!made.ok) redirect(`${back}?error=${encodeURIComponent(made.error)}`);
  revalidatePath(back);
  redirect(`${back}?notice=link_added#links`);
}

export async function actionRemoveCampaignLink(formData: FormData) {
  const found = await currentOwner(formData.get("audience"));
  if (!found) redirect("/login");
  const pageId = String(formData.get("pageId") ?? "");
  const back = `${campaignBasePath(found.audience)}/${pageId}/analytics`;
  if (!campaignRoleAllows(found.owner.role, "draft")) redirect(`${back}?error=${encodeURIComponent("Your role can't remove links.")}`);
  const { archivePlacement } = await import("@/lib/campaign-pages/tracking");
  const done = await archivePlacement({ owner: found.owner, actorUserId: found.session.id, placementId: String(formData.get("placementId") ?? "") });
  if (!done.ok) redirect(`${back}?error=${encodeURIComponent(done.error)}`);
  revalidatePath(back);
  redirect(`${back}?notice=link_removed#links`);
}
