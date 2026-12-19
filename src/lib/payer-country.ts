import { prisma } from "@/lib/db";
import { countryFromLocationString } from "@/lib/countries";
import { memberBillingCountry } from "@/lib/tax-settings";

/**
 * The country whose gateway takes a payment is the PAYER's country (person's rule, 19 Dec 2026):
 * an influencer's profile location, else their verified country; a business's company geography, else its
 * verified country. Empty when the payer has no country yet.
 */
export async function userPayerCountry(userId: string | null | undefined): Promise<string> {
  const id = (userId ?? "").trim();
  if (!id) return "";
  const user = await prisma.user
    .findUnique({
      where: { id },
      select: {
        business: { select: { geography: true, verifiedCountryCode: true } },
        creator: { select: { locationCountry: true } },
      },
    })
    .catch(() => null);
  if (!user) return "";
  const business = user.business;
  if (business) {
    const code = memberBillingCountry({ location: business.geography, verifiedCountryCode: business.verifiedCountryCode });
    if (code) return code;
  }
  const creator = user.creator;
  if (creator) {
    // locationCountry holds a code or a country name ("Nigeria"); both resolve to the code.
    return countryFromLocationString(creator.locationCountry)?.code ?? "";
  }
  return "";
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
