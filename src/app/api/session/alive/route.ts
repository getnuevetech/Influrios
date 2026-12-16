import { NextResponse } from "next/server";
import { getAccountSession } from "@/lib/accounts";
import { getAdminSession } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/**
 * Is this browser's session still live? Open pages ask every few seconds while one device at a time is on
 * (src/lib/session-policy.ts), so a sign-in on another device signs this one out without a reload.
 * Answers only yes (200) or no (401); it says nothing about the account.
 */
export async function GET(request: Request) {
  const kind = new URL(request.url).searchParams.get("kind");
  const live =
    kind === "admin"
      ? Boolean(await getAdminSession().catch(() => null))
      : Boolean(await getAccountSession().catch(() => null));
  return NextResponse.json({ live }, { status: live ? 200 : 401, headers: { "Cache-Control": "no-store" } });
}
