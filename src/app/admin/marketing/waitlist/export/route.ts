import { NextResponse } from "next/server";
import { getAdminSession, hasPermission } from "@/lib/admin-auth";
import { waitlistCsv } from "@/lib/country-waitlist";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The country waitlist as CSV, optionally for one country and one type. */
export async function GET(request: Request) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "marketing.view")) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const country = (params.get("country") ?? "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const csv = await waitlistCsv({ country, audience: params.get("type") });
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="influrios-waitlist${country ? `-${country}` : ""}.csv"`,
      "cache-control": "no-store",
    },
  });
}
