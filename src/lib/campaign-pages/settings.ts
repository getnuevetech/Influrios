import { prisma } from "@/lib/db";
import { updatePlanFeature } from "@/lib/entitlements-db";
import {
  CAMPAIGN_PAGE_DEFAULTS,
  campaignPlanKeys,
  parseCampaignSettings,
  type CampaignPageSettingsValues,
  type CampaignPlanValues,
} from "@/lib/campaign-pages/rules";
import { parseCampaignMessages, storedCampaignMessages, type CampaignMessages } from "@/lib/campaign-pages/messages";

/** The admin settings. A missing table or row reads as the defaults, so the feature stays off. */
export async function getCampaignPageSettings(): Promise<CampaignPageSettingsValues & { updatedBy: string; updatedAt: Date | null }> {
  const row = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } }).catch(() => null);
  if (!row) return { ...CAMPAIGN_PAGE_DEFAULTS, updatedBy: "", updatedAt: null };
  return { ...parseCampaignSettings(row as unknown as Record<string, unknown>), updatedBy: row.updatedBy, updatedAt: row.updatedAt };
}

/** The admin wording for messages that show admin numbers. Anything not set reads as the default wording. */
export async function getCampaignPageMessages(): Promise<CampaignMessages> {
  const row = await prisma.campaignPageSettings.findUnique({ where: { id: "default" }, select: { messages: true } }).catch(() => null);
  return parseCampaignMessages(row?.messages);
}

/** Save the wording. Only wording that differs from the default is stored. */
export async function saveCampaignPageMessages(messages: CampaignMessages, actor: string) {
  const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" }, select: { messages: true } }).catch(() => null);
  const stored = storedCampaignMessages(messages);
  await prisma.campaignPageSettings.upsert({
    where: { id: "default" },
    create: { id: "default", messages: stored, updatedBy: actor },
    update: { messages: stored, updatedBy: actor },
  });
  await prisma.auditLog
    .create({
      data: {
        actor,
        action: "campaign_pages.messages",
        objectType: "CampaignPageSettings",
        objectId: "default",
        before: before ? JSON.parse(JSON.stringify(before.messages ?? {})) : undefined,
        after: JSON.parse(JSON.stringify(stored)),
      },
    })
    .catch(() => undefined);
}

/** The master switch. Every Campaign Pages action and listing checks this first. */
export async function campaignPagesOn(): Promise<boolean> {
  return (await getCampaignPageSettings()).enabled;
}

export async function saveCampaignPageSettings(input: Record<string, unknown>, actor: string) {
  const before = await prisma.campaignPageSettings.findUnique({ where: { id: "default" } }).catch(() => null);
  const values = parseCampaignSettings(input);
  const row = await prisma.campaignPageSettings.upsert({
    where: { id: "default" },
    create: { id: "default", ...values, updatedBy: actor },
    update: { ...values, updatedBy: actor },
  });
  await prisma.auditLog
    .create({
      data: {
        actor,
        action: "campaign_pages.settings",
        objectType: "CampaignPageSettings",
        objectId: "default",
        before: before ? JSON.parse(JSON.stringify(before)) : undefined,
        after: JSON.parse(JSON.stringify(row)),
      },
    })
    .catch(() => undefined);
  return values;
}

export type CampaignPlanRow = {
  code: string;
  name: string;
  audience: "creator" | "business";
  active: boolean;
  publicListing: boolean;
  values: CampaignPlanValues;
};

/** Every plan of both audiences with its Campaign Pages values, for the plans-and-prices table. */
export async function listCampaignPlanRows(): Promise<CampaignPlanRow[]> {
  const plans = await prisma.entitlementPlan.findMany({
    include: { features: { where: { featureKey: { contains: ".campaign_pages." } } } },
    orderBy: [{ audience: "desc" }, { sortOrder: "asc" }, { amountCents: "asc" }, { code: "asc" }],
  });
  return plans.map((plan) => {
    const audience = plan.audience === "business" ? "business" : "creator";
    const keys = campaignPlanKeys(audience);
    const row = (key: string) => plan.features.find((feature) => feature.featureKey === key);
    const int = (key: string) => {
      const value = row(key)?.limitInt;
      return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
    };
    return {
      code: plan.code,
      name: plan.name,
      audience,
      active: plan.active,
      publicListing: plan.publicListing,
      values: {
        enabled: Boolean(row(keys.enabled)?.enabled),
        max: int(keys.max),
        aiCopy: int(keys.aiCopy),
        aiImages: int(keys.aiImages),
      },
    };
  });
}

/** Save one plan's row. Each value goes through the same plan editor as Edit Plan, with its audit entry. */
export async function saveCampaignPlanRow(input: { actor: string; planCode: string; audience: "creator" | "business"; values: CampaignPlanValues }) {
  const keys = campaignPlanKeys(input.audience);
  const plan = await prisma.entitlementPlan.findUnique({
    where: { code: input.planCode },
    select: { audience: true, features: { where: { featureKey: { contains: ".campaign_pages." } } } },
  });
  if (!plan) throw new Error("Plan not found.");
  if ((plan.audience === "business" ? "business" : "creator") !== input.audience) throw new Error("That plan belongs to the other audience.");
  const writes: Array<{ featureKey: string; enabled: boolean; limitInt: number | null }> = [
    { featureKey: keys.enabled, enabled: input.values.enabled, limitInt: null },
    { featureKey: keys.max, enabled: true, limitInt: input.values.max },
    { featureKey: keys.aiCopy, enabled: true, limitInt: input.values.aiCopy },
    { featureKey: keys.aiImages, enabled: true, limitInt: input.values.aiImages },
  ];
  for (const write of writes) {
    const current = plan.features.find((feature) => feature.featureKey === write.featureKey);
    // Unchanged values are not written again, so the audit log shows only real changes.
    if (current && current.enabled === write.enabled && (current.limitInt ?? null) === write.limitInt) continue;
    await updatePlanFeature({ actor: input.actor, planCode: input.planCode, valueText: null, ...write });
  }
}
