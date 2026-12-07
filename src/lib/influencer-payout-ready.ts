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

export async function influencerPayoutReady(creatorSlug: string): Promise<{ ready: boolean; name: string }> {
  const creator = await prisma.creator.findUnique({
    where: { slug: creatorSlug },
    select: { displayName: true, payoutGatewayAccounts: { select: GATEWAY_ACCOUNT_SELECT } },
  });
  return { ready: payoutAccountsReady(creator?.payoutGatewayAccounts), name: creator?.displayName || "The influencer" };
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
