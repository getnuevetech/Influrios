import { NextRequest, NextResponse } from "next/server";
import { completeVendorKyc } from "@/lib/kyc-document";
import { kycVendorAdapter } from "@/lib/kyc-vendors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY = 512 * 1024;

/**
 * Smile ID posts each job result here. The post must carry Smile ID's signature, and even then the
 * result applied is the one Smile ID returns when asked for the job status directly.
 */
export async function POST(req: NextRequest) {
  const adapter = await kycVendorAdapter("smile_id").catch(() => null);
  if (!adapter) return NextResponse.json({ error: "Smile ID is not set up." }, { status: 503 });
  const body = await req.text();
  if (body.length > MAX_BODY) return NextResponse.json({ error: "Too large." }, { status: 413 });
  const read = adapter.readCallback(body, req.headers);
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: 401 });
  try {
    const result = await adapter.fetchResult({ userId: read.userId, jobId: read.jobId });
    const applied = await completeVendorKyc({ vendor: adapter.code, result });
    return NextResponse.json({ ok: true, outcome: applied.outcome });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not apply the result.";
    if (message === "That ID check was not found.") return NextResponse.json({ ok: true, ignored: true });
    console.error("smile id callback", error);
    return NextResponse.json({ error: "Could not apply the result." }, { status: 500 });
  }
}
