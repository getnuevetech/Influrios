import { NextResponse } from "next/server";
import { requireAdminPage } from "@/app/admin/guard";
import { prisma } from "@/lib/db";
import { readKycFile } from "@/lib/kyc-document";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ documentId: string }> };

export async function GET(_request: Request, { params }: Params) {
  // Identity documents are for KYC reviewers only.
  const session = await requireAdminPage("kyc");
  const { documentId } = await params;
  const document = await prisma.creatorKycDocument.findUnique({ where: { id: documentId } });
  if (!document) return new NextResponse("Not found", { status: 404 });
  if (document.purgedAt) return new NextResponse("This document was deleted after the retention period.", { status: 410 });
  try {
    const file = await readKycFile(document.storagePath);
    // A sanctions review needs every document opened by the reviewer; each view is recorded.
    const { recordKycDocumentView } = await import("@/lib/kyc-compliance");
    await recordKycDocumentView(document.id, session.email);
    return new NextResponse(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": file.type,
        "Content-Disposition": `inline; filename="${document.fileName.replace(/"/g, "")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
