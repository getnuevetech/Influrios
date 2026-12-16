import { BILLING_CATALOG } from "@/lib/billing";
import { isCampaignPlanKey } from "@/lib/campaign-pages/rules";
import { campaignPagesOn } from "@/lib/campaign-pages/settings";
import { getFeaturedSettings } from "@/lib/featured-placement";
import {
  BUSINESS_ENTITLEMENTS,
  BUSINESS_FEATURE_KEYS,
  UNOFFERED_BUSINESS_FEATURE_KEYS,
  businessLimitsToFeatureRows,
  type BusinessPlanCode,
} from "@/lib/business-entitlements";
import { prisma } from "@/lib/db";
import {
  EDITABLE_FEATURE_KEYS,
  PLAN_ENTITLEMENTS,
  UNOFFERED_FEATURE_KEYS,
  limitsToFeatureRows,
  type PlanCode,
} from "@/lib/entitlements";
import {
  comparisonRows,
  cardHighlights,
  recommendedPlanCode,
  type ComparisonRow,
  type PlanFeatureValue,
  type PlanLineWording,
} from "@/lib/plan-presentation";
import { planLineWording } from "@/lib/wording/store";

export type PlanColumn = {
  code: string;
  sku: string;
  name: string;
  description: string;
  priceLabel: string;
  amountCents: number;
  audience: "creator" | "business";
  checkout: boolean;
  highlights: string[];
  recommended: boolean;
  features: PlanFeatureValue[];
};

export type PlanMatrix = {
  plans: PlanColumn[];
  rows: ComparisonRow[];
  source: "saved" | "launch-defaults";
};

const CHECKOUT_SKU: Record<string, string> = {
  PLUS: "creator_plus",
  PRO: "creator_pro",
  BUSINESS_PRO: "business_pro",
  AGENCY: "agency",
};

const KEYS = {
  creator: EDITABLE_FEATURE_KEYS,
  business: BUSINESS_FEATURE_KEYS,
} as const;

function asFeatures(
  rows: { featureKey: string; enabled?: boolean | null; limitInt?: number | null; valueText?: string | null }[],
): PlanFeatureValue[] {
  return rows.map((row) => ({
    featureKey: row.featureKey,
    enabled: Boolean(row.enabled),
    limitInt: typeof row.limitInt === "number" ? row.limitInt : null,
    valueText: row.valueText ?? null,
  }));
}

/** Agency is deferred: its plan and the "Agency workspace" row are not offered publicly. */
export const AGENCY_DEFERRED = true;
const HIDDEN_PLAN_CODES = new Set(AGENCY_DEFERRED ? ["AGENCY"] : []);
const HIDDEN_FEATURE_KEYS = new Set<string>([
  ...(AGENCY_DEFERRED ? ["business.agency_workspace"] : []),
  ...UNOFFERED_FEATURE_KEYS,
  ...UNOFFERED_BUSINESS_FEATURE_KEYS,
]);

/** The featured-days row is shown only while the featured placement add-on is on. */
const FEATURED_PLAN_KEY = "card.featured_days.monthly";

/** Campaign Pages rows are shown only while the admin master switch is on; the featured row likewise. */
function hiddenKey(key: string, campaignPages: boolean, featured: boolean) {
  return HIDDEN_FEATURE_KEYS.has(key) || (!campaignPages && isCampaignPlanKey(key)) || (!featured && key === FEATURED_PLAN_KEY);
}

function decorate(
  audience: "creator" | "business",
  allPlans: Omit<PlanColumn, "highlights" | "recommended">[],
  campaignPages = false,
  wording?: PlanLineWording,
  featured = false,
  feeLines: Record<string, string> = {},
): PlanMatrix {
  const plans = allPlans
    .filter((plan) => !HIDDEN_PLAN_CODES.has(plan.code))
    .map((plan) => ({ ...plan, features: plan.features.filter((row) => !hiddenKey(row.featureKey, campaignPages, featured)) }));
  const keys = (KEYS[audience] as readonly string[]).filter((key) => !hiddenKey(key, campaignPages, featured)) as unknown as (typeof KEYS)[typeof audience];
  const recommended = recommendedPlanCode(plans);
  const columns: PlanColumn[] = plans.map((plan) => ({
    ...plan,
    recommended: plan.code === recommended,
    highlights: [...(feeLines[plan.code] ? [feeLines[plan.code]] : []), ...cardHighlights(plans, plans.indexOf(plan), keys, 3, wording)],
  }));
  return {
    plans: columns,
    rows: comparisonRows(columns, keys),
    source: "saved",
  };
}

function launchDefaults(audience: "creator" | "business", wording?: PlanLineWording): PlanMatrix {
  if (audience === "creator") {
    const catalog = new Map(BILLING_CATALOG.filter((plan) => plan.audience === "creator").map((plan) => [plan.creatorPlan, plan]));
    const plans = (["STARTER", "PLUS", "PRO"] as PlanCode[]).map((code) => {
      const paid = catalog.get(code);
      return {
        code,
        sku: code === "STARTER" ? "creator_starter" : paid?.sku ?? code,
        name: code === "STARTER" ? "Influencer Starter" : paid?.name ?? code,
        description:
          code === "STARTER" ? "Claim your Influencer Card and get discovered." : paid?.description ?? "",
        priceLabel: code === "STARTER" ? "Free" : paid?.priceLabel ?? "",
        amountCents: code === "STARTER" ? 0 : paid?.amountCents ?? 0,
        audience: "creator" as const,
        checkout: code !== "STARTER",
        features: asFeatures(limitsToFeatureRows(PLAN_ENTITLEMENTS[code])),
      };
    });
    return { ...decorate("creator", plans, false, wording), source: "launch-defaults" };
  }
  const catalog = new Map(BILLING_CATALOG.filter((plan) => plan.audience === "business").map((plan) => [plan.businessPlan, plan]));
  const plans = (["BUSINESS_FREE", "BUSINESS_PRO", "AGENCY"] as BusinessPlanCode[]).map((code) => {
    const paid = catalog.get(code);
    return {
      code,
      sku: paid?.sku ?? code,
      name: code === "BUSINESS_FREE" ? "Business Starter" : paid?.name ?? code,
      description:
        code === "BUSINESS_FREE"
          ? "Discover creators and start a shortlist."
          : paid?.description ?? "",
      priceLabel: code === "BUSINESS_FREE" ? "Free" : paid?.priceLabel ?? "",
      amountCents: code === "BUSINESS_FREE" ? 0 : paid?.amountCents ?? 0,
      audience: "business" as const,
      checkout: code !== "BUSINESS_FREE",
      features: asFeatures(businessLimitsToFeatureRows(BUSINESS_ENTITLEMENTS[code])),
    };
  });
  return { ...decorate("business", plans, false, wording), source: "launch-defaults" };
}

/** "8% collaboration fee" for each plan whose own fee rules charge one plain percent (admin wording). */
async function planFeeLines(codes: string[], audience: "creator" | "business"): Promise<Record<string, string>> {
  const [{ getFeeStore }, { getWording }, { planFeePercent, shownLine }, { renderWording }] = await Promise.all([
    import("@/lib/collaboration-fees"),
    import("@/lib/wording/store"),
    import("@/lib/fee-plans"),
    import("@/lib/wording/render"),
  ]);
  const [store, wording] = await Promise.all([getFeeStore(), getWording()]);
  const out: Record<string, string> = {};
  for (const code of codes) {
    const percent = planFeePercent(store.rules, code, audience);
    const line = percent ? shownLine(renderWording(wording["fees.planLine"] ?? "", { percent })) : "";
    if (line) out[code] = line;
  }
  return out;
}

export async function loadPlanMatrix(audience: "creator" | "business"): Promise<PlanMatrix> {
  const wording = await planLineWording().catch(() => undefined);
  try {
    const campaignPages = await campaignPagesOn().catch(() => false);
    const featured = await getFeaturedSettings().then((row) => row.enabled).catch(() => false);
    const saved = await prisma.entitlementPlan.findMany({
      where: { active: true, publicListing: true, audience },
      include: { features: true },
      orderBy: [{ sortOrder: "asc" }, { amountCents: "asc" }, { code: "asc" }],
    });
    if (!saved.length) return launchDefaults(audience, wording);
    const feeLines = await planFeeLines(saved.map((plan) => plan.code), audience).catch(() => ({}));
    return decorate(
      audience,
      saved.map((plan) => ({
        code: plan.code,
        sku: CHECKOUT_SKU[plan.code] ?? plan.code,
        name: plan.name,
        description: plan.description ?? "",
        priceLabel: plan.priceLabel || (plan.amountCents === 0 ? "Free" : ""),
        amountCents: plan.amountCents,
        audience,
        checkout: plan.amountCents > 0,
        features: asFeatures(plan.features),
      })),
      campaignPages,
      wording,
      featured,
      feeLines,
    );
  } catch (error) {
    console.error("plan matrix", error);
    return launchDefaults(audience, wording);
  }
}
