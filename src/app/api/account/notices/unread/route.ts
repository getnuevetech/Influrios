import { NextResponse } from "next/server";
import { unreadNoticeCount } from "@/lib/account-notices";
import { getAccountSession } from "@/lib/accounts";

export const dynamic = "force-dynamic";

/** The signed-in member's unread notice count, read by the header bell after each navigation. */
export async function GET() {
  const account = await getAccountSession().catch(() => null);
  if (!account) return NextResponse.json({ count: 0 }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const count = await unreadNoticeCount(account.id);
  return NextResponse.json({ count }, { headers: { "Cache-Control": "private, no-store" } });
}
