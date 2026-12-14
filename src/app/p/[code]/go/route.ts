import { NextRequest, NextResponse } from "next/server";

import { resolveAppOrigin } from "@/lib/billing";
import { clientIpFrom } from "@/lib/client-ip";
import { recordCampaignEvent } from "@/lib/campaign-pages/tracking";

export const dynamic = "force-dynamic";

/** The page's button: count the click, then send the visitor to the owner's link. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const result = await recordCampaignEvent({
    code,
    kind: "cta_click",
    placement: request.nextUrl.searchParams.get("s"),
    utmSource: request.nextUrl.searchParams.get("utm_source"),
    referrer: request.headers.get("referer"),
    requestHost: request.headers.get("x-forwarded-host") || request.headers.get("host") || "",
    ip: clientIpFrom(request.headers),
    userAgent: request.headers.get("user-agent"),
  }).catch(() => ({ counted: false, ctaUrl: null, pageCode: null }));
  const origin = resolveAppOrigin({
    proto: request.headers.get("x-forwarded-proto"),
    host: request.headers.get("x-forwarded-host") || request.headers.get("host"),
  });
  const target = result.ctaUrl ?? new URL(`/p/${result.pageCode ?? ""}`, origin).toString();
  const response = NextResponse.redirect(target, 302);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Robots-Tag", "noindex");
  response.headers.set("Referrer-Policy", "origin");
  return response;
}
