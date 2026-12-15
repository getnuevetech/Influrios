import { NextResponse } from "next/server";

import { getAccountSession } from "@/lib/accounts";
import { accountAudience } from "@/lib/account-audience";
import { assetProgress } from "@/lib/campaign-pages/media";
import { resolveCampaignOwner } from "@/lib/campaign-pages/store";

export const dynamic = "force-dynamic";

/** Progress of an AI image the editor is waiting for: pending, ready or failed. Owner only. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const notFound = () => NextResponse.json({ status: "missing" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const account = await getAccountSession().catch(() => null);
  if (!account) return notFound();
  const owner = await resolveCampaignOwner({ userId: account.id, audience: accountAudience(account) }).catch(() => null);
  if (!owner) return notFound();
  const { id } = await params;
  const progress = await assetProgress(owner.key, id).catch(() => null);
  if (!progress) return notFound();
  return NextResponse.json(progress, { headers: { "Cache-Control": "no-store" } });
}
