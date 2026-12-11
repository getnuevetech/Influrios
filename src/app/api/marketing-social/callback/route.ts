import { NextRequest, NextResponse } from "next/server";
import { oauthAppOrigin } from "@/lib/billing";
import { prisma } from "@/lib/db";
import { guestKeyHash, requestIpHash } from "@/lib/marketing/request";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { createCardDraft, recordMarketingEvent } from "@/lib/marketing/store";
import { OAUTH_ATTEMPT_TTL_MS } from "@/lib/oauth-attempt";
import { marketingSocialProfile } from "@/lib/social-connect";

export const dynamic = "force-dynamic";

function publicOrigin(request: NextRequest) {
  return oauthAppOrigin({
    proto: request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", ""),
    host: request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
  });
}

/** Back to the Card page. Provider text from the URL is never shown: a crafted link could put any message on the site. */
function backTo(request: NextRequest, params: Record<string, string>) {
  const url = new URL("/get-your-card", publicOrigin(request));
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return NextResponse.redirect(url, { status: 303 });
}

/**
 * Marketing callback for "Connect Instagram, TikTok or YouTube" on /get-your-card. One use per attempt,
 * only from the browser that started it, within the usual OAuth window. Reads the public handle and
 * follower count, builds the Card preview, and drops the access token.
 */
export async function GET(request: NextRequest) {
  const settings = await getIntakeSettings();
  if (!settings.cardIntakeEnabled || !settings.socialConnectEnabled) return backTo(request, {});
  const state = request.nextUrl.searchParams.get("state") ?? "";
  const code = (request.nextUrl.searchParams.get("code") ?? "").replace(/#_*$/, "").trim();
  const attempt = state ? await prisma.marketingSocialAttempt.findUnique({ where: { state } }) : null;
  if (!attempt) return backTo(request, { error: "This sign-in has expired. Try again or type your handle." });
  if (attempt.guestKeyHash !== (await guestKeyHash())) {
    return backTo(request, { error: "Finish the sign-in in the same browser you started it in." });
  }
  const used = await prisma.marketingSocialAttempt.deleteMany({ where: { id: attempt.id } });
  if (used.count !== 1) return backTo(request, { error: "This sign-in has expired. Try again or type your handle." });
  if (Date.now() - attempt.createdAt.getTime() > OAUTH_ATTEMPT_TTL_MS) {
    return backTo(request, { error: "This sign-in has expired. Try again or type your handle." });
  }
  if (!code || request.nextUrl.searchParams.get("error")) {
    return backTo(request, { error: "The sign-in was not finished. Nothing was connected. You can type your handle instead." });
  }
  const profile = await marketingSocialProfile({ platform: attempt.platform, code, redirectUri: attempt.redirectUri, codeVerifier: attempt.pkceVerifier });
  if (!profile.ok) return backTo(request, { error: profile.error });
  const { resolveSocialAvatar } = await import("@/lib/claim");
  const avatar = await resolveSocialAvatar(profile.platform as Parameters<typeof resolveSocialAvatar>[0], profile.handle).catch(() => null);
  try {
    const draft = await createCardDraft({
      guestKeyHash: attempt.guestKeyHash,
      ipHash: attempt.ipHash || (await requestIpHash()),
      displayName: attempt.displayName || profile.handle,
      platform: profile.platform,
      handle: profile.handle,
      specialty: attempt.specialty,
      locationCity: attempt.locationCity,
      locationCountry: attempt.locationCountry,
      avatarUrl: avatar ?? "",
      followers: profile.followers,
      socialConnected: true,
      source: attempt.source,
      campaign: attempt.campaign,
      medium: attempt.medium,
    });
    await recordMarketingEvent("card", "social_connected", { source: draft.source, campaign: draft.campaign, medium: draft.medium });
    return backTo(request, { d: draft.id });
  } catch (error) {
    return backTo(request, { error: error instanceof Error ? error.message : "Could not build your Card." });
  }
}
