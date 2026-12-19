"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { setProductSwitch } from "@/lib/product-switches";
import { probeStripeSandbox } from "@/lib/stripe-admin";

export async function actionCheckStripeSandbox() {
  await requireAdminAction("billing.edit");
  const result = await probeStripeSandbox();
  if (!result.ok) redirect(`/admin/payment-settings?section=providers&stripeBillingError=${encodeURIComponent(result.error)}#stripe-billing`);
  revalidatePath("/admin/payment-settings");
  revalidatePath("/billing");
  redirect("/admin/payment-settings?section=providers&stripeBilling=sandbox#stripe-billing");
}

/** The Stripe customer portal switch, on Providers → Stripe billing. Paid mentorship is on Plans → Mentorship. */
export async function actionSaveBillingSwitches(formData: FormData) {
  await requireAdminAction("billing.edit");
  await setProductSwitch("customer_portal", formData.get("customer_portal") === "on");
  revalidatePath("/admin/payment-settings");
  revalidatePath("/billing");
  redirect("/admin/payment-settings?section=providers&stripeBilling=switches#stripe-billing");
}

export async function actionPauseAnnualCode(formData: FormData) {
  await requireAdminAction("discounts.manage");
  const { actionPauseDiscountCode } = await import("@/app/admin/payment-settings/discount-actions");
  const result = await actionPauseDiscountCode(formData);
  if ("error" in result && result.error) redirect(`/admin/payment-settings?section=providers&stripeBillingError=${encodeURIComponent(result.error)}#stripe-billing`);
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=providers&stripeBilling=pause#stripe-billing");
}

/** Create or reuse Stripe prices for every plan from the Influrios amounts set on Plans & features. */
export async function actionSyncPlanPrices() {
  const session = await requireAdminAction("plans.edit");
  const { syncAllPlanStripePrices } = await import("@/lib/stripe-plan-prices");
  const results = await syncAllPlanStripePrices(session.email);
  const failed = results.filter((row) => !row.ok);
  revalidatePath("/admin/payment-settings");
  revalidatePath("/admin/plans");
  revalidatePath("/pricing");
  revalidatePath("/business/plans");
  if (failed.length) {
    redirect(`/admin/payment-settings?section=providers&stripeBillingError=${encodeURIComponent(failed.map((row) => `${row.code}: ${row.error}`).join(" · "))}#stripe-billing`);
  }
  redirect("/admin/payment-settings?section=providers&stripeBilling=prices#stripe-billing");
}

/** Ask the gateway whether an open plan payment was paid; a paid one is captured and its plan applied. */
export async function actionConfirmPlanCharge(formData: FormData) {
  await requireAdminAction("billing.confirm_charges");
  const chargeId = String(formData.get("chargeId") ?? "").trim();
  if (!chargeId) redirect(`/admin/billing?error=${encodeURIComponent("Choose a payment to check.")}`);
  const { confirmSubscriptionCharge } = await import("@/lib/providers");
  const checked = await confirmSubscriptionCharge(chargeId).catch(() => ({ ok: false as const, result: "error" }));
  revalidatePath("/admin/billing");
  const done = ["started", "changed", "renewed", "duplicate", "paid"].includes(checked.result);
  if (done) redirect(`/admin/billing?saved=confirmed`);
  const reason = checked.result === "requires_payment_method" || checked.result === "unpaid"
    ? "The gateway has no payment for this page yet."
    : `The gateway answered: ${checked.result.replaceAll("_", " ")}.`;
  redirect(`/admin/billing?error=${encodeURIComponent(`${reason} Nothing was changed.`)}`);
}
