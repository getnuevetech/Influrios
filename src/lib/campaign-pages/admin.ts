import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { cleanContent } from "@/lib/campaign-pages/content";
import { effectiveStatus } from "@/lib/campaign-pages/dates";

export const ADMIN_FILTERS = ["review", "live", "all", "taken_down"] as const;
export type AdminFilter = (typeof ADMIN_FILTERS)[number];

export function adminFilter(value: unknown): AdminFilter {
  return (ADMIN_FILTERS as readonly string[]).includes(String(value)) ? (value as AdminFilter) : "review";
}

/** Pages for admins: the review queue first (oldest waiting first), or every page with search. */
export async function listAdminCampaignPages(input: { filter: AdminFilter; q?: string; now?: Date }) {
  const now = input.now ?? new Date();
  const where: Prisma.CampaignPageWhereInput = {};
  const q = (input.q ?? "").trim().slice(0, 80);
  if (q) where.OR = [{ code: { contains: q.toLowerCase() } }, { title: { contains: q, mode: "insensitive" } }];
  if (input.filter === "review") where.reviews = { some: { outcome: { in: ["pending", "manual"] } } };
  if (input.filter === "live") where.status = { in: ["scheduled", "live"] };
  if (input.filter === "taken_down") where.takenDownAt = { not: null };
  const pages = await prisma.campaignPage.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      reviews: { where: { outcome: { in: ["pending", "manual"] } }, orderBy: { createdAt: "asc" }, take: 1 },
      workspace: { select: { name: true } },
      creatorUser: { select: { email: true, creator: { select: { displayName: true } } } },
    },
  });
  const rows = await Promise.all(
    pages.map(async (page) => {
      const review = page.reviews[0] ?? null;
      const revision = review?.revisionId ? await prisma.campaignPageRevision.findUnique({ where: { id: review.revisionId } }) : null;
      const content = cleanContent(revision?.content ?? page.draft);
      return {
        id: page.id,
        code: page.code,
        name: content.name || page.title || page.code,
        owner: page.workspace?.name ? `${page.workspace.name} (business)` : `${page.creatorUser?.creator?.displayName || page.creatorUser?.email || "Influencer"} (influencer)`,
        status: effectiveStatus(page, now),
        takenDown: Boolean(page.takenDownAt),
        review: review
          ? {
              id: review.id,
              mode: review.mode,
              outcome: review.outcome,
              dueAt: review.dueAt,
              late: Boolean(review.dueAt && review.dueAt < now),
              isChange: page.status !== "in_review",
              findings: readFindings(review.findings),
            }
          : null,
        content,
        assetId: revision?.assetId ?? content.assetId,
        startsAt: page.startsAt,
        endsAt: page.endsAt,
        timeZone: page.timeZone,
      };
    }),
  );
  if (input.filter === "review") rows.sort((a, b) => (a.review?.dueAt?.getTime() ?? 0) - (b.review?.dueAt?.getTime() ?? 0));
  return rows;
}

/** An image an admin may look at while reviewing. */
export async function adminAsset(assetId: string) {
  return prisma.campaignPageAsset.findUnique({ where: { id: assetId } });
}

export type ReviewFindings = {
  moderation: string;
  link: string;
  ai: string;
  suggested: string;
  reasons: string[];
  /** Why a check gave no answer, so the admin can fix it in Admin > AI. */
  problems: string[];
};

/** Review findings as short lines for the admin list. */
export function readFindings(value: unknown): ReviewFindings | null {
  if (!value || typeof value !== "object") return null;
  const f = value as {
    moderation?: { status?: string; categories?: string[] };
    link?: { status?: string; message?: string };
    ai?: { verdict?: string; reasons?: string[]; categories?: string[]; by?: string } | null;
    suggested?: string;
    reasons?: string[];
    problems?: string[];
  };
  const moderation =
    f.moderation?.status === "flagged"
      ? `Flagged: ${(f.moderation.categories ?? []).join(", ") || "harmful content"}`
      : f.moderation?.status === "clear"
        ? "Clear"
        : "Not checked";
  const link = f.link?.status === "ok" ? "Works" : f.link?.message || "Not checked";
  const ai = f.ai
    ? `${f.ai.verdict ?? "?"}${f.ai.by ? ` (${f.ai.by} AI)` : ""}${f.ai.categories?.length ? ` · ${f.ai.categories.join(", ")}` : ""}`
    : "No answer";
  return {
    moderation,
    link,
    ai,
    suggested: f.suggested ?? "",
    reasons: Array.isArray(f.reasons) ? f.reasons.map(String) : [],
    problems: Array.isArray(f.problems) ? f.problems.map(String) : [],
  };
}
