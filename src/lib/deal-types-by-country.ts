/**
 * Which deal types each Live country offers (Pricing & policies). Standard deal types are on in every Live country.
 * Managed introduction and managed campaign are per-country switches and only work when a fee rule covers them in
 * that country; a country is Live only when its legal review is Approved, so legal is already settled here.
 */
import { prisma } from "@/lib/db";
import { SERVICE_LEVELS, SERVICE_LEVEL_LABELS, type ServiceLevel } from "@/lib/collaboration-fees";

export const MANAGED_LEVELS = ["managed_intro", "managed_campaign"] as const;
export type ManagedLevel = (typeof MANAGED_LEVELS)[number];

export type DealTypeCell = { level: ServiceLevel; label: string; on: boolean; switchable: boolean; feeRule: boolean; note: string };
export type DealTypeRow = { code: string; label: string; cells: DealTypeCell[] };

type RuleLite = { active: boolean; jurisdiction: string; serviceLevel: string };

/** A fee rule covers this level in this country (its own or one for every country, for this level or any). */
export function feeRuleCovers(rules: RuleLite[], code: string, level: string) {
  return rules.some((rule) => rule.active && (rule.jurisdiction === "*" || rule.jurisdiction.toUpperCase() === code) && (rule.serviceLevel === "*" || rule.serviceLevel === level));
}

export function dealTypeCells(input: { code: string; managedIntroductionEnabled: boolean; managedNegotiationEnabled: boolean; rules: RuleLite[] }): DealTypeCell[] {
  return SERVICE_LEVELS.map((level) => {
    const feeRule = feeRuleCovers(input.rules, input.code, level);
    if (level === "managed_intro" || level === "managed_campaign") {
      const switched = level === "managed_intro" ? input.managedIntroductionEnabled : input.managedNegotiationEnabled;
      const on = switched && feeRule;
      const note = !switched ? "Off" : feeRule ? "On" : "Switched on, but no fee rule covers it: off until one does";
      return { level, label: SERVICE_LEVEL_LABELS[level], on, switchable: true, feeRule, note };
    }
    return { level, label: SERVICE_LEVEL_LABELS[level], on: true, switchable: false, feeRule, note: feeRule ? "On" : "On, no fee charged (no fee rule)" };
  });
}

export async function dealTypesByCountry(liveCodes: Set<string>): Promise<DealTypeRow[]> {
  const [jurisdictions, rules] = await Promise.all([
    prisma.collaborationJurisdiction.findMany({ orderBy: { code: "asc" } }),
    prisma.collaborationFeeRule.findMany({ select: { active: true, jurisdiction: true, serviceLevel: true } }),
  ]);
  return jurisdictions
    .filter((row) => liveCodes.has(row.code))
    .map((row) => ({
      code: row.code,
      label: row.label,
      cells: dealTypeCells({ code: row.code, managedIntroductionEnabled: row.managedIntroductionEnabled, managedNegotiationEnabled: row.managedNegotiationEnabled, rules }),
    }));
}

/** Save the managed deal type switches for the Live countries shown on the grid. */
export async function saveManagedDealTypes(input: { values: Map<string, { managedIntro: boolean; managedCampaign: boolean }>; actor: string }) {
  const changed: string[] = [];
  for (const [code, value] of input.values) {
    const row = await prisma.collaborationJurisdiction.findUnique({ where: { code } });
    if (!row) continue;
    if (row.managedIntroductionEnabled === value.managedIntro && row.managedNegotiationEnabled === value.managedCampaign) continue;
    await prisma.collaborationJurisdiction.update({ where: { code }, data: { managedIntroductionEnabled: value.managedIntro, managedNegotiationEnabled: value.managedCampaign } });
    await prisma.auditLog.create({
      data: {
        actor: input.actor,
        action: "deal_types.saved",
        objectType: "CollaborationJurisdiction",
        objectId: code,
        before: { managedIntro: row.managedIntroductionEnabled, managedCampaign: row.managedNegotiationEnabled },
        after: { managedIntro: value.managedIntro, managedCampaign: value.managedCampaign },
      },
    });
    changed.push(code);
  }
  return changed;
}
