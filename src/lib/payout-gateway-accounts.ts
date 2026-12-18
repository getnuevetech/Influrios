/**
 * Influencer accounts on payment gateways. One row per gateway; nothing on the influencer or payout
 * profile names a gateway. The country's gateway decides which account a payout uses.
 */
import { prisma } from "@/lib/db";
import { isConnectedAccountCollectionProvider } from "@/lib/provider-collection";

export type GatewayAccountRow = {
  gateway: string;
  externalAccountId: string;
  status: string;
  /** The saved bank account the gateway pays. Loaded rows always carry it; "" means none yet. */
  beneficiaryId?: string;
};

export const GATEWAY_ACCOUNT_SELECT = { gateway: true, externalAccountId: true, status: true, beneficiaryId: true } as const;

export const GATEWAY_ACCOUNT_STATUSES = ["UNVERIFIED", "PENDING", "VERIFIED", "RESTRICTED"] as const;
export type GatewayAccountStatus = (typeof GATEWAY_ACCOUNT_STATUSES)[number];

const STRIPE_ACCOUNT = /^acct_[A-Za-z0-9]+$/;

export function normalizeGateway(code: string | null | undefined) {
  return (code ?? "").trim().toLowerCase();
}

/** Gateways whose payouts go to an influencer account opened on that gateway. */
export function gatewayNeedsInfluencerAccount(code: string | null | undefined) {
  const gateway = normalizeGateway(code);
  return gateway === "stripe" || gateway === "kora" || isConnectedAccountCollectionProvider(gateway);
}

/** A usable account reference for that gateway's format. */
export function validGatewayAccountId(gateway: string | null | undefined, accountId: string | null | undefined) {
  const id = (accountId ?? "").trim();
  if (!id) return "";
  if (normalizeGateway(gateway) === "stripe") return STRIPE_ACCOUNT.test(id) ? id : "";
  return id;
}

export function gatewayAccount(
  rows: readonly GatewayAccountRow[] | null | undefined,
  gateway: string | null | undefined,
): GatewayAccountRow | null {
  const code = normalizeGateway(gateway);
  if (!code) return null;
  const row = (rows ?? []).find((item) => normalizeGateway(item.gateway) === code);
  if (!row || !validGatewayAccountId(code, row.externalAccountId)) return null;
  return row;
}

/** The influencer's account id on that gateway, or "" when none is linked. */
export function gatewayAccountId(rows: readonly GatewayAccountRow[] | null | undefined, gateway: string | null | undefined) {
  return gatewayAccount(rows, gateway)?.externalAccountId.trim() ?? "";
}

/** True when the influencer has any usable gateway account. */
export function hasAnyGatewayAccount(rows: readonly GatewayAccountRow[] | null | undefined) {
  return (rows ?? []).some((row) => Boolean(gatewayAccount([row], row.gateway)));
}

/**
 * The gateway account is ready to receive payouts. Stripe must report it verified. Other gateways
 * accept an account once it has left UNVERIFIED (onboarding submitted).
 */
export function gatewayAccountReady(rows: readonly GatewayAccountRow[] | null | undefined, gateway: string | null | undefined) {
  const row = gatewayAccount(rows, gateway);
  if (!row) return false;
  if (normalizeGateway(gateway) === "stripe") return row.status === "VERIFIED";
  // Other gateways pay a bank account saved with them; an account without one cannot be paid yet.
  if (row.beneficiaryId !== undefined && !row.beneficiaryId) return false;
  return row.status !== "UNVERIFIED" && row.status !== "RESTRICTED";
}

/** Payout-ready on any gateway the influencer has an account on. */
export function anyGatewayAccountReady(rows: readonly GatewayAccountRow[] | null | undefined) {
  return (rows ?? []).some((row) => gatewayAccountReady([row], row.gateway));
}

export async function loadGatewayAccounts(creatorId: string): Promise<GatewayAccountRow[]> {
  return prisma.payoutGatewayAccount.findMany({ where: { creatorId }, select: GATEWAY_ACCOUNT_SELECT });
}

/** Link (or relink) the influencer's account on a gateway. Status starts UNVERIFIED for a new id. */
export async function saveGatewayAccount(input: {
  creatorId: string;
  gateway: string;
  externalAccountId: string;
  accountType?: string;
}) {
  const gateway = normalizeGateway(input.gateway);
  const externalAccountId = validGatewayAccountId(gateway, input.externalAccountId);
  if (!gateway || !externalAccountId) throw new Error("That gateway account id is not valid. Nothing was saved.");
  const existing = await prisma.payoutGatewayAccount.findUnique({
    where: { creatorId_gateway: { creatorId: input.creatorId, gateway } },
  });
  const changed = existing ? existing.externalAccountId !== externalAccountId : true;
  return prisma.payoutGatewayAccount.upsert({
    where: { creatorId_gateway: { creatorId: input.creatorId, gateway } },
    create: { creatorId: input.creatorId, gateway, externalAccountId, accountType: input.accountType ?? "connected" },
    update: {
      externalAccountId,
      ...(input.accountType ? { accountType: input.accountType } : {}),
      ...(changed ? { status: "UNVERIFIED", verifiedAt: null } : {}),
    },
  });
}

/** Store the status the gateway reported. Returns false when no account is linked. */
export async function setGatewayAccountStatus(input: { creatorId: string; gateway: string; status: GatewayAccountStatus }) {
  const gateway = normalizeGateway(input.gateway);
  const result = await prisma.payoutGatewayAccount.updateMany({
    where: { creatorId: input.creatorId, gateway },
    data: { status: input.status, ...(input.status === "VERIFIED" ? { verifiedAt: new Date() } : {}) },
  });
  return result.count > 0;
}
