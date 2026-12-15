import { NextRequest, NextResponse } from "next/server";

import { clientIpFrom } from "@/lib/client-ip";
import { recordCampaignEvent } from "@/lib/campaign-pages/tracking";

export const dynamic = "force-dynamic";

/**
 * One visit to a live campaign page, sent by the page after it loads (crawlers and link previews don't
 * run it). Body: { code, s?, utm_source?, referrer? }. Stores a daily salted hash, never the address.
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return new NextResponse(null, { status: 204 });
  }
  await recordCampaignEvent({
    code: String(body.code ?? ""),
    kind: "visit",
    placement: body.s,
    utmSource: body.utm_source,
    referrer: body.referrer,
    requestHost: request.headers.get("x-forwarded-host") || request.headers.get("host") || "",
    ip: clientIpFrom(request.headers),
    userAgent: request.headers.get("user-agent"),
  }).catch(() => null);
  return new NextResponse(null, { status: 204 });
}
