import { promises as fs } from "fs";
import { lookup } from "dns/promises";
import { isIP } from "net";

import { prisma } from "@/lib/db";
import { Prisma } from "@prisma/client";

import { moderateCampaignPage, reviewCampaignPage, type AiImage, type CampaignReviewVerdict, type ModerationResult } from "@/lib/ai-runtime";
import { cleanContent, ctaLabelFor, ctaUrlProblem } from "@/lib/campaign-pages/content";
import { campaignMediaPath } from "@/lib/campaign-pages/media";
import { decideReview } from "@/lib/campaign-pages/publish";
import { getCampaignPageSettings } from "@/lib/campaign-pages/settings";
import { campaignAudit } from "@/lib/campaign-pages/store";

/** True for loopback, private, link-local and other addresses a server must never be sent to. */
export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (isIP(address) === 6) {
    const v = address.toLowerCase();
    if (v === "::1" || v === "::") return true;
    if (v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80")) return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return false;
  }
  return true;
}

export type LinkCheck = { status: "ok" | "blocked" | "unreachable"; message: string };

/**
 * The button link: https, not blocked, resolves to a public address and answers. Redirects are not followed
 * (a redirect counts as working). Never reaches private networks.
 */
type Lookup = (host: string) => Promise<{ address: string }[]>;
const dnsLookup: Lookup = (host) => lookup(host, { all: true });

export async function checkDestination(
  url: string,
  blockedHosts: readonly string[],
  fetchImpl: typeof fetch = fetch,
  lookupImpl: Lookup = dnsLookup,
): Promise<LinkCheck> {
  const problem = ctaUrlProblem(url, blockedHosts);
  if (problem) return { status: "blocked", message: problem };
  const host = new URL(url).hostname;
  try {
    const addresses = await lookupImpl(host);
    if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
      return { status: "blocked", message: "The button link points to a private address." };
    }
  } catch {
    return { status: "unreachable", message: "The button link's website could not be found." };
  }
  try {
    const response = await fetchImpl(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(6000), headers: { "user-agent": "InfluriosLinkCheck/1.0" } });
    if (response.status >= 500 || response.status === 404 || response.status === 410) {
      return { status: "unreachable", message: `The button link answered with an error (${response.status}).` };
    }
    return { status: "ok", message: "" };
  } catch {
    return { status: "unreachable", message: "The button link did not answer." };
  }
}

async function imageFor(assetId: string | null): Promise<AiImage | null> {
  if (!assetId) return null;
  const asset = await prisma.campaignPageAsset.findUnique({ where: { id: assetId } });
  if (!asset || asset.deletedAt) return null;
  const full = campaignMediaPath(asset.privatePath);
  const bytes = full ? await fs.readFile(full).catch(() => null) : null;
  if (!bytes) return null;
  return { mime: asset.mime || "image/jpeg", base64: bytes.toString("base64") };
}

export type ReviewDecision = { outcome: "approved" | "rejected" | "manual"; reasons: string[] };

/**
 * Combine the three checks. Harmful content or a blocked link is rejected; an AI that rejects sends reasons
 * back; anything unsure, unreachable or unavailable goes to a person.
 */
export function combineReview(input: {
  moderation: ModerationResult;
  link: LinkCheck;
  ai: { verdict: "approve" | "reject" | "unsure"; reasons: string[] } | null;
}): ReviewDecision {
  if (input.moderation.status === "flagged") {
    return { outcome: "rejected", reasons: ["The page's text or image was flagged as harmful content. Change it and send again."] };
  }
  if (input.link.status === "blocked") return { outcome: "rejected", reasons: [input.link.message] };
  if (input.ai?.verdict === "reject") return { outcome: "rejected", reasons: input.ai.reasons };
  if (input.link.status === "unreachable") return { outcome: "manual", reasons: [input.link.message] };
  if (!input.ai || input.ai.verdict === "unsure") return { outcome: "manual", reasons: input.ai?.reasons ?? [] };
  return { outcome: "approved", reasons: [] };
}

/**
 * Run the AI checks for one review. In AI approval mode the result decides the page; in manual mode the
 * findings are saved for the admin, who decides.
 */
export async function runCampaignReview(
  reviewId: string,
  options?: { fetchImpl?: typeof fetch; lookupImpl?: Lookup; aiOptions?: Parameters<typeof reviewCampaignPage>[1] },
) {
  const review = await prisma.campaignPageReview.findUnique({ where: { id: reviewId } });
  if (!review || !["pending", "manual"].includes(review.outcome) || review.findings) return { ran: false };
  const page = await prisma.campaignPage.findUnique({
    where: { id: review.pageId },
    include: { workspace: { select: { name: true } }, creatorUser: { select: { name: true, creator: { select: { displayName: true } } } } },
  });
  const revision = review.revisionId ? await prisma.campaignPageRevision.findUnique({ where: { id: review.revisionId } }) : null;
  if (!page || !revision) return { ran: false };
  let findings: ReviewFindingsRecord;
  let decision: ReviewDecision;
  try {
    ({ findings, decision } = await checkRevision(page, revision, options));
  } catch (error) {
    // Whatever broke, the page must not wait unseen: a person decides, and the admin list says why.
    const message = error instanceof Error ? error.message : String(error);
    console.error("campaign review", error);
    decision = { outcome: "manual", reasons: [] };
    findings = { moderation: null, link: null, ai: null, suggested: "manual", reasons: [], problems: [`The checks stopped with an error: ${message.slice(0, 200)}`] };
  }
  await prisma.campaignPageReview.update({ where: { id: review.id }, data: { findings: findings as unknown as Prisma.InputJsonValue } });
  if (review.mode !== "ai") return { ran: true, decision: "manual" as const };
  if (decision.outcome === "manual") {
    await prisma.campaignPageReview.update({ where: { id: review.id }, data: { outcome: "manual", reasons: decision.reasons } });
    await campaignAudit(prisma, { actor: "ai", action: "review_to_person", pageId: page.id, after: findings as unknown as Prisma.InputJsonValue });
    return { ran: true, decision: "manual" as const };
  }
  await decideReview({ reviewId: review.id, outcome: decision.outcome, reviewer: "ai", reasons: decision.reasons, findings: findings as unknown as Prisma.InputJsonValue });
  return { ran: true, decision: decision.outcome };
}

type ReviewFindingsRecord = {
  moderation: ModerationResult | null;
  link: LinkCheck | null;
  ai: (CampaignReviewVerdict & { by: string }) | null;
  suggested: ReviewDecision["outcome"];
  reasons: string[];
  /** Why a check could not give an answer, for the admin. Never shown to the owner. */
  problems: string[];
};

async function checkRevision(
  page: { ownerType: string; workspace: { name: string } | null; creatorUser: { name: string | null; creator: { displayName: string | null } | null } | null },
  revision: { content: unknown; assetId: string | null },
  options?: { fetchImpl?: typeof fetch; lookupImpl?: Lookup; aiOptions?: Parameters<typeof reviewCampaignPage>[1] },
): Promise<{ findings: ReviewFindingsRecord; decision: ReviewDecision }> {
  const settings = await getCampaignPageSettings();
  const content = cleanContent(revision.content);
  const image = await imageFor(revision.assetId);
  const text = [content.name, content.headline, content.summary, content.details, `Button: ${ctaLabelFor(content)}`, content.disclosure].filter(Boolean).join("\n");
  const [moderation, link] = await Promise.all([
    moderateCampaignPage({ text, image }, options?.aiOptions),
    checkDestination(content.ctaUrl, settings.blockedHosts, options?.fetchImpl, options?.lookupImpl),
  ]);
  const ai =
    moderation.status === "flagged" || link.status === "blocked"
      ? null
      : await reviewCampaignPage(
          {
            ownerName: page.workspace?.name || page.creatorUser?.creator?.displayName || page.creatorUser?.name || "Owner",
            ownerType: page.ownerType === "business" ? "business" : "influencer",
            text,
            ctaUrl: content.ctaUrl,
            image,
          },
          options?.aiOptions,
        );
  const verdict = ai?.result ?? null;
  const decision = combineReview({ moderation, link, ai: verdict });
  const problems = [moderation.status === "unavailable" ? moderation.reason || "Moderation didn't run." : "", ai && !ai.result ? ai.reason : ""].filter(Boolean);
  const findings: ReviewFindingsRecord = {
    moderation,
    link,
    ai: ai?.result ? { ...ai.result, by: ai.provider } : null,
    suggested: decision.outcome,
    reasons: decision.reasons,
    problems,
  };
  return { findings, decision };
}

/**
 * Reviews that passed their target time without a decision move to the manual queue, once, with an audit
 * row admins see as an alert. Reviews never picked up are run now.
 */
export async function sweepCampaignReviews(now = new Date()) {
  const [pending, unchecked] = await Promise.all([
    prisma.campaignPageReview.findMany({ where: { outcome: "pending" }, orderBy: { createdAt: "asc" }, take: 20 }),
    // Manual-mode reviews whose checks never ran (the job was lost): run them so the admin sees findings.
    prisma.campaignPageReview.findMany({ where: { outcome: "manual", findings: { equals: Prisma.AnyNull } }, orderBy: { createdAt: "asc" }, take: 10 }),
  ]);
  let late = 0;
  for (const review of [...pending, ...unchecked]) {
    if (!review.findings) {
      await runCampaignReview(review.id).catch((error) => console.error("campaign review", error));
    }
    const fresh = await prisma.campaignPageReview.findUnique({ where: { id: review.id } });
    if (fresh?.outcome === "pending" && fresh.dueAt && fresh.dueAt <= now) {
      await prisma.campaignPageReview.update({ where: { id: review.id }, data: { outcome: "manual" } });
      await campaignAudit(prisma, { actor: "system", action: "review_late", pageId: review.pageId, after: { dueAt: fresh.dueAt } });
      late += 1;
    }
  }
  return { late };
}

/** For the admin header: reviews waiting for a person, and how many are past their target. */
export async function reviewQueueCounts(now = new Date()) {
  const [waiting, overdue] = await Promise.all([
    prisma.campaignPageReview.count({ where: { outcome: { in: ["manual", "pending"] } } }),
    prisma.campaignPageReview.count({ where: { outcome: { in: ["manual", "pending"] }, dueAt: { lte: now } } }),
  ]);
  return { waiting, overdue };
}
