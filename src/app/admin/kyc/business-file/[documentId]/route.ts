import { NextResponse } from "next/server";
import { getAdminSession, hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { readKycFile } from "@/lib/kyc-document";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ documentId: string }> };

/** A brand's business verification document, for KYC reviewers only. Each view is logged. */
export async function GET(_request: Request, { params }: Params) {
  const session = await getAdminSession();
  if (!session) return new NextResponse("Admin sign-in required.", { status: 401 });
  if (!hasPermission(session, "kyc.documents")) return new NextResponse("Opening KYC documents needs the “Open KYC documents” permission.", { status: 403 });
  const { documentId } = await params;
  const document = await prisma.businessVerificationDocument.findUnique({ where: { id: documentId } });
  if (!document) return new NextResponse("Not found", { status: 404 });
  if (document.purgedAt) return new NextResponse("This document was replaced or deleted.", { status: 410 });
  try {
    const file = await readKycFile(document.storagePath);
    await prisma.auditLog
      .create({ data: { actor: session.email, action: "business_verification.document_viewed", objectType: "BusinessVerificationDocument", objectId: document.id, after: { verificationId: document.verificationId, kind: document.kind } } })
      .catch(() => undefined);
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
