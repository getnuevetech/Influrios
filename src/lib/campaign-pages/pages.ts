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
  changes: CampaignChangeState;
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
  const changes = await campaignChangeStates(pages);
  // Approved pages list what visitors see; the owner's unsent or in-review edits show as a note instead.
  const liveIds = pages.filter(isApprovedPage).map((page) => page.liveRevisionId!);
  const live = liveIds.length ? await prisma.campaignPageRevision.findMany({ where: { id: { in: liveIds } }, select: { id: true, content: true } }) : [];
  return pages.map((page): CampaignListRow => {
    const liveContent = isApprovedPage(page) ? live.find((revision) => revision.id === page.liveRevisionId)?.content : undefined;
    const content = cleanContent(liveContent ?? page.draft);
    return {
      id: page.id,
      code: page.code,
      name: content.name || page.title || page.code,
      status: effectiveStatus(page, new Date()) as CampaignPageStatus,
      startDate: content.startDate,
      endDate: content.endDate,
      assetId: content.assetId,
      visits: count(page.id, "visit"),
      clicks: count(page.id, "cta_click"),
      changes: changes.get(page.id) ?? "none",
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

/**
 * A page has been approved once it has a live revision and is scheduled, live or paused. From then on every
 * change is kept aside and has to be approved again before visitors see it.
 */
export function isApprovedPage(page: { liveRevisionId: string | null; status: string }) {
  return Boolean(page.liveRevisionId) && ["scheduled", "live", "paused"].includes(page.status);
}

/** True when two versions of a page's content would show the same page. */
export function sameCampaignContent(a: unknown, b: unknown) {
  return JSON.stringify(cleanContent(a)) === JSON.stringify(cleanContent(b));
}

/**
 * Where an approved page's changes stand: "none" (the draft matches what visitors see), "unsent" (saved but
 * not sent for review, or sent back by the review) or "in_review". Pages never approved read "none".
 */
export type CampaignChangeState = "none" | "unsent" | "in_review";

export async function campaignChangeStates(
  pages: { id: string; status: string; liveRevisionId: string | null; draft: unknown; timeZone: string; draftTimeZone: string | null }[],
): Promise<Map<string, CampaignChangeState>> {
  const approved = pages.filter(isApprovedPage);
  const states = new Map<string, CampaignChangeState>(pages.map((page) => [page.id, "none"]));
  if (!approved.length) return states;
  const [revisions, open] = await Promise.all([
    prisma.campaignPageRevision.findMany({ where: { id: { in: approved.map((page) => page.liveRevisionId!) } }, select: { id: true, content: true } }),
    prisma.campaignPageReview.findMany({ where: { pageId: { in: approved.map((page) => page.id) }, outcome: { in: ["pending", "manual"] } }, select: { pageId: true } }),
  ]);
  const inReview = new Set(open.map((row) => row.pageId));
  for (const page of approved) {
    if (inReview.has(page.id)) {
      states.set(page.id, "in_review");
      continue;
    }
    const live = revisions.find((revision) => revision.id === page.liveRevisionId);
    const zoneChanged = Boolean(page.draftTimeZone && page.draftTimeZone !== page.timeZone);
    if (zoneChanged || !live || !sameCampaignContent(page.draft, live.content)) states.set(page.id, "unsent");
  }
  return states;
}

export async function getOwnedCampaignPage(owner: CampaignOwner, pageId: string) {
  const page = await prisma.campaignPage.findUnique({ where: { id: pageId } });
  if (!page || page.ownerKey !== owner.key) return null;
  const changes = (await campaignChangeStates([page])).get(page.id) ?? "none";
  return {
    ...page,
    content: cleanContent(page.draft),
    // The editor shows the time zone the owner last chose, even while it waits for review.
    editTimeZone: page.draftTimeZone ?? page.timeZone,
    approved: isApprovedPage(page),
    changes,
    holdsSlot: pageHoldsSlot(page, new Date()),
  };
}

export type SaveDraftResult =
  | { ok: true; pageId: string; needsReview: boolean }
  | { ok: false; error: string; field?: keyof CampaignContent | "code" | "timeZone" };

/**
 * Create or update a draft. Saving never needs a slot, so it works at the limit and after a downgrade.
 * A page in review can't change until the review is done. An approved (scheduled, live or paused) page's
 * edits only ever touch the draft: its title, time zone, dates and content stay as approved until the
 * owner sends the changes and they are approved again (needsReview tells the caller so).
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
      return { ok: true, pageId: page.id, needsReview: false };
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
  const approved = isApprovedPage(page);
  const data: Prisma.CampaignPageUpdateInput = { draft };
  if (approved) {
    // Nothing visitors see changes here: the new time zone waits beside the draft for the next approval.
    if (timeZone) data.draftTimeZone = timeZone === page.timeZone ? null : timeZone;
  } else {
    data.title = content.name;
    if (timeZone) data.timeZone = timeZone;
  }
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
  if (approved) await campaignAudit(prisma, { actor: input.actorUserId, action: "save_changes", pageId: page.id });
  return { ok: true, pageId: page.id, needsReview: approved };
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
