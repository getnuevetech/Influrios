import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { cleanPageCode, pageHoldsSlot, type CampaignPageStatus } from "@/lib/campaign-pages/capacity";
import { cleanContent, isTimeZone, type CampaignContent } from "@/lib/campaign-pages/content";
import { ownedAsset } from "@/lib/campaign-pages/media";
import { effectiveStatus } from "@/lib/campaign-pages/dates";
import { campaignAudit, campaignPlanFor, checkCampaignAccess, slotUsage, type CampaignOwner } from "@/lib/campaign-pages/store";

export const LIST_FILTERS = ["all", "draft", "in_review", "scheduled", "live", "ended"] as const;
export type ListFilter = (typeof LIST_FILTERS)[number];

export function listFilter(value: unknown): ListFilter {
  return (LIST_FILTERS as readonly string[]).includes(String(value)) ? (value as ListFilter) : "all";
}

export type CampaignListRow = {
  id: string;
  code: string;
  name: string;
  status: CampaignPageStatus;
  startDate: string;
  endDate: string;
  assetId: string;
  visits: number;
  clicks: number;
  updatedAt: Date;
};

export async function listCampaignPages(owner: CampaignOwner, input: { filter?: ListFilter; q?: string } = {}) {
  const filter = input.filter ?? "all";
  const where: Prisma.CampaignPageWhereInput = { ownerKey: owner.key, status: { not: "archived" } };
  if (filter === "ended") where.status = { in: ["ended", "paused"] };
  else if (filter !== "all") where.status = filter;
  const q = (input.q ?? "").trim().slice(0, 80);
  if (q) where.OR = [{ title: { contains: q, mode: "insensitive" } }, { code: { contains: q.toLowerCase() } }];
  const pages = await prisma.campaignPage.findMany({ where, orderBy: { updatedAt: "desc" }, take: 200 });
  const ids = pages.map((page) => page.id);
  const counts = ids.length
    ? await prisma.campaignPageEvent.groupBy({ by: ["pageId", "kind"], where: { pageId: { in: ids } }, _count: { _all: true } })
    : [];
  const count = (pageId: string, kind: string) => counts.find((row) => row.pageId === pageId && row.kind === kind)?._count._all ?? 0;
  return pages.map((page): CampaignListRow => {
    const content = cleanContent(page.draft);
    return {
      id: page.id,
      code: page.code,
      name: page.title || content.name || page.code,
      status: effectiveStatus(page, new Date()) as CampaignPageStatus,
      startDate: content.startDate,
      endDate: content.endDate,
      assetId: content.assetId,
      visits: count(page.id, "visit"),
      clicks: count(page.id, "cta_click"),
      updatedAt: page.updatedAt,
    };
  });
}

/** "X of Y live or scheduled", the plan behind it and whether a new page could be sent now. */
export async function campaignUsage(owner: CampaignOwner, now = new Date()) {
  const [plan, usage] = await Promise.all([campaignPlanFor(owner), slotUsage(prisma, owner.key, now)]);
  return {
    used: usage.usedPlanSlots,
    max: plan.max,
    extraInUse: usage.usedCreditSlots,
    creditsAvailable: usage.availableCredits,
    plan,
  };
}

export async function getOwnedCampaignPage(owner: CampaignOwner, pageId: string) {
  const page = await prisma.campaignPage.findUnique({ where: { id: pageId } });
  if (!page || page.ownerKey !== owner.key) return null;
  return { ...page, content: cleanContent(page.draft), holdsSlot: pageHoldsSlot(page, new Date()) };
}

export type SaveDraftResult = { ok: true; pageId: string } | { ok: false; error: string; field?: keyof CampaignContent | "code" | "timeZone" };

/**
 * Create or update a draft. Saving never needs a slot, so it works at the limit and after a downgrade.
 * A page in review can't change until the review is done; a live page's edits stay in the draft and go
 * to review when the owner submits them (PR 5).
 */
export async function saveCampaignDraft(input: {
  owner: CampaignOwner;
  actorUserId: string;
  pageId?: string | null;
  code?: string;
  timeZone?: string;
  content: unknown;
}): Promise<SaveDraftResult> {
  const blocked = await checkCampaignAccess(input.owner, "draft");
  if (blocked) return { ok: false, error: blocked.message };
  const content = cleanContent(input.content);
  if (content.assetId && !(await ownedAsset(input.owner.key, content.assetId))) {
    return { ok: false, error: "That image isn't available. Choose another.", field: "assetId" };
  }
  const timeZone = input.timeZone && isTimeZone(input.timeZone) ? input.timeZone : undefined;
  if (input.timeZone && !timeZone) return { ok: false, error: "Choose a time zone from the list.", field: "timeZone" };
  const draft = JSON.parse(JSON.stringify(content)) as Prisma.InputJsonValue;

  if (!input.pageId) {
    const code = cleanPageCode(input.code ?? "");
    if (!code) return { ok: false, error: "Use 3 to 48 lowercase letters, numbers or dashes for the page link.", field: "code" };
    try {
      const page = await prisma.campaignPage.create({
        data: {
          ownerKey: input.owner.key,
          ownerType: input.owner.type,
          creatorUserId: input.owner.creatorUserId,
          workspaceId: input.owner.workspaceId,
          code,
          title: content.name,
          draft,
          timeZone: timeZone ?? "UTC",
          createdByUserId: input.actorUserId,
        },
        select: { id: true },
      });
      if (content.assetId) await attachAsset(content.assetId, page.id);
      await campaignAudit(prisma, { actor: input.actorUserId, action: "create", pageId: page.id, after: { code, owner: input.owner.key } });
      return { ok: true, pageId: page.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return { ok: false, error: "That page link is taken. Choose another.", field: "code" };
      }
      throw error;
    }
  }

  const page = await prisma.campaignPage.findUnique({ where: { id: input.pageId } });
  if (!page || page.ownerKey !== input.owner.key) return { ok: false, error: "That campaign page wasn't found." };
  if (page.status === "in_review") return { ok: false, error: "This page is in review. You can edit it again once the review is done." };
  if (page.status === "ended" || page.status === "archived") return { ok: false, error: "This page has ended and can't be changed." };
  const data: Prisma.CampaignPageUpdateInput = { draft, title: content.name };
  if (timeZone) data.timeZone = timeZone;
  // The link can change only until the page has been sent for review once, so shared links never break.
  if (input.code && input.code !== page.code) {
    if (page.status !== "draft" || page.submittedAt) return { ok: false, error: "The page link can't change after the page was sent for review.", field: "code" };
    const code = cleanPageCode(input.code);
    if (!code) return { ok: false, error: "Use 3 to 48 lowercase letters, numbers or dashes for the page link.", field: "code" };
    data.code = code;
  }
  try {
    await prisma.campaignPage.update({ where: { id: page.id }, data });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: "That page link is taken. Choose another.", field: "code" };
    }
    throw error;
  }
  if (content.assetId) await attachAsset(content.assetId, page.id);
  return { ok: true, pageId: page.id };
}

async function attachAsset(assetId: string, pageId: string) {
  await prisma.campaignPageAsset.updateMany({ where: { id: assetId, pageId: null }, data: { pageId } });
}

/** Archive a draft or an ended page. It disappears from the list; its history stays for audit. */
export async function archiveCampaignPage(owner: CampaignOwner, pageId: string, actorUserId: string) {
  const page = await prisma.campaignPage.findUnique({ where: { id: pageId } });
  if (!page || page.ownerKey !== owner.key) return { ok: false as const, error: "That campaign page wasn't found." };
  if (page.status !== "draft" && page.status !== "ended") return { ok: false as const, error: "End the page before archiving it." };
  await prisma.campaignPage.update({ where: { id: page.id }, data: { status: "archived", archivedAt: new Date() } });
  await campaignAudit(prisma, { actor: actorUserId, action: "archive", pageId: page.id, before: { status: page.status } });
  return { ok: true as const };
}
