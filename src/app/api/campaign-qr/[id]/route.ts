import { NextRequest, NextResponse } from "next/server";

import { getAccountSession } from "@/lib/accounts";
import { accountAudience } from "@/lib/account-audience";
import { buildBrandedQrSvg } from "@/lib/branded-qr";
import { prisma } from "@/lib/db";
import { resolveCampaignOwner } from "@/lib/campaign-pages/store";
import { campaignShortUrl } from "@/lib/campaign-pages/tracking";

export const dynamic = "force-dynamic";

/**
 * QR code for one of the owner's pages (id = page id) or one of its links (?link={placement id}).
 * Owner only; ?download=1 saves it as a file.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const missing = () => new NextResponse("Not found", { status: 404 });
  const session = await getAccountSession().catch(() => null);
  if (!session) return missing();
  const owner = await resolveCampaignOwner({ userId: session.id, audience: accountAudience(session) === "business" ? "business" : "creator" });
  if (!owner) return missing();
  const page = await prisma.campaignPage.findUnique({ where: { id }, select: { ownerKey: true, code: true } });
  if (!page || page.ownerKey !== owner.key) return missing();
  const linkId = request.nextUrl.searchParams.get("link");
  let placementCode: string | null = null;
  if (linkId) {
    const placement = await prisma.campaignPagePlacement.findUnique({ where: { id: linkId }, select: { pageId: true, code: true } });
    if (!placement || placement.pageId !== id) return missing();
    placementCode = placement.code;
  }
  const svg = await buildBrandedQrSvg({ target: campaignShortUrl(page.code, placementCode), size: 512, withLogo: true, margin: 1 });
  const headers: Record<string, string> = { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "private, no-store" };
  if (request.nextUrl.searchParams.get("download")) headers["Content-Disposition"] = `attachment; filename="${page.code}${placementCode ? `-${placementCode}` : ""}-qr.svg"`;
  return new NextResponse(svg, { headers });
}
