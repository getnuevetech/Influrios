import { NextRequest, NextResponse } from "next/server";
import { cookieIsSecure } from "@/lib/admin-auth";
import { guestKeyHash } from "@/lib/marketing/request";
import { getIntakeSettings } from "@/lib/marketing/settings";
import { decodeTouch, encodeTouch, looksLikeBot, TOUCH_COOKIE, TOUCH_COOKIE_DAYS, trafficPage, type TrafficPage } from "@/lib/marketing/traffic";
import { recordVisit } from "@/lib/marketing/traffic-store";

export const dynamic = "force-dynamic";

const SWITCH: Record<TrafficPage, "cardIntakeEnabled" | "influencerIntakeEnabled" | "businessIntakeEnabled" | "globalIntakeEnabled"> = {
  card: "cardIntakeEnabled",
  influencer: "influencerIntakeEnabled",
  business: "businessIntakeEnabled",
  global: "globalIntakeEnabled",
};

/**
 * One landing-page visit, sent by the page itself after it loads (link previews and crawlers do not run it).
 * Body: { page, utm_source?, utm_medium?, utm_campaign?, referrer? }. Keeps the browser's first channel in
 * a cookie so a later save or signup still counts for it. Stores no address, email or browser id.
 */
export async function POST(request: NextRequest) {
  const done = () => new NextResponse(null, { status: 204 });
  if (looksLikeBot(request.headers.get("user-agent"))) return done();
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return done();
  }
  const page = trafficPage(String(body.page ?? ""));
  if (!page) return done();
  const settings = await getIntakeSettings().catch(() => null);
  if (!settings?.[SWITCH[page.key]]) return done();
  const firstTouch = decodeTouch(request.cookies.get(TOUCH_COOKIE)?.value);
  const result = await recordVisit({
    page: page.key,
    guestKeyHash: await guestKeyHash().catch(() => ""),
    utmSource: body.utm_source,
    utmMedium: body.utm_medium,
    utmCampaign: body.utm_campaign,
    referrer: body.referrer,
    requestHost: request.headers.get("x-forwarded-host") || request.headers.get("host") || "",
    firstTouch,
  }).catch(() => null);
  const response = done();
  if (result?.setCookie) {
    response.cookies.set(TOUCH_COOKIE, encodeTouch({ ...result.touch, page: page.key }), {
      httpOnly: true,
      secure: cookieIsSecure(request.headers.get("x-forwarded-proto")),
      sameSite: "lax",
      path: "/",
      maxAge: TOUCH_COOKIE_DAYS * 86_400,
    });
  }
  return response;
}
