import { NextRequest, NextResponse } from "next/server";
import { buildBrandedQrSvg } from "@/lib/branded-qr";
import { cardLinkFor, publicCardState } from "@/lib/marketing/store";

export const dynamic = "force-dynamic";

/** QR image for a live temporary Card. It encodes the Card's short link (https://inflr.me/{name}). */
export async function GET(request: NextRequest) {
  const name = (request.nextUrl.searchParams.get("name") ?? "").trim().toLowerCase();
  const state = await publicCardState(name).catch(() => ({ state: "missing" as const }));
  if (state.state !== "live") return new NextResponse("Not found", { status: 404 });
  const sizeRaw = Number(request.nextUrl.searchParams.get("size") || 512);
  const size = Number.isFinite(sizeRaw) ? Math.min(1024, Math.max(64, Math.round(sizeRaw))) : 512;
  const svg = await buildBrandedQrSvg({ target: await cardLinkFor(state.card.name), size, withLogo: size >= 120, margin: 1 });
  return new NextResponse(svg, {
    headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=60" },
  });
}
