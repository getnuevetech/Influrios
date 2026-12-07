import { prisma } from "@/lib/db";
import { anyGatewayAccountReady, GATEWAY_ACCOUNT_SELECT, type GatewayAccountRow } from "@/lib/payout-gateway-accounts";

/**
 * An influencer can be paid when a gateway payout account is linked and the gateway accepted it.
 * A Stripe account counts only once Stripe reports it verified (payouts enabled, nothing outstanding).
 * Funding and milestone approval both use this, so a deal is never funded for someone who cannot be paid.
 */
export function payoutAccountsReady(accounts: readonly GatewayAccountRow[] | null | undefined): boolean {
  return anyGatewayAccountReady(accounts);
}

export async function influencerPayoutReady(
  creatorSlug: string,
): Promise<{ ready: boolean; name: string; blockedBy?: string }> {
  const creator = await prisma.creator.findUnique({
    where: { slug: creatorSlug },
    select: { id: true, displayName: true, payoutGatewayAccounts: { select: GATEWAY_ACCOUNT_SELECT } },
  });
  const name = creator?.displayName || "The influencer";
  if (!payoutAccountsReady(creator?.payoutGatewayAccounts)) return { ready: false, name };
  // Sanctions, document expiry and bank name checks stop payouts until they pass or admin overrides them.
  const { kycPayoutBlock } = await import("@/lib/kyc-compliance");
  const block = await kycPayoutBlock({ creatorSlug, creatorId: creator?.id }).catch(() => null);
  if (block?.blocked) return { ready: false, name, blockedBy: block.reasons.map((row) => row.message).join(" ") };
  return { ready: true, name };
}

/** Tell the influencer a business is waiting on their payout setup (in-app notice; repeats re-surface it). */
export async function notifyPayoutSetupNeeded(input: { creatorSlug: string; businessName: string; title: string; documentId: string }) {
  const creator = await prisma.creator.findUnique({ where: { slug: input.creatorSlug }, select: { userId: true } });
  if (!creator?.userId) return;
  const kind = "payout_setup_needed";
  const sourceId = `${kind}:${input.documentId}`;
  const title = `${input.businessName} is ready to fund your collaboration`;
  const detail = `${input.title} · Finish payout setup so they can fund it. Nothing is charged until you do`;
  await prisma.accountNotice
    .upsert({
      where: { userId_kind_sourceId: { userId: creator.userId, kind, sourceId } },
      create: { userId: creator.userId, kind, sourceId, title, detail, href: "/creator/earnings#payouts" },
      update: { title, detail, readAt: null, createdAt: new Date() },
    })
    .catch((error) => console.error("payout setup notice", error));
}
