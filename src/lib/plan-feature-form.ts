import { PLAN_LIMIT_MAX, PRICE_CENTS_MAX, isPriceFeatureKey } from "@/lib/entitlements";
import { PLAN_FEATURE_META, type PlanFeatureValue } from "@/lib/plan-presentation";

/**
 * The admin Edit Plan dialog saves the plan and every feature with one Save. On/off features are
 * checkboxes, numbers and levels are inputs, all in the same form. This module reads that form,
 * validates every field together and works out which rows really changed, so a save writes the
 * same rows the old per-feature Save buttons wrote and nothing else.
 */

/** Form field name for one feature. With a plan code, the field of that plan's cell in the features table. */
export function planFeatureField(key: string, planCode?: string) {
  return planCode ? `plan:${planCode}:feature:${key}` : `feature:${key}`;
}

export type FeatureFormValue = {
  featureKey: string;
  enabled: boolean;
  limitInt: number | null;
  valueText: string | null;
};

export type FieldErrors = Record<string, string>;

type FormLike = { get(name: string): FormDataEntryValue | null };

export function featureLimitMax(key: string) {
  return isPriceFeatureKey(key) ? PRICE_CENTS_MAX : PLAN_LIMIT_MAX;
}

/** Read and validate every feature of a plan. Errors are keyed by the feature's field name. */
export function parsePlanFeatureForm(form: FormLike, keys: readonly string[], planCode?: string) {
  const values: FeatureFormValue[] = [];
  const errors: FieldErrors = {};
  for (const key of keys) {
    const meta = PLAN_FEATURE_META[key];
    if (!meta) continue;
    const field = planFeatureField(key, planCode);
    const raw = form.get(field);
    if (meta.kind === "bool") {
      values.push({ featureKey: key, enabled: raw === "1" || raw === "on" || raw === "true", limitInt: null, valueText: null });
      continue;
    }
    const text = String(raw ?? "").trim();
    if (meta.kind === "int") {
      const max = featureLimitMax(key);
      if (!text) {
        errors[field] = "Enter a number. Use 0 for none.";
        continue;
      }
      if (!/^\d+$/.test(text)) {
        errors[field] = "Enter a whole number, 0 or more.";
        continue;
      }
      const limit = Number(text);
      if (limit > max) {
        errors[field] = `Enter a number from 0 to ${max.toLocaleString("en-US")}.`;
        continue;
      }
      values.push({ featureKey: key, enabled: true, limitInt: limit, valueText: null });
      continue;
    }
    if (!meta.options?.includes(text)) {
      errors[field] = `Choose one of: ${(meta.options ?? []).join(", ")}.`;
      continue;
    }
    values.push({ featureKey: key, enabled: true, limitInt: null, valueText: text });
  }
  return { values, errors };
}

/** What the dialog shows for a feature with no saved row. Leaving it as shown writes nothing. */
export function featureDefault(key: string): FeatureFormValue {
  const meta = PLAN_FEATURE_META[key];
  if (meta?.kind === "int") return { featureKey: key, enabled: true, limitInt: 0, valueText: null };
  if (meta?.kind === "text") return { featureKey: key, enabled: true, limitInt: null, valueText: meta.options?.[0] ?? "" };
  return { featureKey: key, enabled: false, limitInt: null, valueText: null };
}

function sameValue(kind: string | undefined, a: FeatureFormValue, b: PlanFeatureValue | FeatureFormValue) {
  if (kind === "int") return (b.limitInt ?? 0) === a.limitInt;
  if (kind === "text") return (b.valueText ?? PLAN_FEATURE_META[a.featureKey]?.options?.[0] ?? "") === a.valueText;
  return Boolean(b.enabled) === a.enabled;
}

/** Only the features whose value differs from the saved row (or, with no row, from what was shown). */
export function changedPlanFeatures(values: FeatureFormValue[], saved: PlanFeatureValue[]) {
  return values.filter((value) => {
    const kind = PLAN_FEATURE_META[value.featureKey]?.kind;
    const row = saved.find((item) => item.featureKey === value.featureKey);
    return !sameValue(kind, value, row ?? featureDefault(value.featureKey));
  });
}

/** Campaign Pages keys get their own section in the dialog. */
export function planFeatureGroup(key: string): "campaign_pages" | "features" {
  return key.includes(".campaign_pages.") ? "campaign_pages" : "features";
}
