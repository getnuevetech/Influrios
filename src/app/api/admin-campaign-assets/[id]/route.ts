import { promises as fs } from "fs";
import { NextResponse } from "next/server";

import { canAccessModule, getAdminSession } from "@/lib/admin-auth";
import { adminAsset } from "@/lib/campaign-pages/admin";
import { campaignMediaPath } from "@/lib/campaign-pages/media";

export const dynamic = "force-dynamic";

/** A campaign image for admins reviewing pages (Campaign pages module only). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const notFound = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const admin = await getAdminSession().catch(() => null);
  if (!admin || !canAccessModule(admin, "campaign_pages")) return notFound();
  const { id } = await params;
  const asset = await adminAsset(id).catch(() => null);
  if (!asset) return notFound();
  // A deleted image is shown from its compressed audit copy.
  const full = campaignMediaPath(asset.deletedAt ? asset.auditPath : asset.privatePath);
  const bytes = full ? await fs.readFile(full).catch(() => null) : null;
  if (!bytes) return notFound();
  return new NextResponse(new Uint8Array(bytes), {
    headers: { "Content-Type": asset.deletedAt ? (asset.auditPath.endsWith(".webp") ? "image/webp" : asset.mime || "application/octet-stream") : asset.mime || "application/octet-stream", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
