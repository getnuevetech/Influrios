import { NextRequest, NextResponse } from "next/server";
import { buildBrandedQrSvg } from "@/lib/branded-qr";
import { guestKeyHash } from "@/lib/marketing/request";
import { allocateCardName, cardLinkFor, getGuestDraft, publicCardState } from "@/lib/marketing/store";

export const dynamic = "force-dynamic";

function sizeOf(request: NextRequest) {
  const sizeRaw = Number(request.nextUrl.searchParams.get("size") || 512);
  return Number.isFinite(sizeRaw) ? Math.min(1024, Math.max(64, Math.round(sizeRaw))) : 512;
}

function svgResponse(svg: string, cache: string) {
  return new NextResponse(svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": cache } });
}

/**
 * QR image for a temporary Card. It encodes the Card's short link (https://inflr.me/{name}).
 *   ?name={name}  a live temporary Card;
 *   ?d={draftId}  the preview of the visitor's own unsaved Card (same browser only): the link it will get
 *                 when saved, so the preview shows the same QR the saved Card has.
 */
export async function GET(request: NextRequest) {
  const size = sizeOf(request);
  const draftId = (request.nextUrl.searchParams.get("d") ?? "").trim().slice(0, 40);
  if (draftId) {
    const draft = await getGuestDraft(draftId, await guestKeyHash()).catch(() => null);
    if (!draft) return new NextResponse("Not found", { status: 404 });
    const name = await allocateCardName(draft.handle);
    const svg = await buildBrandedQrSvg({ target: await cardLinkFor(name), size, withLogo: size >= 120, margin: 1 });
    return svgResponse(svg, "private, no-store");
  }
  const name = (request.nextUrl.searchParams.get("name") ?? "").trim().toLowerCase();
  const state = await publicCardState(name).catch(() => ({ state: "missing" as const }));
  if (state.state !== "live") return new NextResponse("Not found", { status: 404 });
  const svg = await buildBrandedQrSvg({ target: await cardLinkFor(state.card.name), size, withLogo: size >= 120, margin: 1 });
  return svgResponse(svg, "public, max-age=60");
}
