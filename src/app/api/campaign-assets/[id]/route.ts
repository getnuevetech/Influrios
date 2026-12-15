import { NextResponse } from "next/server";

import { getAccountSession } from "@/lib/accounts";
import { accountAudience } from "@/lib/account-audience";
import { readCampaignAsset } from "@/lib/campaign-pages/media";
import { resolveCampaignOwner } from "@/lib/campaign-pages/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** A draft or AI image, for its owner only. Everyone else, signed in or not, gets 404. */
export async function GET(_request: Request, { params }: Params) {
  const notFound = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const account = await getAccountSession().catch(() => null);
  if (!account) return notFound();
  const owner = await resolveCampaignOwner({ userId: account.id, audience: accountAudience(account) }).catch(() => null);
  if (!owner) return notFound();
  const { id } = await params;
  const stored = await readCampaignAsset(owner.key, id).catch(() => null);
  if (!stored) return notFound();
  if ("redirect" in stored && stored.redirect) return new NextResponse(null, { status: 302, headers: { Location: stored.redirect, "Cache-Control": "no-store" } });
  if (!("bytes" in stored) || !stored.bytes) return notFound();
  return new NextResponse(new Uint8Array(stored.bytes), {
    headers: {
      "Content-Type": stored.mime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    },
  });
}
