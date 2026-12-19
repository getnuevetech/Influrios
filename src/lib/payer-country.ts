import { prisma } from "@/lib/db";
import { buyerTaxCountry } from "@/lib/tax-settings";

/**
 * The country whose gateway takes a payment is the PAYER's country (person's rule, 19 Dec 2026): an
 * influencer's profile country, else a business's company country or verified country. The same country sets
 * the price and tax (Pricing table), so price and gateway never disagree. Empty when the payer has none.
 */
export async function userPayerCountry(userId: string | null | undefined): Promise<string> {
  return buyerTaxCountry(userId).catch(() => "");
}

/** A business workspace pays from its owner's company country. */
export async function workspacePayerCountry(workspaceId: string | null | undefined): Promise<string> {
  const id = (workspaceId ?? "").trim();
  if (!id) return "";
  const workspace = await prisma.businessWorkspace.findUnique({ where: { id }, select: { ownerUserId: true } }).catch(() => null);
  return userPayerCountry(workspace?.ownerUserId);
}

/** Email of a business workspace's owner, for a hosted checkout that needs one. */
export async function workspacePayerEmail(workspaceId: string | null | undefined): Promise<string> {
  const id = (workspaceId ?? "").trim();
  if (!id) return "";
  const workspace = await prisma.businessWorkspace
    .findUnique({ where: { id }, select: { owner: { select: { email: true } } } })
    .catch(() => null);
  return workspace?.owner?.email ?? "";
}
