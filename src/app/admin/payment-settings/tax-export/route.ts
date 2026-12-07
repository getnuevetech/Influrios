import { NextResponse } from "next/server";
import { canAccessModule, getAdminSession } from "@/lib/admin-auth";
import { loadTaxCollected, taxCollectedCsv } from "@/lib/tax-collected";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Every tax transfer for a month (YYYY-MM), for filing. */
export async function GET(request: Request) {
  const session = await getAdminSession();
  if (!session || !canAccessModule(session, "marketplace")) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }
  const month = new URL(request.url).searchParams.get("month") ?? "";
  if (!/^\d{4}-\d{2}$/.test(month)) return NextResponse.json({ error: "Choose a month (YYYY-MM)." }, { status: 400 });
  const from = new Date(`${month}-01T00:00:00Z`);
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const { transfers } = await loadTaxCollected({ from, to });
  return new NextResponse(taxCollectedCsv(transfers), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="influrios-tax-${month}.csv"`,
      "cache-control": "no-store",
    },
  });
}
