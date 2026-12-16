/**
 * The plan codes that plan-based fee rules match: the business's workspace plan and the influencer's plan,
 * read at quote time. An unknown plan is left blank so only the general (any plan) rules apply.
 */
import { prisma } from "@/lib/db";
import { normalizePlanCode } from "@/lib/entitlements";

export type FeePlans = { businessPlan?: string; influencerPlan?: string };

export async function businessFeePlan(workspaceId: string | null | undefined): Promise<string | undefined> {
  const id = (workspaceId ?? "").trim();
  if (!id) return undefined;
  const ws = await prisma.businessWorkspace.findUnique({ where: { id }, select: { plan: true } }).catch(() => null);
  return ws?.plan ? normalizePlanCode(ws.plan) ?? undefined : undefined;
}

export async function influencerFeePlan(creatorSlug: string | null | undefined): Promise<string | undefined> {
  const slug = (creatorSlug ?? "").trim();
  if (!slug) return undefined;
  const creator = await prisma.creator.findUnique({ where: { slug }, select: { planTier: true } }).catch(() => null);
  return creator?.planTier ? normalizePlanCode(creator.planTier) ?? undefined : undefined;
}

/** Both sides' plans. A team agreement (more than one influencer) uses the general influencer rules. */
export async function feePlansFor(input: { workspaceId?: string | null; creatorSlugs?: (string | null | undefined)[] }): Promise<FeePlans> {
  const slugs = (input.creatorSlugs ?? []).map((slug) => (slug ?? "").trim()).filter(Boolean);
  const [businessPlan, influencerPlan] = await Promise.all([
    businessFeePlan(input.workspaceId),
    slugs.length === 1 ? influencerFeePlan(slugs[0]) : Promise.resolve(undefined),
  ]);
  return { businessPlan, influencerPlan };
}

/**
 * Plans for an agreement's terms. The business plan saved when the agreement was drafted wins, so a later
 * plan change never changes the business fee. The influencer fee locks when the influencer signs, so until
 * then their current plan is used; after that the locked rule is kept and nothing is quoted again.
 */
export async function feePlansForTerms(terms: { workspaceId?: string | null; creators?: { slug?: string | null }[]; feePlans?: unknown } | null | undefined): Promise<FeePlans> {
  if (!terms) return {};
  const live = await feePlansFor({ workspaceId: terms.workspaceId, creatorSlugs: (terms.creators ?? []).map((row) => row.slug) });
  const saved = terms.feePlans && typeof terms.feePlans === "object" ? (terms.feePlans as FeePlans) : null;
  return {
    businessPlan: saved && "businessPlan" in saved ? saved.businessPlan || undefined : live.businessPlan,
    influencerPlan: live.influencerPlan,
  };
}

type RuleLike = { active: boolean; payerPlan?: string; payer: string; purpose?: string | null; method: string; percentBps: number };

/**
 * The single percent a plan's own fee rules charge its members, for the plan card line. Null when the plan
 * has no rule of its own, or its rules are not all one plain percent (then no line is shown).
 */
export function planFeePercent(rules: RuleLike[], planCode: string, audience: "creator" | "business"): string | null {
  const code = planCode.trim().toUpperCase();
  const side = audience === "business" ? "business" : "influencer";
  const own = rules.filter((rule) => rule.active && (rule.payerPlan ?? "*").trim().toUpperCase() === code && sideOf(rule) === side);
  if (own.length === 0) return null;
  if (own.some((rule) => rule.method !== "percent")) return null;
  const rates = new Set(own.map((rule) => rule.percentBps));
  if (rates.size !== 1) return null;
  const bps = [...rates][0];
  return String(Math.round(bps) / 100).replace(/\.0+$/, "");
}

function sideOf(rule: RuleLike): "business" | "influencer" | null {
  if (rule.payer === "split") return null;
  if (rule.purpose === "business_platform_fee" && rule.payer === "brand") return "business";
  if (rule.purpose === "influencer_platform_fee" && rule.payer === "creator") return "influencer";
  if (!rule.purpose || rule.purpose === "legacy") return rule.payer === "brand" ? "business" : rule.payer === "creator" ? "influencer" : null;
  return null;
}

/** A wording line of a single "-" is hidden. */
export function shownLine(text: string): string {
  return text.trim() === "-" ? "" : text;
}

/** "Your Business Pro plan rate applies." when the winning rule is the payer's plan rule; otherwise "". */
export async function planRateNote(rule: { payerPlan?: string } | null | undefined): Promise<string> {
  const code = (rule?.payerPlan ?? "*").trim().toUpperCase();
  if (!code || code === "*") return "";
  const [{ getWording }, { renderWording }] = await Promise.all([import("@/lib/wording/store"), import("@/lib/wording/render")]);
  const [plan, wording] = await Promise.all([
    prisma.entitlementPlan.findUnique({ where: { code }, select: { name: true } }).catch(() => null),
    getWording(),
  ]);
  return shownLine(renderWording(wording["fees.planRate"] ?? "", { plan: plan?.name ?? code }));
}
