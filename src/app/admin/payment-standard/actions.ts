"use server";

import { revalidatePath } from "next/cache";
import { getAdminSession, hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { deleteTaxRule, replaceTaxConfiguration, retireTaxPolicies, saveTaxConfiguration } from "@/lib/payment-standard-store";
import { countryRulesToRetire, countrySaveBlockers, countryTaxMatrix, familyLabel, flagRuleConflicts, mapStoredPolicy, matchCatalogPlan, planCountryTaxBatch, planCountryTaxRule, storedFamily, type ChargeFamily, type CountryTaxEntry, type CountryTaxRule } from "@/lib/country-tax";
import { planTaxConfiguration, parseMoneyToCents, percentToStoredRate, type PreviewDecision } from "@/lib/tax-configuration";
import { accountsForSelection, loadTaxCatalog, planMatchKeys, previewConfiguredTax } from "@/lib/tax-settings";
import { BILLING_CATALOG } from "@/lib/billing";



function skuForPlanCode(code: string) {
  return BILLING_CATALOG.find((product) => product.creatorPlan === code || product.businessPlan === code)?.sku ?? "";
}

function taxForm(formData: FormData) {
  return {
    seriesName: String(formData.get("seriesName") ?? ""),
    appliesTo: String(formData.get("appliesTo") ?? ""),
    linkedIds: formData.getAll("linkedId").map((value) => String(value)),
    countryCode: String(formData.get("countryCode") ?? ""),
    regionCode: String(formData.get("regionCode") ?? ""),
    environment: String(formData.get("environment") ?? "sandbox"),
    providerCode: String(formData.get("providerCode") ?? ""),
    providerAccountId: String(formData.get("providerAccountId") ?? ""),
    calculationMethod: String(formData.get("calculationMethod") ?? ""),
    taxCategory: String(formData.get("taxCategory") ?? ""),
    priceDisplay: String(formData.get("priceDisplay") ?? "exclusive"),
    liableEntity: String(formData.get("liableEntity") ?? ""),
    registrationStatus: String(formData.get("registrationStatus") ?? "not_synced"),
    filingArrangement: String(formData.get("filingArrangement") ?? ""),
    ratePercent: String(formData.get("ratePercent") ?? ""),
    jurisdiction: String(formData.get("jurisdiction") ?? ""),
    effectiveFrom: String(formData.get("effectiveFrom") ?? ""),
    effectiveTo: String(formData.get("effectiveTo") ?? ""),
  };
}




const CUSTOMER_ROLE: Record<ChargeFamily, string> = {
  subscription: "subscriber",
  business_fee: "business",
  influencer_fee: "influencer",
  influencer_service: "services",
  other: "business",
  campaign_page: "subscriber",
  featured_placement: "influencer",
  mentorship: "influencer",
  others: "subscriber",
};

export async function actionSaveTaxConfiguration(formData: FormData): Promise<{ ok: true; id: string; summary?: string } | { ok: false; error: string }> {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "tax.edit")) {
    return { ok: false, error: "You do not have access to tax settings." };
  }
  if (String(formData.get("ruleModel") ?? "") === "country") {
    const catalog = await loadTaxCatalog();
    const policyId = String(formData.get("policyId") ?? "").trim();
    const mapped = catalog.records
      .filter((record) => record.status !== "replaced")
      .map((record) => mapStoredPolicy(record))
      .filter((rule): rule is CountryTaxRule => rule != null);
    const family = storedFamily(String(formData.get("family") ?? "")) || String(formData.get("family") ?? "");
    const plans = catalog.plans.map((plan) => ({ id: plan.id, name: plan.name, keys: planMatchKeys(plan) }));
    let chargeId = String(formData.get("chargeId") ?? "").trim();
    let chargeLabel = String(formData.get("chargeLabel") ?? "");
    if (family === "subscription") {
      const plan = matchCatalogPlan(plans, chargeId ? [chargeId] : []);
      if (plan) {
        chargeId = plan.id;
        chargeLabel = plan.name;
      } else {
        chargeId = "";
        chargeLabel = familyLabel("subscription");
      }
    }
    const planned = planCountryTaxRule({
      countryCode: String(formData.get("countryCode") ?? ""),
      family,
      chargeId,
      chargeLabel,
      method: String(formData.get("calculationMethod") ?? ""),
      ratePercent: String(formData.get("ratePercent") ?? ""),
      existing: countrySaveBlockers({ editingId: policyId, rules: mapped }),
      exceptId: policyId,
    });
    if (!planned.ok) return planned;
    const rule = planned.rule;
    const appliesTo = rule.family === "influencer_service" ? "influencer_services" : rule.family;
    const percent = rule.ratePercent == null ? null : percentToStoredRate(rule.ratePercent);
    const payload = {
      name: planned.summary,
      appliesTo,
      customerRole: CUSTOMER_ROLE[rule.family],
      linkedIds: rule.chargeId ? [rule.chargeId] : [],
      countryCode: rule.countryCode,
      regionCode: "",
      environment: "sandbox" as const,
      providerCode: "",
      providerAccountId: "",
      calculationMethod: rule.method,
      taxCategory: "",
      inclusive: false,
      liableEntity: "",
      registrationStatus: "not_synced",
      filingArrangement: "",
      filingOwner: "",
      rateBps: rule.method === "percentage" ? percent : null,
      jurisdiction: "",
      effectiveFrom: new Date(),
      effectiveTo: null,
      treatment: rule.ratePercent === 0 ? "exempt" : "taxable",
      status: "ready",
      planIds: rule.family === "subscription" && rule.chargeId ? [rule.chargeId] : [],
      feeRuleIds: rule.family === "business_fee" || rule.family === "influencer_fee" || rule.family === "other" ? (rule.chargeId ? [rule.chargeId] : []) : [],
      serviceIds: [] as string[],
      activate: true,
    };
    const editing = mapped.find((item) => item.id === policyId);
    const replaced = policyId ? await replaceTaxConfiguration(policyId, payload) : null;
    const saved = replaced ?? await saveTaxConfiguration(payload);
    const retireIds = countryRulesToRetire({
      keepId: saved.id,
      countryCode: rule.countryCode,
      family: rule.family,
      chargeIds: editing ? [rule.chargeId, editing.chargeId] : [rule.chargeId],
      rules: mapped,
    });
    await retireTaxPolicies(retireIds);
    await prisma.auditLog.create({
      data: {
        actor: session.email,
        action: "tax.rule_saved",
        objectType: "TaxPolicyVersion",
        objectId: saved.id,
        after: { summary: planned.summary, countryCode: rule.countryCode, family: rule.family, method: rule.method, ratePercent: rule.ratePercent },
      },
    }).catch(() => null);
    revalidatePath("/admin/payment-settings");
    revalidatePath("/admin/plans");
    return { ok: true, id: saved.id, summary: planned.summary };
  }
  const form = taxForm(formData);
  const intent = String(formData.get("intent") ?? "") === "activate" ? "activate" : "draft";
  const catalog = await loadTaxCatalog();
  const allowedIds = form.appliesTo === "subscription"
    ? catalog.plans.map((plan) => plan.id)
    : form.appliesTo === "influencer_services"
      ? catalog.services.map((service) => service.id)
      : catalog.feeRules.filter((rule) => rule.purpose === form.appliesTo).map((rule) => rule.id);
  const eligibleAccounts = accountsForSelection(catalog.accounts, form.providerCode, form.environment === "live" ? "live" : "sandbox");
  const planned = planTaxConfiguration({
    ...form,
    allowedIds,
    eligibleProviders: catalog.integrations.map((item) => item.id),
    eligibleAccountIds: eligibleAccounts.map((account) => account.id),
    intent,
  });
  if (!planned.ok) return planned;
  let activationPreview: PreviewDecision | null = null;
  const previewAmount = parseMoneyToCents(String(formData.get("previewAmount") ?? ""));
  if (intent === "activate") {
    activationPreview = await previewConfiguredTax({
      audience: "admin",
      phase: "calculate",
      method: planned.planned.calculationMethod,
      amountCents: previewAmount ?? 0,
      inclusive: planned.planned.inclusive,
      taxCategory: planned.planned.taxCategory,
      rateBps: planned.planned.rateBps,
      jurisdiction: planned.planned.jurisdiction,
      liableEntity: planned.planned.liableEntity,
      country: String(formData.get("previewCountry") ?? form.countryCode),
      region: String(formData.get("previewRegion") ?? form.regionCode),
      postalCode: String(formData.get("previewPostal") ?? ""),
      line1: "",
      city: "",
      requireStreet: false,
      subjectSelected: planned.planned.linkedIds.includes(String(formData.get("previewSubject") ?? "").trim()),
    });
    if (!activationPreview.ok || activationPreview.taxCents == null) {
      return { ok: false, error: activationPreview.correction || activationPreview.customerMessage };
    }
  }
  const selectedPlans = catalog.plans.filter((plan) => planned.planned.planIds.includes(plan.id));
  const linkedIds = planned.planned.appliesTo === "subscription"
    ? [...new Set(selectedPlans.flatMap((plan) => [plan.id, plan.code, skuForPlanCode(plan.code)].filter(Boolean)))]
    : planned.planned.linkedIds;
  const saved = await saveTaxConfiguration({
    ...planned.planned,
    linkedIds,
    planIds: selectedPlans.map((plan) => plan.id),
    activate: intent === "activate",
  });
  if (activationPreview) {
    await prisma.taxPreviewRun.create({
      data: {
        policyName: planned.planned.name,
        appliesTo: planned.planned.appliesTo,
        subjectId: planned.planned.linkedIds[0] ?? "",
        amountCents: previewAmount ?? 0,
        taxCents: activationPreview.taxCents,
        totalCents: activationPreview.totalCents,
        countryCode: String(formData.get("previewCountry") ?? ""),
        regionCode: String(formData.get("previewRegion") ?? ""),
        postalCode: String(formData.get("previewPostal") ?? ""),
        ok: true,
        reason: activationPreview.reason,
        correction: "",
        liableEntity: planned.planned.liableEntity,
      },
    }).catch(() => null);
  }
  revalidatePath("/admin/payment-settings");
  revalidatePath("/admin/plans");
  return { ok: true, id: saved.id };
}


/** Save one country's row of the tax table: each ticked product with its own rate. Unticked products lose their rule. */
export async function actionSaveCountryTaxRules(formData: FormData): Promise<{ ok: true; saved: number; removed: number; unchanged: number } | { ok: false; error: string }> {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "tax.edit")) {
    return { ok: false, error: "You do not have access to tax settings." };
  }
  let entries: CountryTaxEntry[] = [];
  try {
    const raw = JSON.parse(String(formData.get("entries") ?? "[]"));
    if (!Array.isArray(raw)) return { ok: false, error: "The tax rates could not be read." };
    entries = raw.map((item) => ({
      column: String(item?.column ?? ""),
      method: String(item?.method ?? ""),
      ratePercent: String(item?.ratePercent ?? ""),
    }));
  } catch {
    return { ok: false, error: "The tax rates could not be read." };
  }
  const countryCode = String(formData.get("countryCode") ?? "").trim().toUpperCase();
  const catalog = await loadTaxCatalog();
  const plans = catalog.plans.map((plan) => ({ id: plan.id, name: plan.name, keys: planMatchKeys(plan) }));
  const rules = catalog.records
    .filter((record) => record.status !== "replaced")
    .map((record) => {
      const rule = mapStoredPolicy(record);
      return rule ? { ...rule, linkedIds: record.linkedIds } : null;
    })
    .filter((rule): rule is CountryTaxRule & { linkedIds: string[] } => rule != null);
  const matrix = countryTaxMatrix({ rules: flagRuleConflicts(rules).map((rule, index) => ({ ...rule, linkedIds: rules[index].linkedIds })), plans, fees: catalog.feeRules });
  const row = matrix.rows.find((item) => item.countryCode === countryCode);
  const planned = planCountryTaxBatch({ countryCode, entries, row, plans, fees: catalog.feeRules });
  if (!planned.ok) return planned;
  let saved = 0;
  for (const item of planned.saves) {
    const data = new FormData();
    data.set("ruleModel", "country");
    data.set("policyId", item.policyId);
    data.set("countryCode", countryCode);
    data.set("family", item.family);
    data.set("chargeId", item.chargeId);
    data.set("chargeLabel", item.chargeLabel);
    data.set("calculationMethod", item.method);
    data.set("ratePercent", item.ratePercent);
    const result = await actionSaveTaxConfiguration(data);
    if (!result.ok) {
      revalidatePath("/admin/payment-settings");
      return { ok: false, error: `${item.chargeLabel}: ${result.error}${saved ? ` (${saved} saved before this)` : ""}` };
    }
    saved += 1;
  }
  let removed = 0;
  for (const id of planned.removes) {
    const result = await deleteTaxRule(id);
    if (!result.ok) continue;
    removed += 1;
    await prisma.auditLog.create({
      data: {
        actor: session.email,
        action: "tax.rule_deleted",
        objectType: "TaxPolicyVersion",
        objectId: id,
        before: { countryCode },
        after: { status: "replaced" },
      },
    }).catch(() => null);
  }
  revalidatePath("/admin/payment-settings");
  revalidatePath("/admin/plans");
  return { ok: true, saved, removed, unchanged: planned.unchanged };
}



