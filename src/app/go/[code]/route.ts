import { NextRequest, NextResponse } from "next/server";
import { trackedPath, type TrafficPage } from "@/lib/marketing/traffic";
import { openShortLink } from "@/lib/marketing/traffic-store";

export const dynamic = "force-dynamic";

/**
 * Short version of a marketing tracked link: influrios.com/go/{code} opens the landing page with the
 * link's UTM tags. It lives on the main site, so it can never take an inflr.me/{name} Card link.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const link = await openShortLink(code);
  const target = link
    ? trackedPath({ page: link.page as TrafficPage, source: link.channelKey, medium: link.medium, campaign: link.campaign })
    : "/";
  const response = NextResponse.redirect(new URL(target, request.nextUrl.origin), 302);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
}
