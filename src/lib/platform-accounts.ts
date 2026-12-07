/**
 * Influrios-owned accounts on each gateway, by role. The Influrios payment structure is the same on every
 * gateway: Collection takes subscriptions, Holding takes contract money, Tax takes every tax amount, and
 * Operations takes earned fees. A gateway only carries the structure out.
 */
import { prisma } from "@/lib/db";

export const PLATFORM_ROLES = ["COLLECTION", "HOLDING", "TAX", "OPERATIONS"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_ROLE_LABELS: Record<PlatformRole, string> = {
  COLLECTION: "Collection",
  HOLDING: "Holding",
  TAX: "Tax",
  OPERATIONS: "Operations",
};

export function asPlatformRole(value: string | null | undefined): PlatformRole | null {
  const role = (value ?? "").trim().toUpperCase();
  return (PLATFORM_ROLES as readonly string[]).includes(role) ? (role as PlatformRole) : null;
}

const STRIPE_ACCOUNT = /^acct_[A-Za-z0-9]+$/;

/** A usable account reference for that gateway, or "". */
export function validPlatformAccountId(gateway: string, accountId: string | null | undefined) {
  const id = (accountId ?? "").trim();
  if (!id) return "";
  if (gateway.trim().toLowerCase() === "stripe") return STRIPE_ACCOUNT.test(id) ? id : "";
  return /^[A-Za-z0-9_\-]{3,120}$/.test(id) ? id : "";
}

let testAccounts: Record<string, string> | null = null;

/** Tests only: answer lookups from this map ("stripe:TAX" → id) instead of the shared database. */
export function setPlatformAccountsForTests(accounts: Record<string, string> | null) {
  testAccounts = accounts;
}

/** The account id for a role on a gateway, or "" when none is saved. */
export async function platformAccountId(gateway: string, role: PlatformRole) {
  const code = gateway.trim().toLowerCase();
  if (testAccounts) return validPlatformAccountId(code, testAccounts[`${code}:${role}`]);
  const row = await prisma.platformGatewayAccount
    .findUnique({ where: { gateway_role: { gateway: code, role } }, select: { externalAccountId: true } })
    .catch(() => null);
  return validPlatformAccountId(code, row?.externalAccountId);
}

export async function listPlatformAccounts(gateway?: string) {
  return prisma.platformGatewayAccount.findMany({
    where: gateway ? { gateway: gateway.trim().toLowerCase() } : undefined,
    orderBy: [{ gateway: "asc" }, { role: "asc" }],
  });
}

/** Save (or clear, with a blank id) the account for a role on a gateway. Returns the previous id. */
export async function savePlatformAccount(input: { gateway: string; role: PlatformRole; accountId: string }) {
  const gateway = input.gateway.trim().toLowerCase();
  const accountId = input.accountId.trim();
  if (!gateway) throw new Error("Choose a gateway. Nothing was saved.");
  const before = await prisma.platformGatewayAccount.findUnique({ where: { gateway_role: { gateway, role: input.role } } });
  if (!accountId) {
    if (before) await prisma.platformGatewayAccount.delete({ where: { id: before.id } });
    return { before: before?.externalAccountId ?? "", after: "" };
  }
  if (!validPlatformAccountId(gateway, accountId)) {
    throw new Error(
      gateway === "stripe" ? "Enter a Stripe account id that starts with acct_. Nothing was saved." : "That account id is not valid. Nothing was saved.",
    );
  }
  await prisma.platformGatewayAccount.upsert({
    where: { gateway_role: { gateway, role: input.role } },
    create: { gateway, role: input.role, externalAccountId: accountId },
    update: { externalAccountId: accountId },
  });
  return { before: before?.externalAccountId ?? "", after: accountId };
}
