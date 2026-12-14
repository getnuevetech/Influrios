"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { listAnnualOffers, savePlanAnnualOffer, validatePlanAnnualOffer } from "@/lib/billing";
import { annualOfferKey, centsFromMonthlyDollarInput, parseAnnualOfferInput } from "@/lib/billing-interval";
import { BUSINESS_FEATURE_KEYS } from "@/lib/business-entitlements";
import { EDITABLE_FEATURE_KEYS, normalizePlanCode } from "@/lib/entitlements";
import {
  createEntitlementPlan,
  deleteEntitlementPlan,
  listPlanCatalog,
  listPlanFeatures,
  updateEntitlementPlanMeta,
  updatePlanFeature,
} from "@/lib/entitlements-db";
import { changedPlanFeatures, parsePlanFeatureForm } from "@/lib/plan-feature-form";

function plansRedirect(formData: FormData | undefined, key: "saved" | "error", value: string) {
  const params = new URLSearchParams();
  params.set(key, value);
  const returned = String(formData?.get("returnAudience") ?? "");
  const chosen = String(formData?.get("audience") ?? "");
  const audience = returned === "creator" || returned === "business" ? returned : chosen;
  const country = String(formData?.get("returnCountry") ?? "").trim().toUpperCase();
  if (audience === "creator" || audience === "business") params.set("audience", audience);
  if (/^[A-Z]{2}$/.test(country)) params.set("country", country);
  return `/admin/plans?${params.toString()}`;
}

function fail(error: unknown, formData?: FormData) {
  const message = error instanceof Error ? error.message : "Could not save";
  redirect(plansRedirect(formData, "error", message));
}

function revalidatePlanPrices() {
  revalidatePath("/admin/plans");
  revalidatePath("/admin/billing");
  revalidatePath("/pricing");
  revalidatePath("/billing");
  revalidatePath("/business/plans");
  revalidatePath("/business/billing");
  revalidatePath("/card");
}

/**
 * Admin enters the Influrios monthly and yearly prices only. The matching Stripe prices are created or
 * reused automatically (stripe-plan-prices.ts); nobody pastes Stripe price ids.
 */
async function planPriceInput(formData: FormData, code: string) {
  const monthly = centsFromMonthlyDollarInput(String(formData.get("monthlyPrice") ?? ""));
  if (!monthly.ok) throw new Error(monthly.error);
  const annualAmount = String(formData.get("annualPrice") ?? "").trim();
  const annual = annualAmount ? parseAnnualOfferInput({ amount: annualAmount, priceId: "" }) : { ok: true as const, offer: null };
  if (!annual.ok) throw new Error(annual.error);
  const annualCents = annual.offer?.amountCents ?? null;
  const { syncPlanStripePrices } = await import("@/lib/stripe-plan-prices");
  const synced = await syncPlanStripePrices({
    code: normalizePlanCode(code) || code,
    name: String(formData.get("name") ?? "") || code,
    description: String(formData.get("description") ?? ""),
    monthlyCents: monthly.cents,
    annualCents,
  });
  if (!synced.ok) throw new Error(synced.error);
  return {
    amountCents: monthly.cents,
    annualAmount,
    annualPriceId: synced.annualPriceId,
    stripePriceId: synced.monthlyPriceId,
  };
}

export async function actionCreatePlan(formData: FormData) {
  const session = await requireAdminAction("plans.edit");
  const audience = String(formData.get("audience") ?? "") === "business" ? "business" : "creator";
  const code = String(formData.get("code") ?? "");
  try {
    const prices = await planPriceInput(formData, code);
    await validatePlanAnnualOffer({
      planCode: code,
      amount: prices.annualAmount,
      priceId: prices.annualPriceId,
      monthlyPriceId: prices.stripePriceId,
    });
    await createEntitlementPlan({
      actor: session.email,
      code,
      name: String(formData.get("name") ?? ""),
      audience,
      description: String(formData.get("description") ?? ""),
      amountCents: prices.amountCents,
      priceLabel: String(formData.get("priceLabel") ?? ""),
      stripePriceId: prices.stripePriceId,
      publicListing: formData.get("publicListing") === "1",
      copyFrom: String(formData.get("copyFrom") ?? ""),
    });
    await savePlanAnnualOffer({
      planCode: code,
      amount: prices.annualAmount,
      priceId: prices.annualPriceId,
      monthlyPriceId: prices.stripePriceId,
    });
  } catch (error) {
    fail(error, formData);
  }
  revalidatePlanPrices();
  redirect(plansRedirect(formData, "saved", "1"));
}

export type SavePlanResult = { ok: true } | { ok: false; message: string; errors: Record<string, string> };

/**
 * One Save for the whole Edit Plan dialog: name, prices, visibility and every feature. Every field is
 * validated first and nothing is written while any field has an error. Plan details are written (and
 * Stripe prices synced) only when they changed, and each feature row only when its value changed, so
 * the stored rows match what the old per-feature Save buttons wrote.
 */
export async function actionSavePlan(formData: FormData): Promise<SavePlanResult> {
  const session = await requireAdminAction("plans.edit");
  const code = normalizePlanCode(String(formData.get("code") ?? ""));
  const [catalog, savedFeatures, annualOffers] = await Promise.all([listPlanCatalog(), listPlanFeatures(), listAnnualOffers()]);
  const plan = catalog.find((item) => item.code === code);
  if (!code || !plan) return { ok: false, message: "Plan not found. Reload the page and try again.", errors: {} };

  const errors: Record<string, string> = {};
  const name = String(formData.get("name") ?? "").trim();
  if (!name) errors.name = "A plan name is required.";
  const monthly = centsFromMonthlyDollarInput(String(formData.get("monthlyPrice") ?? ""));
  if (!monthly.ok) errors.monthlyPrice = monthly.error;
  const annualAmount = String(formData.get("annualPrice") ?? "").trim();
  const annual = annualAmount ? parseAnnualOfferInput({ amount: annualAmount, priceId: "" }) : { ok: true as const, offer: null };
  if (!annual.ok) errors.annualPrice = annual.error;
  const keys = plan.audience === "business" ? BUSINESS_FEATURE_KEYS : EDITABLE_FEATURE_KEYS;
  const features = parsePlanFeatureForm(formData, keys);
  Object.assign(errors, features.errors);
  if (Object.keys(errors).length > 0) {
    return { ok: false, message: "Fix the highlighted fields. Nothing was saved.", errors };
  }

  const description = String(formData.get("description") ?? "").trim();
  const priceLabel = String(formData.get("priceLabel") ?? "").trim();
  const publicListing = formData.get("publicListing") === "1";
  const active = formData.get("active") === "1";
  const storedAnnual = annualOffers[annualOfferKey(plan.code)];
  const storedAnnualCents = storedAnnual && storedAnnual.amountCents > 0 ? storedAnnual.amountCents : null;
  const metaChanged =
    name !== plan.name ||
    description !== plan.description ||
    priceLabel !== plan.priceLabel ||
    publicListing !== plan.publicListing ||
    active !== plan.active ||
    (monthly.ok && monthly.cents !== plan.amountCents) ||
    (annual.ok && (annual.offer?.amountCents ?? null) !== storedAnnualCents);

  try {
    if (metaChanged) {
      const prices = await planPriceInput(formData, code);
      await validatePlanAnnualOffer({
        planCode: code,
        amount: prices.annualAmount,
        priceId: prices.annualPriceId,
        monthlyPriceId: prices.stripePriceId,
      });
      await updateEntitlementPlanMeta({
        actor: session.email,
        code,
        name,
        description,
        amountCents: prices.amountCents,
        priceLabel,
        stripePriceId: prices.stripePriceId,
        publicListing,
        active,
      });
      await savePlanAnnualOffer({
        planCode: code,
        amount: prices.annualAmount,
        priceId: prices.annualPriceId,
        monthlyPriceId: prices.stripePriceId,
      });
    }
    const saved = savedFeatures.filter((row) => row.planCode === plan.code);
    for (const value of changedPlanFeatures(features.values, saved)) {
      await updatePlanFeature({ actor: session.email, planCode: code, ...value });
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not save", errors: {} };
  }
  revalidatePlanPrices();
  return { ok: true };
}

export async function actionDeletePlan(formData: FormData) {
  const session = await requireAdminAction("plans.edit");
  try {
    await deleteEntitlementPlan({ actor: session.email, code: String(formData.get("code") ?? "") });
  } catch (error) {
    fail(error, formData);
  }
  redirect(plansRedirect(formData, "saved", "1"));
}
