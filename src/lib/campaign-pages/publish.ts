import { randomBytes } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { campaignRoleAllows, canMove, decideSlot, refusal, statusAfterApproval, type Refusal } from "@/lib/campaign-pages/capacity";
import { cleanContent, contentIssuesForSubmit, type ContentIssue } from "@/lib/campaign-pages/content";
import { campaignWindow, effectiveStatus } from "@/lib/campaign-pages/dates";
import { campaignMediaPath, ownedAsset } from "@/lib/campaign-pages/media";
import { getCampaignPageMessages, getCampaignPageSettings } from "@/lib/campaign-pages/settings";
import { renderCampaignMessage } from "@/lib/campaign-pages/messages";
import {
  campaignAudit,
  campaignPlanFor,
  decideCampaignPage,
  slotUsage,
  submitCampaignPage,
  type CampaignOwner,
} from "@/lib/campaign-pages/store";
import { campaignPagesOn } from "@/lib/campaign-pages/settings";
import { isApprovedPage, sameCampaignContent } from "@/lib/campaign-pages/pages";

const PUBLIC_DIR = path.join(process.cwd(), "public", "uploads", "campaign");

export type SubmitResult =
  | { ok: true; kind: "page" | "changes" }
  | { ok: false; refusal?: Refusal; issues?: ContentIssue[]; message: string };

async function writeRevisionAndReview(
  tx: Prisma.TransactionClient,
  input: { pageId: string; actorUserId: string; content: unknown; assetId: string; timeZone: string; now: Date },
) {
  const settings = await getCampaignPageSettings();
  const last = await tx.campaignPageRevision.findFirst({ where: { pageId: input.pageId }, orderBy: { number: "desc" }, select: { number: true } });
  const revision = await tx.campaignPageRevision.create({
    data: {
      pageId: input.pageId,
      number: (last?.number ?? 0) + 1,
      content: JSON.parse(JSON.stringify(input.content)) as Prisma.InputJsonValue,
      assetId: input.assetId || null,
      timeZone: input.timeZone,
      createdByUserId: input.actorUserId,
    },
  });
  // Older pending reviews of this page are replaced by this one.
  await tx.campaignPageReview.updateMany({ where: { pageId: input.pageId, outcome: { in: ["pending", "manual"] } }, data: { outcome: "superseded", decidedAt: input.now } });
  const review = await tx.campaignPageReview.create({
    data: {
      pageId: input.pageId,
      revisionId: revision.id,
      mode: settings.approvalMode,
      outcome: settings.approvalMode === "manual" ? "manual" : "pending",
      dueAt: new Date(input.now.getTime() + settings.reviewTargetMinutes * 60_000),
    },
  });
  // AI checks run in the background (moderation, link, AI review); in manual mode they only add findings.
  await tx.job.create({ data: { kind: "campaign_page_review", status: "queued", payload: { reviewId: review.id } } });
}

/** After a submit, AI images the owner made for this page but didn't choose are deleted. Never blocks the submit. */
async function discardUnchosenImages(ownerKey: string, pageId: string, keepAssetId: string, now: Date) {
  const { discardUnusedAiImages } = await import("@/lib/campaign-pages/retention");
  await discardUnusedAiImages({ ownerKey, pageId, keepAssetId, now }).catch((error) => console.error("campaign image cleanup", error));
}

/**
 * Send a draft for review (takes a slot) or send changes to a scheduled or live page for review (the
 * approved version stays up until the new one is approved).
 */
export async function submitForReview(input: { owner: CampaignOwner; pageId: string; actorUserId: string; now?: Date }): Promise<SubmitResult> {
  const now = input.now ?? new Date();
  if (!(await campaignPagesOn())) return { ok: false, refusal: refusal("feature_off"), message: refusal("feature_off").message };
  if (!campaignRoleAllows(input.owner.role, "submit")) return { ok: false, refusal: refusal("not_permitted"), message: refusal("not_permitted").message };
  const page = await prisma.campaignPage.findUnique({ where: { id: input.pageId } });
  if (!page || page.ownerKey !== input.owner.key) return { ok: false, refusal: refusal("not_permitted"), message: refusal("not_permitted").message };
  const status = effectiveStatus(page, now);
  if (status === "in_review") return { ok: false, refusal: refusal("in_review"), message: refusal("in_review").message };
  if (status === "ended" || status === "archived") return { ok: false, refusal: refusal("ended"), message: refusal("ended").message };
  const settings = await getCampaignPageSettings();
  const content = cleanContent(page.draft);
  const issues = contentIssuesForSubmit(content, settings.blockedHosts);
  if (content.assetId && !(await ownedAsset(input.owner.key, content.assetId))) issues.push({ field: "assetId", message: "That image isn't available. Choose another." });
  if (issues.length) return { ok: false, issues, message: "Fix the highlighted fields, then send again." };

  // A page that will use a bought credit may run at most the admin's longest run.
  let maxRunDays: number | undefined;
  if (page.status === "draft") {
    const [plan, usage] = await Promise.all([campaignPlanFor(input.owner), slotUsage(prisma, input.owner.key, now)]);
    if (usage.usedPlanSlots >= plan.max && usage.availableCredits > 0) maxRunDays = settings.extraMaxRunDays;
  } else if (page.creditId) {
    maxRunDays = settings.extraMaxRunDays;
  }
  // An approved page's new time zone waits in draftTimeZone; the revision carries it to the approval.
  const timeZone = page.draftTimeZone ?? page.timeZone;
  const maxRunMessage = maxRunDays ? renderCampaignMessage((await getCampaignPageMessages()).extraRunTooLong, { days: maxRunDays }) : undefined;
  const window = campaignWindow({ startDate: content.startDate, endDate: content.endDate, timeZone, now, maxRunDays, maxRunMessage });
  if (!window.ok) return { ok: false, issues: [{ field: window.field === "timeZone" ? "startDate" : window.field, message: window.message }], message: window.message };

  if (page.status === "draft") {
    await prisma.campaignPage.update({ where: { id: page.id }, data: { startsAt: window.startsAt, endsAt: window.endsAt } });
    const result = await submitCampaignPage({
      owner: input.owner,
      pageId: page.id,
      actorUserId: input.actorUserId,
      now,
      onSubmit: (tx, pageId) => writeRevisionAndReview(tx, { pageId, actorUserId: input.actorUserId, content, assetId: content.assetId, timeZone, now }),
    });
    if (!result.ok) return { ok: false, refusal: result.refusal, message: result.refusal.message };
    await discardUnchosenImages(input.owner.key, page.id, content.assetId, now);
    return { ok: true, kind: "page" };
  }

  // Changes to a scheduled, live or paused page. Dates may not grow past the slot rules: the window is
  // re-checked above; a later end is allowed only while the owner is within the limit.
  if (!isApprovedPage(page)) return { ok: false, refusal: refusal("not_permitted"), message: refusal("not_permitted").message };
  const live = await prisma.campaignPageRevision.findUnique({ where: { id: page.liveRevisionId! }, select: { content: true } });
  if (live && sameCampaignContent(live.content, content) && timeZone === page.timeZone) {
    return { ok: false, message: "Nothing has changed since the page was approved, so there's nothing to send." };
  }
  const extending = page.endsAt && window.endsAt.getTime() > page.endsAt.getTime();
  if (extending && !page.creditId) {
    const [plan, usage] = await Promise.all([campaignPlanFor(input.owner), slotUsage(prisma, input.owner.key, now)]);
    if (usage.usedPlanSlots > plan.max) {
      const r = refusal("over_limit_after_downgrade");
      return { ok: false, refusal: r, message: r.message };
    }
  }
  await prisma.$transaction(async (tx) => {
    await writeRevisionAndReview(tx, { pageId: page.id, actorUserId: input.actorUserId, content, assetId: content.assetId, timeZone, now });
    await tx.campaignPage.update({ where: { id: page.id }, data: { lastRejection: Prisma.DbNull } });
    await campaignAudit(tx, { actor: input.actorUserId, action: "submit_changes", pageId: page.id });
  });
  await discardUnchosenImages(input.owner.key, page.id, content.assetId, now);
  return { ok: true, kind: "changes" };
}

/** Copy the chosen private image to public under a name that can't be guessed. Safe to call twice. */
async function publishAsset(assetId: string | null): Promise<string> {
  if (!assetId) return "";
  const asset = await prisma.campaignPageAsset.findUnique({ where: { id: assetId } });
  if (!asset || asset.deletedAt) return "";
  if (asset.publicPath) return asset.publicPath;
  const from = campaignMediaPath(asset.privatePath);
  if (!from) return "";
  const ext = path.extname(asset.privatePath) || ".jpg";
  const name = `${randomBytes(18).toString("hex")}${ext}`;
  await fs.mkdir(PUBLIC_DIR, { recursive: true });
  await fs.copyFile(from, path.join(PUBLIC_DIR, name));
  const publicPath = `/uploads/campaign/${name}`;
  await prisma.campaignPageAsset.update({ where: { id: asset.id }, data: { publicPath, reviewedAt: new Date(), deleteAfter: null } });
  return publicPath;
}

/**
 * Record a review decision. Approval publishes the revision (and its image); rejection keeps the page as a
 * draft (new pages, slot freed) or keeps the approved version live (changes).
 */
export async function decideReview(input: {
  reviewId: string;
  outcome: "approved" | "rejected";
  reviewer: string;
  reasons?: string[];
  findings?: unknown;
  now?: Date;
}): Promise<{ ok: boolean; message?: string }> {
  const now = input.now ?? new Date();
  const review = await prisma.campaignPageReview.findUnique({ where: { id: input.reviewId } });
  if (!review || !["pending", "manual"].includes(review.outcome)) return { ok: false, message: "That review was already decided." };
  const page = await prisma.campaignPage.findUnique({ where: { id: review.pageId } });
  if (!page) return { ok: false, message: "That page no longer exists." };
  const revision = review.revisionId ? await prisma.campaignPageRevision.findUnique({ where: { id: review.revisionId } }) : null;
  const reasons = (input.reasons ?? []).map((r) => String(r).slice(0, 300)).filter(Boolean).slice(0, 10);
  const findings = input.findings === undefined ? undefined : (JSON.parse(JSON.stringify(input.findings)) as Prisma.InputJsonValue);

  if (input.outcome === "approved") {
    if (revision?.assetId) await publishAsset(revision.assetId);
    await prisma.$transaction(async (tx) => {
      await tx.campaignPageReview.update({ where: { id: review.id }, data: { outcome: "approved", reviewer: input.reviewer, decidedAt: now, reasons: reasons.length ? reasons : undefined, findings } });
      // Only an approved revision ever changes what visitors see: its content, its title and its time zone.
      const timeZone = revision?.timeZone ?? page.timeZone;
      if (revision) {
        await tx.campaignPageRevision.update({ where: { id: revision.id }, data: { approvedAt: now } });
        await tx.campaignPage.update({
          where: { id: page.id },
          data: {
            liveRevisionId: revision.id,
            title: cleanContent(revision.content).name || page.title,
            timeZone,
            // A newer time zone the owner saved after sending these changes keeps waiting for its own review.
            draftTimeZone: page.draftTimeZone && page.draftTimeZone !== timeZone ? page.draftTimeZone : null,
          },
        });
      }
      // Approved changes may move the dates of a page that is already up.
      if (page.status !== "in_review" && revision) {
        const c = cleanContent(revision.content);
        const window = campaignWindow({ startDate: c.startDate, endDate: c.endDate, timeZone, now: new Date(0) });
        if (window.ok) await tx.campaignPage.update({ where: { id: page.id }, data: { startsAt: window.startsAt, endsAt: window.endsAt } });
        await campaignAudit(tx, { actor: input.reviewer, action: "approve_changes", pageId: page.id, after: { revision: revision.number } });
      }
    });
    if (page.status === "in_review") await decideCampaignPage({ pageId: page.id, outcome: "approved", reviewer: input.reviewer, now });
    return { ok: true };
  }

  await prisma.campaignPageReview.update({ where: { id: review.id }, data: { outcome: "rejected", reviewer: input.reviewer, decidedAt: now, reasons, findings } });
  if (page.status === "in_review") {
    await decideCampaignPage({ pageId: page.id, outcome: "rejected", reviewer: input.reviewer, reasons, now });
  } else {
    await prisma.campaignPage.update({ where: { id: page.id }, data: { lastRejection: { reasons, at: now.toISOString(), changesOnly: true } } });
    await campaignAudit(prisma, { actor: input.reviewer, action: "reject_changes", pageId: page.id, after: { reasons } });
  }
  return { ok: true };
}

/** Pause a live or scheduled page. Paused pages hold no plan slot. */
export async function pauseCampaignPage(input: { owner: CampaignOwner; pageId: string; actorUserId: string; now?: Date }) {
  const now = input.now ?? new Date();
  if (!campaignRoleAllows(input.owner.role, "pause")) return { ok: false as const, message: refusal("not_permitted").message };
  const page = await prisma.campaignPage.findUnique({ where: { id: input.pageId } });
  if (!page || page.ownerKey !== input.owner.key) return { ok: false as const, message: refusal("not_permitted").message };
  const status = effectiveStatus(page, now);
  if (status !== "live" && status !== "scheduled") return { ok: false as const, message: "Only live or scheduled pages can be paused." };
  await prisma.campaignPage.update({ where: { id: page.id }, data: { status: "paused", pausedAt: now } });
  await campaignAudit(prisma, { actor: input.actorUserId, action: "pause", pageId: page.id, before: { status } });
  return { ok: true as const };
}

/** Resume a paused page. A page on a bought credit keeps it; otherwise it needs a free plan slot again. */
export async function resumeCampaignPage(input: { owner: CampaignOwner; pageId: string; actorUserId: string; now?: Date }) {
  const now = input.now ?? new Date();
  if (!campaignRoleAllows(input.owner.role, "pause")) return { ok: false as const, message: refusal("not_permitted").message };
  const featureOn = await campaignPagesOn();
  const plan = await campaignPlanFor(input.owner);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.owner.key}))`;
    const page = await tx.campaignPage.findUnique({ where: { id: input.pageId } });
    if (!page || page.ownerKey !== input.owner.key) return { ok: false as const, message: refusal("not_permitted").message };
    if (effectiveStatus(page, now) !== "paused" || !canMove("paused", "live")) return { ok: false as const, message: "Only paused pages can be resumed." };
    if (page.takenDownAt) return { ok: false as const, message: "This page was taken down by Influrios. Contact support to restore it." };
    if (!page.creditId) {
      const usage = await slotUsage(tx, input.owner.key, now);
      const decision = decideSlot({ featureOn, plan, role: input.owner.role, usedPlanSlots: usage.usedPlanSlots, availableCredits: 0 });
      if (!decision.ok) {
        await campaignAudit(tx, { actor: input.actorUserId, action: "limit_denied", pageId: page.id, after: { reason: decision.refusal.reason, on: "resume" } });
        return { ok: false as const, message: decision.refusal.message };
      }
    }
    const status = statusAfterApproval(page.startsAt, now);
    await tx.campaignPage.update({ where: { id: page.id }, data: { status, pausedAt: null } });
    await campaignAudit(tx, { actor: input.actorUserId, action: "resume", pageId: page.id, after: { status } });
    return { ok: true as const };
  });
}

/**
 * Bring stored statuses in line with the clock: scheduled pages whose start has come go live (spending a
 * held credit), and pages past their end are ended. Public reads already use effectiveStatus, so this only
 * keeps lists and counts tidy.
 */
export async function sweepCampaignPages(now = new Date()) {
  const { sweepCampaignReviews } = await import("@/lib/campaign-pages/review");
  await sweepCampaignReviews(now).catch((error) => console.error("campaign review sweep", error));
  const { sweepCampaignAssets } = await import("@/lib/campaign-pages/retention");
  await sweepCampaignAssets(now).catch((error) => console.error("campaign image sweep", error));
  const due = await prisma.campaignPage.findMany({ where: { status: "scheduled", startsAt: { lte: now } }, select: { id: true, creditId: true, endsAt: true } });
  let started = 0;
  let ended = 0;
  for (const page of due) {
    if (page.endsAt && page.endsAt <= now) continue;
    await prisma.campaignPage.update({ where: { id: page.id }, data: { status: "live" } });
    if (page.creditId) await prisma.campaignPageCredit.updateMany({ where: { id: page.creditId, status: "held" }, data: { status: "spent", spentAt: now } });
    started += 1;
  }
  const over = await prisma.campaignPage.findMany({
    where: { status: { in: ["scheduled", "live", "paused"] }, endsAt: { lte: now } },
    select: { id: true, creditId: true, status: true },
  });
  for (const page of over) {
    await prisma.campaignPage.update({ where: { id: page.id }, data: { status: "ended", endedAt: now } });
    // A credit for a page that never went live goes back.
    if (page.creditId && page.status === "scheduled") {
      await prisma.campaignPageCredit.updateMany({ where: { id: page.creditId, status: "held" }, data: { status: "available", heldAt: null } });
    }
    await campaignAudit(prisma, { actor: "system", action: "end", pageId: page.id, before: { status: page.status } });
    ended += 1;
  }
  return { started, ended };
}

/** Admin takedown and restore. A taken-down page shows "This page is unavailable" and takes no slot. */
export async function setTakedown(input: { pageId: string; admin: string; takenDown: boolean; reason?: string }) {
  const page = await prisma.campaignPage.findUnique({ where: { id: input.pageId } });
  if (!page) return { ok: false as const };
  if (input.takenDown) {
    await prisma.campaignPage.update({
      where: { id: page.id },
      data: { takenDownAt: new Date(), status: ["live", "scheduled"].includes(page.status) ? "paused" : page.status },
    });
  } else {
    await prisma.campaignPage.update({ where: { id: page.id }, data: { takenDownAt: null } });
  }
  await campaignAudit(prisma, { actor: input.admin, action: input.takenDown ? "takedown" : "restore", pageId: page.id, after: { reason: input.reason ?? "" } });
  return { ok: true as const };
}
