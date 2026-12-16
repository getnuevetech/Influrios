"use server";

import { clientIpFrom } from "@/lib/client-ip";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/account-policy";
import {
  AUTH_LOCKOUT_GENERIC_MESSAGE,
  lockoutMessage,
  recordAuthFailure,
  recordAuthSuccess,
} from "@/lib/auth-lockout";
import {
  addDraftSocial,
  claimDraft,
  createDraftFromHandle,
  enteredSelfDescription,
  getDraft as getClaimDraft,
  publishDraft,
  setCreatorSession,
  updateDraftProfile,
  verifyDraft,
} from "@/lib/claim";
import { acquisitionSource } from "@/lib/acquisition";
import { normalizeProfileGender } from "@/lib/profile-media";

function clientIp(headerStore: Headers) {
  return clientIpFrom(headerStore);
}

export async function actionCreateDraft(formData: FormData) {
  const handle = String(formData.get("handle") ?? "").trim();
  const platformHint = String(formData.get("platform") ?? "").trim();
  const source = acquisitionSource({
    source: String(formData.get("source") ?? ""),
    utmSource: String(formData.get("utm_source") ?? ""),
    utmCampaign: String(formData.get("utm_campaign") ?? ""),
  });
  if (!handle) redirect("/claim?error=Enter+a+social+URL+or+handle");

  let draftId = "";
  try {
    const draft = await createDraftFromHandle(handle, "ORGANIC_SIGNUP", platformHint || undefined, source);
    draftId = draft.id;
    const { getAccountSession } = await import("@/lib/accounts");
    const account = await getAccountSession().catch(() => null);
    if (account) {
      const { prisma } = await import("@/lib/db");
      await prisma.onboardingSession.update({ where: { id: draft.id }, data: { userId: account.id } });
    }
    await setCreatorSession(draft.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not create draft";
    redirect(`/claim?error=${encodeURIComponent(message)}`);
  }
  redirect(`/claim/preview/${draftId}`);
}

export async function actionClaimDraft(formData: FormData) {
  const draftId = String(formData.get("draftId") ?? "");
  const nextRaw = String(formData.get("next") ?? "");
  const next = nextRaw.startsWith("/invite/") ? safeNextPath(nextRaw) : "";
  // Each claim mails a code: a few per email address and per visitor in a window, across every claim.
  const ip = clientIp(await headers());
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (await lockoutMessage("claim-send", ip, email)) {
    redirect(`${next || `/claim/preview/${draftId}`}?error=${encodeURIComponent(AUTH_LOCKOUT_GENERIC_MESSAGE)}`);
  }
  await recordAuthFailure("claim-send", ip, email);
  try {
    const draft = await claimDraft({
      draftId,
      email: String(formData.get("email") ?? ""),
      name: String(formData.get("name") ?? ""),
      gender: String(formData.get("gender") ?? ""),
      title: String(formData.get("title") ?? ""),
    });
    await setCreatorSession(draft.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Claim failed";
    redirect(`${next || `/claim/preview/${draftId}`}?error=${encodeURIComponent(message)}`);
  }
  redirect(`/claim/verify/${draftId}`);
}

/** A new code for a claimed draft whose code expired or ran out of tries. Counts toward the send limit. */
export async function actionResendClaimCode(formData: FormData) {
  const draftId = String(formData.get("draftId") ?? "");
  const ip = clientIp(await headers());
  const { resendClaimCode } = await import("@/lib/claim");
  const current = await getClaimDraft(draftId).catch(() => null);
  const email = current?.email ?? "";
  if (await lockoutMessage("claim-send", ip, email)) {
    redirect(`/claim/verify/${draftId}?error=${encodeURIComponent(AUTH_LOCKOUT_GENERIC_MESSAGE)}`);
  }
  await recordAuthFailure("claim-send", ip, email);
  try {
    await resendClaimCode(draftId);
  } catch (err) {
    redirect(`/claim/verify/${draftId}?error=${encodeURIComponent(err instanceof Error ? err.message : "Could not send a new code.")}`);
  }
  redirect(`/claim/verify/${draftId}?resent=1`);
}

export async function actionVerifyDraft(formData: FormData) {
  const draftId = String(formData.get("draftId") ?? "");
  const headerStore = await headers();
  const ip = clientIp(headerStore);
  // Wrong codes count per claim and per email address, so opening many claims for one email gains nothing.
  const pending = await getClaimDraft(draftId).catch(() => null);
  const emailKey = `email:${(pending?.email ?? "").trim().toLowerCase()}`;
  const locked = (await lockoutMessage("claim-verify", ip, draftId)) || (await lockoutMessage("claim-verify", ip, emailKey));
  if (locked) {
    redirect(`/claim/verify/${draftId}?error=${encodeURIComponent(AUTH_LOCKOUT_GENERIC_MESSAGE)}`);
  }
  try {
    await verifyDraft(draftId, String(formData.get("code") ?? ""));
    await setCreatorSession(draftId);
    await recordAuthSuccess("claim-verify", ip, draftId);
    // A temporary marketing account with no Card closes now that the email has a member account.
    const verified = await getClaimDraft(draftId).catch(() => null);
    await import("@/lib/marketing/store").then((lib) => lib.closeMarketingAccountForEmail(verified?.email)).catch(() => undefined);
  } catch (err) {
    await recordAuthFailure("claim-verify", ip, draftId);
    await recordAuthFailure("claim-verify", ip, emailKey);
    const message = err instanceof Error ? err.message : "Verification failed";
    redirect(`/claim/verify/${draftId}?error=${encodeURIComponent(message)}`);
  }
  const { getAccountSession } = await import("@/lib/accounts");
  const account = await getAccountSession().catch(() => null);
  if (!account) {
    // The email already had an account with a password: the Card is linked to it, and its owner logs in.
    redirect(
      `/login?next=${encodeURIComponent(`/claim/publish/${draftId}`)}&error=${encodeURIComponent("Your email is verified. Log in to your Influrios account to finish claiming this Card.")}`,
    );
  }
  if (!account.hasPassword) {
    redirect(`/account/password?next=${encodeURIComponent("/creator?welcome=1")}`);
  }
  // Account exists after email verify; dashboard first, with profile completion prompts.
  redirect("/creator?welcome=1");
}

export async function actionPublishDraft(formData: FormData) {
  const draftId = String(formData.get("draftId") ?? "");
  if (formData.get("creatorTerms") !== "on") {
    redirect(
      `/claim/publish/${draftId}?error=${encodeURIComponent("Agree to the Influencer Terms and Social Platform Integration Terms before publishing.")}`,
    );
  }
  try {
    const bio = String(formData.get("bio") ?? "").trim();
    const locationCity = String(formData.get("locationCity") ?? "").trim();
    const locationState = String(formData.get("locationState") ?? "").trim();
    const locationCountry = String(formData.get("locationCountry") ?? "").trim();
    const specialty = String(formData.get("specialty") ?? "").trim();
    if (formData.has("bio")) {
      await updateDraftProfile(draftId, {
        bio,
        locationCity,
        locationState,
        locationCountry,
        addressLine1: String(formData.get("addressLine1") ?? "").trim(),
        addressLine2: String(formData.get("addressLine2") ?? "").trim(),
        postalCode: String(formData.get("postalCode") ?? "").trim(),
        specialties: specialty ? [specialty] : [],
      });
    }
    const draft = await publishDraft(draftId);
    await setCreatorSession(draft.id);
    // A temporary marketing Card moves to this member Card now (same short link name), not at the next sweep.
    await import("@/lib/marketing/store").then((lib) => lib.closeMarketingAccountForEmail(draft.email)).catch(() => undefined);
    const { getAccountSession } = await import("@/lib/accounts");
    const { recordLegalEvent } = await import("@/lib/legal");
    const { prisma } = await import("@/lib/db");
    const account = await getAccountSession().catch(() => null);
    const byEmail = draft.email
      ? await prisma.user.findUnique({ where: { email: draft.email.trim().toLowerCase() } })
      : null;
    await recordLegalEvent({
      trigger: "creator_claim",
      context: "creator_claim",
      userId: account?.id ?? byEmail?.id ?? null,
      subjectKey: `creator:${draft.slug}`,
      userRole: "CREATOR",
      extraKeys: ["terms-of-service", "privacy-policy"],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Publish failed";
    redirect(`/claim/publish/${draftId}?error=${encodeURIComponent(message)}`);
  }
  redirect(`/creator?published=1`);
}

export async function actionAddDraftSocial(formData: FormData) {
  const draftId = String(formData.get("draftId") ?? "");
  const handle = String(formData.get("handle") ?? "").trim().replace(/^@/, "");
  if (!handle) redirect(`/claim/publish/${draftId}?error=${encodeURIComponent("Enter a handle")}`);
  try {
    await addDraftSocial(draftId, {
      platform: "TIKTOK",
      handle: `@${handle}`,
      url: `https://tiktok.com/@${handle}`,
      followers: 0,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not add social";
    redirect(`/claim/publish/${draftId}?error=${encodeURIComponent(message)}`);
  }
  redirect(`/claim/publish/${draftId}?added=1`);
}

export async function actionUpdateDashboardProfile(formData: FormData) {
  const draftId = String(formData.get("draftId") ?? "");
  let countryReview: string | null = null;
  try {
    const { getDraft } = await import("@/lib/claim");
    const { getInfluencerIdentity } = await import("@/lib/landing-pages");
    const draft = await getDraft(draftId);
    if (!draft) throw new Error("Draft not found");
    const identity = await getInfluencerIdentity();
    const allowed = [...identity.selfDescriptions];
    if (draft.title.trim() && !allowed.includes(draft.title)) allowed.push(draft.title);
    const chosen = enteredSelfDescription(String(formData.get("title") ?? ""), allowed);
    if (!chosen.ok) throw new Error(chosen.error);

    const saved = await updateDraftProfile(draftId, {
      displayName: String(formData.get("displayName") ?? "").trim() || undefined,
      title: chosen.title,
      bio: String(formData.get("bio") ?? "").trim() || undefined,
      locationCity: String(formData.get("locationCity") ?? "").trim() || undefined,
      locationState: String(formData.get("locationState") ?? "").trim() || undefined,
      locationCountry: String(formData.get("locationCountry") ?? "").trim() || undefined,
      addressLine1: String(formData.get("addressLine1") ?? "").trim(),
      addressLine2: String(formData.get("addressLine2") ?? "").trim(),
      postalCode: String(formData.get("postalCode") ?? "").trim(),
      gender: (() => {
        const raw = String(formData.get("gender") ?? "").trim();
        return raw ? normalizeProfileGender(raw) : undefined;
      })(),
      specialties: String(formData.get("specialty") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    });
    countryReview = saved.countryReview;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Save failed";
    redirect(`/dashboard/details?error=${encodeURIComponent(message)}`);
  }
  if (countryReview) redirect("/dashboard/details?country=review");
  redirect("/dashboard/details?saved=1");
}

export async function actionUpdateProfileMedia(formData: FormData) {
  const draftId = String(formData.get("draftId") ?? "");
  const intent = String(formData.get("intent") ?? "");
  try {
    const { saveAvatarUpload, saveCoverUpload, removeProfileUpload } = await import("@/lib/profile-uploads");
    const { getDraft } = await import("@/lib/claim");
    const draft = await getDraft(draftId);
    if (!draft) throw new Error("Draft not found");
    // Check ownership before any file is written.
    const { assertCanMutateDraft } = await import("@/lib/claim");
    await assertCanMutateDraft(draftId);
    const { allowMediaUpload } = await import("@/lib/upload-limits");
    if (!allowMediaUpload([`draft:${draftId}`, `ip:${clientIpFrom(await headers())}`])) {
      throw new Error("Too many image uploads. Try again in a few minutes.");
    }

    if (intent === "avatar") {
      const file = formData.get("avatar");
      if (!(file instanceof File) || file.size <= 0) throw new Error("Choose a profile photo.");
      const image = await saveAvatarUpload(file);
      await updateDraftProfile(draftId, { image });
      if (draft.image && draft.image !== image) await removeProfileUpload(draft.image);
    } else if (intent === "cover") {
      const file = formData.get("cover");
      if (!(file instanceof File) || file.size <= 0) throw new Error("Choose a banner image.");
      const coverImage = await saveCoverUpload(file);
      await updateDraftProfile(draftId, { coverImage });
      if (draft.coverImage && draft.coverImage !== coverImage) await removeProfileUpload(draft.coverImage);
    } else {
      throw new Error("Unknown media action.");
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not update images";
    redirect(`/dashboard/details?error=${encodeURIComponent(message)}`);
  }
  redirect("/dashboard/details?saved=1");
}
