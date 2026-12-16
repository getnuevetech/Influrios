import { NextRequest, NextResponse } from "next/server";
import { resolveAppOrigin } from "@/lib/billing";
import { trackedPath, type TrafficPage } from "@/lib/marketing/traffic";
import { landingPageById } from "@/lib/marketing/landing-pages";
import { openShortLink } from "@/lib/marketing/traffic-store";

export const dynamic = "force-dynamic";

/**
 * Short version of a marketing tracked link: influrios.com/go/{code} opens the landing page with the
 * link's UTM tags. It lives on the main site, so it can never take an inflr.me/{name} Card link.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const link = await openShortLink(code);
  // A link to an admin-made page opens it while it is live, else the built-in page of its funnel.
  const landing = link?.landingPageId ? await landingPageById(link.landingPageId) : null;
  const path = landing?.status === "live" ? `/${landing.slug}` : undefined;
  const target = link
    ? trackedPath({ page: link.page as TrafficPage, source: link.channelKey, medium: link.medium, campaign: link.campaign, path })
    : "/";
  // Behind the proxy request.nextUrl.origin is the container address (https://0.0.0.0:3000), so the
  // redirect uses the public site origin, as the other redirects do.
  const origin = resolveAppOrigin({
    proto: request.headers.get("x-forwarded-proto"),
    host: request.headers.get("x-forwarded-host") || request.headers.get("host"),
  });
  const response = NextResponse.redirect(new URL(target, origin), 302);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
}
