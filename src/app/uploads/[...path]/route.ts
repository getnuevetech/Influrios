import { NextResponse } from "next/server";

import { readPublicUpload } from "@/lib/public-uploads";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ path: string[] }> };

/**
 * Only reached when Next.js's own public-file handler didn't know the file, i.e. it was written after the
 * server started (an approved campaign image, a new avatar or banner). Serves it from public/uploads.
 */
export async function GET(_request: Request, { params }: Params) {
  const { path: segments } = await params;
  const file = await readPublicUpload(segments ?? []).catch(() => null);
  if (!file) return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const headers: Record<string, string> = {
    "Content-Type": file.mime,
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  };
  if (file.mime === "image/svg+xml") headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  return new NextResponse(new Uint8Array(file.bytes), { headers });
}
