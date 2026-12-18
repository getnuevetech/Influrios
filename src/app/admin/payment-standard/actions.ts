"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAdminSession, hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { deleteTaxRule, replaceTaxConfiguration, retireTaxPolicies, saveRouteDraft, saveTaxConfiguration } from "@/lib/payment-standard-store";
import { countryRulesToRetire, countrySaveBlockers, countryTaxMatrix, familyLabel, flagRuleConflicts, mapStoredPolicy, matchCatalogPlan, planCountryTaxBatch, planCountryTaxRule, storedFamily, type ChargeFamily, type CountryTaxEntry, type CountryTaxRule } from "@/lib/country-tax";
import { planTaxConfiguration, parseMoneyToCents, parseTaxPercent, percentToStoredRate, type PreviewDecision } from "@/lib/tax-configuration";
import { accountsForSelection, countryRegions, loadTaxCatalog, planMatchKeys, previewConfiguredTax } from "@/lib/tax-settings";
import { requestStripeTaxRegistrations, stripeCredentials } from "@/lib/stripe-admin";
import { BILLING_CATALOG } from "@/lib/billing";

function gate(next: string) {
  return getAdminSession().then((session) => {
    if (!session || !hasPermission(session, "collab_finance.manage")) redirect(`/admin/login?next=${encodeURIComponent(next)}`);
    return session;
  });
}

export async function actionSaveRouteDraft(formData: FormData) {
  await gate("/admin/payment-settings?section=routes");
  const saved = await saveRouteDraft({
    countryCode: String(formData.get("countryCode") ?? ""),
    environment: String(formData.get("environment") ?? "") === "live" ? "live" : "sandbox",
    currency: String(formData.get("currency") ?? ""),
    providerCode: String(formData.get("providerCode") ?? "stripe"),
    allocatedFundsApproved: false,
    newCollectionsEnabled: false,
    releasesEnabled: formData.get("releasesEnabled") === "on",
    bankPayoutControl: formData.get("bankPayoutControl") === "on",
    evidence: String(formData.get("evidence") ?? ""),
  });
  revalidatePath("/admin/payment-settings");
  if (!saved.ok) redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(saved.error)}`);
  redirect(`/admin/payment-settings?section=routes&saved=route&route=${saved.id}&routeTab=overview`);
}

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

export async function actionSaveTaxPolicy() {
  await gate("/admin/payment-settings?section=tax");
  redirect("/admin/payment-settings?section=tax&error=" + encodeURIComponent("Open the tax configuration and save it from the setup steps."));
}

export async function actionLinkFeeTaxPolicy() {
  await gate("/admin/payment-settings?section=tax");
  redirect("/admin/payment-settings?section=tax&error=" + encodeURIComponent("Choose the fee rule in the tax setup scope step."));
}

export async function actionTaxRegions(countryCode: string) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "tax.edit")) return [];
  return countryRegions(countryCode);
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

export async function actionDeleteTaxRule(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "tax.edit")) {
    return { ok: false, error: "You do not have access to tax settings." };
  }
  const policyId = String(formData.get("policyId") ?? "").trim();
  if (!policyId) return { ok: false, error: "Choose a tax rule." };
  const catalog = await loadTaxCatalog();
  const record = catalog.records.find((row) => row.id === policyId && row.status !== "replaced");
  const mapped = record ? mapStoredPolicy(record) : null;
  if (!record || !mapped) return { ok: false, error: "That tax rule is no longer available." };
  const removed = await deleteTaxRule(policyId);
  if (!removed.ok) return removed;
  await prisma.auditLog.create({
    data: {
      actor: session.email,
      action: "tax.rule_deleted",
      objectType: "TaxPolicyVersion",
      objectId: policyId,
      before: {
        countryCode: mapped.countryCode,
        family: mapped.family,
        chargeId: mapped.chargeId,
        method: mapped.method,
        ratePercent: mapped.ratePercent,
      },
      after: { status: "replaced" },
    },
  }).catch(() => null);
  revalidatePath("/admin/payment-settings");
  revalidatePath("/admin/plans");
  return { ok: true };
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

export async function actionPreviewTaxConfiguration(formData: FormData) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "tax.edit")) {
    return { ok: false as const, error: "You do not have access to tax settings." };
  }
  const form = taxForm(formData);
  const amountCents = parseMoneyToCents(String(formData.get("previewAmount") ?? ""));
  const percent = parseTaxPercent(form.ratePercent);
  const decision = await previewConfiguredTax({
    audience: "admin",
    phase: "calculate",
    method: form.calculationMethod,
    amountCents: amountCents ?? 0,
    inclusive: form.priceDisplay === "inclusive",
    taxCategory: form.taxCategory,
    rateBps: form.calculationMethod === "manual" && percent != null ? percentToStoredRate(percent) : null,
    jurisdiction: form.jurisdiction,
    liableEntity: form.liableEntity,
    country: String(formData.get("previewCountry") ?? ""),
    region: String(formData.get("previewRegion") ?? ""),
    postalCode: String(formData.get("previewPostal") ?? ""),
    line1: "",
    city: "",
    requireStreet: false,
    subjectSelected: form.linkedIds.includes(String(formData.get("previewSubject") ?? "").trim()),
  });
  await prisma.taxPreviewRun.create({
    data: {
      policyName: form.seriesName,
      appliesTo: form.appliesTo,
      subjectId: form.linkedIds[0] ?? "",
      amountCents: amountCents ?? 0,
      taxCents: decision.kind === "calculated" ? decision.taxCents : null,
      totalCents: decision.kind === "calculated" ? decision.totalCents : null,
      countryCode: String(formData.get("previewCountry") ?? ""),
      regionCode: String(formData.get("previewRegion") ?? ""),
      postalCode: String(formData.get("previewPostal") ?? ""),
      ok: decision.ok,
      reason: decision.reason,
      correction: decision.correction,
      liableEntity: form.liableEntity,
    },
  }).catch(() => null);
  revalidatePath("/admin/payment-settings");
  return decision;
}

export async function actionSyncTaxRegistration(formData: FormData) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "tax.edit")) return { status: "unavailable" as const };
  const id = String(formData.get("policyId") ?? "").trim();
  const creds = await stripeCredentials();
  const status = creds.ok ? await requestStripeTaxRegistrations(creds.secret) : "unavailable";
  if (id && !id.startsWith("missing:")) {
    await prisma.taxPolicyVersion.update({ where: { id }, data: { registrationStatus: status } }).catch(() => null);
  }
  revalidatePath("/admin/payment-settings");
  return { status };
}

export async function actionSavePlanTax(formData: FormData) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "plans.edit")) redirect("/admin/login?next=/admin/plans");
  const id = String(formData.get("planId") ?? "").trim();
  const taxBehavior = String(formData.get("taxBehavior") ?? "").trim();
  if (taxBehavior && taxBehavior !== "exclusive" && taxBehavior !== "inclusive") {
    redirect("/admin/plans?error=" + encodeURIComponent("Tax behaviour is exclusive, inclusive, or left unset."));
  }
  await prisma.entitlementPlan.update({
    where: { id },
    data: {
      taxCode: String(formData.get("taxCode") ?? "").trim(),
      taxBehavior,
      taxPolicyId: String(formData.get("taxPolicyId") ?? "").trim(),
    },
  });
  revalidatePath("/admin/plans");
  redirect("/admin/plans?saved=tax");
}
