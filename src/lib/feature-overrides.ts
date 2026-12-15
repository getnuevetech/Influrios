/**
 * Feature overrides: one plan row changed for one account, one country or one plan, without a new plan.
 * The plan engine applies them on top of the saved plan (account and country overrides only reach the
 * influencer or business they describe). Admins manage them in Admin > Subscriptions > Feature overrides.
 */
import { prisma } from "@/lib/db";
import { BUSINESS_FEATURE_KEYS } from "@/lib/business-entitlements";
import { EDITABLE_FEATURE_KEYS, PLAN_LIMIT_MAX, normalizePlanCode } from "@/lib/entitlements";
import { invalidateEntitlementCache } from "@/lib/entitlements-db";
import { PLAN_FEATURE_META } from "@/lib/plan-presentation";

export type OverrideScope = "account" | "country" | "plan";

export type FeatureOverrideRow = {
  id: string;
  scope: OverrideScope;
  target: string;
  featureKey: string;
  featureLabel: string;
  value: string;
  note: string;
  active: boolean;
  updatedAt: Date;
};

/** Keys an override may change: every row offered on influencer or business plans. */
export const OVERRIDE_FEATURE_KEYS: readonly string[] = [...EDITABLE_FEATURE_KEYS, ...BUSINESS_FEATURE_KEYS];

type ParsedValue = { enabled: boolean | null; limitInt: number | null; valueText: string | null };

/** Read the typed value for a key: on/off, a whole number, or one of the row's options. */
export function parseOverrideValue(featureKey: string, raw: string): { ok: true; value: ParsedValue } | { ok: false; error: string } {
  const meta = PLAN_FEATURE_META[featureKey];
  if (!meta || !OVERRIDE_FEATURE_KEYS.includes(featureKey)) return { ok: false, error: "Choose a plan feature." };
  const text = raw.trim().toLowerCase();
  if (meta.kind === "bool") {
    if (["on", "true", "yes", "1"].includes(text)) return { ok: true, value: { enabled: true, limitInt: null, valueText: null } };
    if (["off", "false", "no", "0"].includes(text)) return { ok: true, value: { enabled: false, limitInt: null, valueText: null } };
    return { ok: false, error: `${meta.label} takes On or Off.` };
  }
  if (meta.kind === "int") {
    if (!/^\d+$/.test(text)) return { ok: false, error: `${meta.label} takes a whole number from 0 to ${PLAN_LIMIT_MAX.toLocaleString("en-US")}.` };
    const limit = Number(text);
    if (limit > PLAN_LIMIT_MAX) return { ok: false, error: `${meta.label} takes a whole number from 0 to ${PLAN_LIMIT_MAX.toLocaleString("en-US")}.` };
    return { ok: true, value: { enabled: true, limitInt: limit, valueText: null } };
  }
  const options = meta.options ?? [];
  if (!options.includes(text)) return { ok: false, error: `${meta.label} takes one of: ${options.join(", ")}.` };
  return { ok: true, value: { enabled: true, limitInt: null, valueText: text } };
}

function displayValue(row: { enabled: boolean | null; limitInt: number | null; valueText: string | null }, featureKey: string) {
  const kind = PLAN_FEATURE_META[featureKey]?.kind;
  if (kind === "bool") return row.enabled ? "On" : "Off";
  if (kind === "int") return String(row.limitInt ?? 0);
  return row.valueText ?? "";
}

export async function listFeatureOverrides(): Promise<FeatureOverrideRow[]> {
  const rows = await prisma.entitlementOverride.findMany({ orderBy: [{ active: "desc" }, { updatedAt: "desc" }] });
  const userIds = rows.map((row) => row.subjectId).filter((id): id is string => Boolean(id));
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } })
    : [];
  const emailById = new Map(users.map((user) => [user.id, user.email]));
  return rows.map((row) => {
    const scope: OverrideScope = row.subjectId ? "account" : row.countryCode ? "country" : "plan";
    const target =
      scope === "account"
        ? emailById.get(row.subjectId ?? "") ?? "(account removed)"
        : scope === "country"
          ? row.countryCode ?? ""
          : row.planCode ?? "";
    return {
      id: row.id,
      scope,
      target: row.planCode && scope !== "plan" ? `${target} on ${row.planCode}` : target,
      featureKey: row.featureKey,
      featureLabel: PLAN_FEATURE_META[row.featureKey]?.label ?? row.featureKey,
      value: displayValue(row, row.featureKey),
      note: row.note ?? "",
      active: row.active,
      updatedAt: row.updatedAt,
    };
  });
}

/** Add an override. An account is named by its sign-in email; a country by its two-letter code. */
export async function createFeatureOverride(input: {
  actor: string;
  scope: OverrideScope;
  target: string;
  featureKey: string;
  value: string;
  /** Optional: limit an account or country override to one plan. */
  planCode?: string;
  note?: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const parsed = parseOverrideValue(input.featureKey, input.value);
  if (!parsed.ok) return parsed;
  const target = input.target.trim();
  let subjectId: string | null = null;
  let countryCode: string | null = null;
  let planCode: string | null = input.planCode?.trim() ? normalizePlanCode(input.planCode) : null;
  if (input.planCode?.trim() && !planCode) return { ok: false, error: "That plan code is not valid." };
  if (input.scope === "account") {
    const user = await prisma.user.findUnique({ where: { email: target.toLowerCase() }, select: { id: true } });
    if (!user) return { ok: false, error: "No account uses that email." };
    subjectId = user.id;
  } else if (input.scope === "country") {
    const code = target.toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return { ok: false, error: "Enter a two-letter country code, such as US or NG." };
    countryCode = code;
  } else {
    planCode = normalizePlanCode(target);
    if (!planCode) return { ok: false, error: "Enter a plan code, such as PLUS." };
  }
  if (planCode && !(await prisma.entitlementPlan.findUnique({ where: { code: planCode }, select: { id: true } }))) {
    return { ok: false, error: "No plan uses that code." };
  }
  const row = await prisma.entitlementOverride.create({
    data: {
      featureKey: input.featureKey,
      subjectId,
      countryCode,
      planCode,
      ...parsed.value,
      note: input.note?.trim().slice(0, 300) || null,
      active: true,
    },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor,
      action: "entitlement.override.create",
      objectType: "EntitlementOverride",
      objectId: row.id,
      after: JSON.parse(JSON.stringify(row)),
    },
  });
  invalidateEntitlementCache();
  return { ok: true, id: row.id };
}

/** Pause, resume or delete an override. Each change is written to the audit log. */
export async function changeFeatureOverride(input: { actor: string; id: string; action: "pause" | "resume" | "delete" }) {
  const before = await prisma.entitlementOverride.findUnique({ where: { id: input.id } });
  if (!before) return { ok: false as const, error: "That override no longer exists." };
  if (input.action === "delete") {
    await prisma.entitlementOverride.delete({ where: { id: input.id } });
  } else {
    await prisma.entitlementOverride.update({ where: { id: input.id }, data: { active: input.action === "resume" } });
  }
  await prisma.auditLog.create({
    data: {
      actor: input.actor,
      action: `entitlement.override.${input.action}`,
      objectType: "EntitlementOverride",
      objectId: input.id,
      before: JSON.parse(JSON.stringify(before)),
    },
  });
  invalidateEntitlementCache();
  return { ok: true as const };
}
