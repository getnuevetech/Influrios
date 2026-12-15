import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { businessEntitlementsForPlan, creatorSubject, entitlementsForPlan, workspaceSubject } from "@/lib/entitlements-db";
import { storedCreatorPlan } from "@/lib/entitlements";
import {
  canMove,
  campaignRoleAllows,
  cleanPageCode,
  decideSlot,
  ownerKeyFor,
  pageHoldsSlot,
  refusal,
  statusAfterApproval,
  SLOT_STATUSES,
  type CampaignAction,
  type CampaignOwnerType,
  type CampaignRole,
  type Refusal,
} from "@/lib/campaign-pages/capacity";
import { effectiveCampaignPlan, type CampaignPlanValues } from "@/lib/campaign-pages/rules";
import { campaignPagesOn, getCampaignPageSettings } from "@/lib/campaign-pages/settings";

type Db = Prisma.TransactionClient | typeof prisma;

/** The account a page belongs to, its plan and what the acting person may do there. */
export type CampaignOwner = {
  type: CampaignOwnerType;
  key: string;
  creatorUserId: string | null;
  workspaceId: string | null;
  planCode: string;
  role: CampaignRole;
};

/**
 * Look up the owner and its plan together, so a business page never picks up the person's influencer plan.
 * An influencer owns their own pages. A business workspace today has one owner (BusinessWorkspace.ownerUserId);
 * other people get no access until workspace seats exist.
 */
export async function resolveCampaignOwner(input: {
  userId: string;
  audience: CampaignOwnerType;
  workspaceId?: string | null;
}): Promise<CampaignOwner | null> {
  if (input.audience === "business") {
    const workspace = await prisma.businessWorkspace.findFirst({
      where: input.workspaceId ? { id: input.workspaceId } : { ownerUserId: input.userId },
      select: { id: true, ownerUserId: true, plan: true },
    });
    if (!workspace || workspace.ownerUserId !== input.userId) return null;
    return {
      type: "business",
      key: ownerKeyFor("business", workspace.id),
      creatorUserId: null,
      workspaceId: workspace.id,
      planCode: workspace.plan,
      role: "owner",
    };
  }
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, planTier: true, creator: { select: { planTier: true } } },
  });
  if (!user) return null;
  return {
    type: "creator",
    key: ownerKeyFor("creator", user.id),
    creatorUserId: user.id,
    workspaceId: null,
    planCode: storedCreatorPlan(user.creator?.planTier ?? user.planTier),
    role: "owner",
  };
}

/** What the owner's plan allows right now, with AI and extras zeroed when pages are not on the plan. */
export async function campaignPlanFor(owner: Pick<CampaignOwner, "type" | "planCode"> & Partial<Pick<CampaignOwner, "creatorUserId" | "workspaceId">>) {
  let values: CampaignPlanValues;
  if (owner.type === "business") {
    const ws = owner.workspaceId
      ? await prisma.businessWorkspace.findUnique({ where: { id: owner.workspaceId }, select: { ownerUserId: true } }).catch(() => null)
      : null;
    const limits = await businessEntitlementsForPlan(owner.planCode, ws ? await workspaceSubject(ws) : null);
    values = {
      enabled: limits.campaignPages,
      max: limits.campaignPagesMax,
      aiCopy: limits.campaignPagesAiCopyMonthly,
      aiImages: limits.campaignPagesAiImageMonthly,
    };
  } else {
    const creator = owner.creatorUserId
      ? await prisma.creator.findUnique({ where: { userId: owner.creatorUserId }, select: { userId: true, locationCountry: true } }).catch(() => null)
      : null;
    const limits = await entitlementsForPlan(owner.planCode, creator ? await creatorSubject(creator) : null);
    values = {
      enabled: limits.campaignPages,
      max: limits.campaignPagesMax,
      aiCopy: limits.campaignPagesAiCopyMonthly,
      aiImages: limits.campaignPagesAiImageMonthly,
    };
  }
  const settings = await getCampaignPageSettings();
  return effectiveCampaignPlan(values, settings.extraPriceCents);
}

export async function campaignAudit(
  db: Db,
  input: { actor: string; action: string; pageId?: string | null; before?: unknown; after?: unknown; objectType?: string },
) {
  await db.auditLog.create({
    data: {
      actor: input.actor,
      action: `campaign_page.${input.action}`,
      objectType: input.objectType ?? "CampaignPage",
      objectId: input.pageId ?? null,
      before: input.before === undefined ? undefined : (JSON.parse(JSON.stringify(input.before)) as Prisma.InputJsonValue),
      after: input.after === undefined ? undefined : (JSON.parse(JSON.stringify(input.after)) as Prisma.InputJsonValue),
    },
  });
}

/** Pages holding a plan slot and bought credits not yet used, for one owner. */
export async function slotUsage(db: Db, ownerKey: string, now = new Date()) {
  const pages = await db.campaignPage.findMany({
    where: { ownerKey, status: { in: [...SLOT_STATUSES] } },
    select: { status: true, endsAt: true, creditId: true },
  });
  const holding = pages.filter((page) => pageHoldsSlot(page, now));
  const availableCredits = await db.campaignPageCredit.count({ where: { ownerKey, status: "available" } });
  return {
    usedPlanSlots: holding.filter((page) => !page.creditId).length,
    usedCreditSlots: holding.filter((page) => page.creditId).length,
    availableCredits,
  };
}

export type CampaignResult<T> = { ok: true; value: T } | { ok: false; refusal: Refusal };

function refuse<T>(reason: Refusal): CampaignResult<T> {
  return { ok: false, refusal: reason };
}

/** Gate for actions that take no slot (draft, view). Submits go through submitCampaignPage. */
export async function checkCampaignAccess(owner: CampaignOwner, action: CampaignAction): Promise<Refusal | null> {
  if (!(await campaignPagesOn())) return refusal("feature_off");
  if (!campaignRoleAllows(owner.role, action)) return refusal("not_permitted");
  const plan = await campaignPlanFor(owner);
  if (!plan.available) return refusal("no_feature");
  return null;
}

export async function createCampaignPageDraft(
  owner: CampaignOwner,
  input: { actorUserId: string; code: string; title?: string; timeZone?: string },
): Promise<CampaignResult<{ id: string; code: string }>> {
  const blocked = await checkCampaignAccess(owner, "draft");
  if (blocked) return refuse(blocked);
  const code = cleanPageCode(input.code);
  if (!code) return refuse({ reason: "not_permitted", message: "Use 3 to 48 letters, numbers or dashes for the page link." });
  try {
    const page = await prisma.campaignPage.create({
      data: {
        ownerKey: owner.key,
        ownerType: owner.type,
        creatorUserId: owner.creatorUserId,
        workspaceId: owner.workspaceId,
        code,
        title: (input.title ?? "").trim().slice(0, 120),
        timeZone: input.timeZone || "UTC",
        createdByUserId: input.actorUserId,
      },
      select: { id: true, code: true },
    });
    await campaignAudit(prisma, { actor: input.actorUserId, action: "create", pageId: page.id, after: { code, owner: owner.key } });
    return { ok: true, value: page };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return refuse({ reason: "not_permitted", message: "That page link is taken. Choose another." });
    }
    throw error;
  }
}

/**
 * Submit a draft for review. In one transaction: lock the owner (a Postgres advisory lock on its key),
 * count pages holding slots and unused credits, decide, and move the page to In review, holding a plan
 * slot or a bought credit. Two submits at once queue on the lock, so the limit can never be passed.
 */
export async function submitCampaignPage(input: {
  owner: CampaignOwner;
  pageId: string;
  actorUserId: string;
  now?: Date;
  /** Runs inside the same transaction once the slot is taken, for example to write the revision under review. */
  onSubmit?: (tx: Prisma.TransactionClient, pageId: string) => Promise<void>;
}): Promise<CampaignResult<{ status: "in_review"; use: "plan" | "credit" }>> {
  const now = input.now ?? new Date();
  const featureOn = await campaignPagesOn();
  const plan = await campaignPlanFor(input.owner);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.owner.key}))`;
    const page = await tx.campaignPage.findUnique({ where: { id: input.pageId } });
    if (!page || page.ownerKey !== input.owner.key) return refuse(refusal("not_permitted"));
    if (page.status === "in_review") return refuse(refusal("in_review"));
    if (page.status === "ended" || page.status === "archived") return refuse(refusal("ended"));
    if (!canMove(page.status, "in_review")) return refuse(refusal("not_permitted"));
    const usage = await slotUsage(tx, input.owner.key, now);
    const decision = decideSlot({
      featureOn,
      plan,
      role: input.owner.role,
      usedPlanSlots: usage.usedPlanSlots,
      availableCredits: usage.availableCredits,
    });
    if (!decision.ok) {
      await campaignAudit(tx, {
        actor: input.actorUserId,
        action: "limit_denied",
        pageId: page.id,
        after: { reason: decision.refusal.reason, ...usage, max: plan.max },
      });
      return refuse(decision.refusal);
    }
    let creditId: string | null = null;
    if (decision.use === "credit") {
      const credit = await tx.campaignPageCredit.findFirst({
        where: { ownerKey: input.owner.key, status: "available" },
        orderBy: { createdAt: "asc" },
      });
      if (!credit) return refuse(refusal("limit_reached", { limit: plan.max }));
      await tx.campaignPageCredit.update({ where: { id: credit.id }, data: { status: "held", heldAt: now } });
      creditId = credit.id;
    }
    await tx.campaignPage.update({
      where: { id: page.id },
      data: { status: "in_review", submittedAt: now, creditId, lastRejection: Prisma.DbNull },
    });
    if (input.onSubmit) await input.onSubmit(tx, page.id);
    await campaignAudit(tx, {
      actor: input.actorUserId,
      action: "submit",
      pageId: page.id,
      before: { status: page.status },
      after: { status: "in_review", use: decision.use, creditId },
    });
    return { ok: true as const, value: { status: "in_review" as const, use: decision.use } };
  });
}

/**
 * Apply a review result. Approval moves the page to Scheduled or Live (live on approval when the start has
 * passed, keeping its end date). Rejection sends it back to Draft with reasons and frees its slot; a held
 * credit goes back to the account.
 */
export async function decideCampaignPage(input: {
  pageId: string;
  outcome: "approved" | "rejected";
  reviewer: string;
  reasons?: string[];
  now?: Date;
}) {
  const now = input.now ?? new Date();
  return prisma.$transaction(async (tx) => {
    const page = await tx.campaignPage.findUnique({ where: { id: input.pageId } });
    if (!page || page.status !== "in_review") return { ok: false as const };
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${page.ownerKey}))`;
    if (input.outcome === "approved") {
      const status = statusAfterApproval(page.startsAt, now);
      await tx.campaignPage.update({ where: { id: page.id }, data: { status, approvedAt: now } });
      if (page.creditId && status === "live") {
        await tx.campaignPageCredit.update({ where: { id: page.creditId }, data: { status: "spent", spentAt: now } });
      }
      await campaignAudit(tx, { actor: input.reviewer, action: "approve", pageId: page.id, before: { status: page.status }, after: { status } });
      return { ok: true as const, status };
    }
    if (page.creditId) {
      await tx.campaignPageCredit.update({ where: { id: page.creditId }, data: { status: "available", heldAt: null } });
    }
    const reasons = (input.reasons ?? []).map((reason) => String(reason).slice(0, 300)).slice(0, 10);
    await tx.campaignPage.update({
      where: { id: page.id },
      data: { status: "draft", creditId: null, lastRejection: { reasons, at: now.toISOString() } },
    });
    await campaignAudit(tx, {
      actor: input.reviewer,
      action: "reject",
      pageId: page.id,
      before: { status: page.status, creditId: page.creditId },
      after: { status: "draft", reasons },
    });
    return { ok: true as const, status: "draft" as const };
  });
}

/**
 * End a page early. A held credit that never went live goes back to the account; once a page has been live
 * its credit is spent.
 */
export async function endCampaignPage(input: { owner: CampaignOwner; pageId: string; actorUserId: string; now?: Date }) {
  const now = input.now ?? new Date();
  if (!campaignRoleAllows(input.owner.role, "end")) return refuse<{ status: "ended" }>(refusal("not_permitted"));
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.owner.key}))`;
    const page = await tx.campaignPage.findUnique({ where: { id: input.pageId } });
    if (!page || page.ownerKey !== input.owner.key) return refuse<{ status: "ended" }>(refusal("not_permitted"));
    if (!canMove(page.status, "ended")) return refuse<{ status: "ended" }>(refusal(page.status === "in_review" ? "in_review" : "ended"));
    let creditId = page.creditId;
    if (page.creditId) {
      const credit = await tx.campaignPageCredit.findUnique({ where: { id: page.creditId } });
      if (credit?.status === "held") {
        await tx.campaignPageCredit.update({ where: { id: credit.id }, data: { status: "available", heldAt: null } });
        creditId = null;
      }
    }
    await tx.campaignPage.update({ where: { id: page.id }, data: { status: "ended", endedAt: now, creditId } });
    await campaignAudit(tx, { actor: input.actorUserId, action: "end", pageId: page.id, before: { status: page.status }, after: { status: "ended" } });
    return { ok: true as const, value: { status: "ended" as const } };
  });
}
