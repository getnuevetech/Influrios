/**
 * Find and tidy test and sample data left on a live site (Admin review X2).
 * Nothing here deletes money records: listings are closed, accounts suspended, sample short links
 * suspended, and sample managed-matching opt-ins removed. Test agreements are only listed, with a
 * link to the deal page where an admin voids them through the normal flow.
 */
import { prisma } from "@/lib/db";

/** Words that mark a record as a test (whole words, any case). */
const TEST_WORDS = /\b(test|testing|tests|e2e|claude|sample|demo|coverage|ips\d+)\b/i;

/** Short links minted for the retired sample profiles. */
export const SAMPLE_SHORT_SLUGS = ["daniel", "jordan", "sofia", "marcus", "priya"];

export function looksLikeTestData(...texts: (string | null | undefined)[]): boolean {
  return texts.some((text) => Boolean(text && TEST_WORDS.test(text)));
}

export type CleanupItem = { id: string; label: string; detail: string };
export type CleanupCandidates = {
  listings: CleanupItem[];
  accounts: CleanupItem[];
  shortLinks: CleanupItem[];
  optIns: CleanupItem[];
  deals: CleanupItem[];
};

export async function findCleanupCandidates(): Promise<CleanupCandidates> {
  const [listings, users, links, optIns, creators, deals] = await Promise.all([
    prisma.marketplaceBusinessRequest.findMany({
      where: { status: "published" },
      select: { id: true, brand: true, summary: true, category: true },
    }),
    prisma.user.findMany({
      where: { role: { in: ["CREATOR", "BUSINESS", "AGENCY"] }, suspendedAt: null },
      select: { id: true, name: true, email: true, creator: { select: { displayName: true } }, business: { select: { name: true } } },
    }),
    prisma.shortLink.findMany({
      where: { status: "active", creatorId: null },
      select: { id: true, slug: true, destination: true },
    }),
    prisma.creatorManagedOptIn.findMany({ select: { creatorSlug: true } }),
    prisma.creator.findMany({ select: { slug: true } }),
    prisma.contractDocument.findMany({
      where: { status: { notIn: ["voided"] } },
      select: { id: true, title: true, status: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  ]);
  const realSlugs = new Set(creators.map((row) => row.slug));
  return {
    listings: listings
      .filter((row) => looksLikeTestData(row.brand, row.summary))
      .map((row) => ({ id: row.id, label: row.brand, detail: row.summary.slice(0, 120) })),
    accounts: users
      .filter((row) => looksLikeTestData(row.creator?.displayName, row.business?.name, row.name))
      .map((row) => ({
        id: row.id,
        label: row.creator?.displayName || row.business?.name || row.name || "Unnamed account",
        detail: "Suspend: the account can no longer sign in and drops out of public pages.",
      })),
    shortLinks: links
      .filter((row) => SAMPLE_SHORT_SLUGS.includes(row.slug) || /^\/c\/[\w-]+$/.test(row.destination) && !realSlugs.has(row.destination.slice(3)))
      .map((row) => ({ id: row.id, label: `inflr.me/${row.slug}`, detail: `Points at ${row.destination}, which is not a live profile.` })),
    optIns: optIns
      .filter((row) => !realSlugs.has(row.creatorSlug))
      .map((row) => ({ id: row.creatorSlug, label: row.creatorSlug, detail: "Sample profile opted in to managed matching." })),
    deals: deals
      .filter((row) => looksLikeTestData(row.title))
      .map((row) => ({ id: row.id, label: row.title, detail: row.status })),
  };
}

export type CleanupSelection = { listings: string[]; accounts: string[]; shortLinks: string[]; optIns: string[] };

/** Apply only to items that are still candidates, so a stale form can't touch anything else. */
export async function applyCleanup(selection: CleanupSelection, actor: string) {
  const current = await findCleanupCandidates();
  const pick = (chosen: string[], items: CleanupItem[]) => {
    const allowed = new Set(items.map((item) => item.id));
    return chosen.filter((id) => allowed.has(id));
  };
  const listings = pick(selection.listings, current.listings);
  const accounts = pick(selection.accounts, current.accounts);
  const shortLinks = pick(selection.shortLinks, current.shortLinks);
  const optIns = pick(selection.optIns, current.optIns);
  if (listings.length) {
    await prisma.marketplaceBusinessRequest.updateMany({ where: { id: { in: listings } }, data: { status: "closed" } });
  }
  if (accounts.length) {
    await prisma.user.updateMany({ where: { id: { in: accounts }, suspendedAt: null }, data: { suspendedAt: new Date() } });
  }
  if (shortLinks.length) {
    await prisma.shortLink.updateMany({ where: { id: { in: shortLinks } }, data: { status: "suspended" } });
  }
  if (optIns.length) {
    await prisma.creatorManagedOptIn.deleteMany({ where: { creatorSlug: { in: optIns } } });
  }
  const result = { listings: listings.length, accounts: accounts.length, shortLinks: shortLinks.length, optIns: optIns.length };
  await prisma.auditLog
    .create({
      data: {
        actor,
        action: "cleanup.test_data",
        objectType: "TestDataCleanup",
        objectId: new Date().toISOString(),
        after: { ...result, ids: { listings, accounts, shortLinks, optIns } },
      },
    })
    .catch(() => undefined);
  return result;
}
