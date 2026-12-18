"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { ROUTE_FIELDS_MESSAGE } from "@/lib/canonical-country-route";
import { prisma } from "@/lib/db";
import { saveAttributionPolicy, saveAttributionSources, fileAttributionClaim, resolveAttributionClaim } from "@/lib/deal-attribution";
import { saveDisputeReasons } from "@/lib/milestone-disputes";
import {
  marketplaceConfig,
  scheduleMilestoneRelease,
  saveJurisdiction,
  saveMarketplaceProvider,
  saveMarketplaceSettings,
  saveMilestoneTemplates,
} from "@/lib/marketplace-ledger";
import { saveFxRates, saveRevenueParties } from "@/lib/settlement";
import {
  activateCatalogOption,
  deactivateCatalogOption,
  isCatalogKind,
  saveCatalogOption,
} from "@/lib/catalog-options";
import { setProductSwitch } from "@/lib/product-switches";
import { wiseRateCheckDraft } from "@/lib/fx-share";
import { quoteWiseUserRate, saveWiseProvider } from "@/lib/wise-quote";
import { enqueueAutoApprovalSweep, enqueueReviewDeadlineSweep, enqueueDisputeSlaSweep, enqueueProviderHoldWarnSweep, enqueueFailedPayoutRetrySweep, enqueueFundingReconciliationSweep, enqueueScheduledReleaseSweep, pushScheduledRelease, resetFailedReleaseCommand } from "@/lib/jobs";
import { getLaunchGate, saveReleaseAutomation } from "@/lib/launch-gate";
import { confirmManualDeposit, readManualDepositInstructions, saveManualDepositInstructions } from "@/lib/funding-checkout";

function flag(formData: FormData, name: string) {
  return formData.get(name) === "on";
}

export async function actionSaveManualDepositInstructions(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  await saveManualDepositInstructions(
    readManualDepositInstructions({
      bankName: String(formData.get("bankName") ?? ""),
      accountName: String(formData.get("accountName") ?? ""),
      routingNumber: String(formData.get("routingNumber") ?? ""),
      accountNumber: String(formData.get("accountNumber") ?? ""),
      checkPayableTo: String(formData.get("checkPayableTo") ?? ""),
      checkMailingAddress: String(formData.get("checkMailingAddress") ?? ""),
    }),
  );
  await prisma.auditLog
    .create({
      data: {
        actor: session.email,
        action: "funding.deposit.instructions",
        objectType: "PlatformSetting",
        objectId: "marketplace.manual_deposit",
        after: { saved: true },
      },
    })
    .catch(() => undefined);
  revalidatePath("/admin/payment-settings");
  revalidatePath("/payments/checkout");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=deposit");
}

export async function actionSaveDepositBands(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  const dollars = (name: string) => Math.round(Number(String(formData.get(name) ?? "").replace(/[^0-9.]/g, "")) * 100);
  const { saveDepositBands } = await import("@/lib/deposit-method-policy");
  const result = await saveDepositBands({ cardMaxCents: dollars("cardMax"), bankTransferMinCents: dollars("bankTransferMin") });
  if (!result.ok) redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent(result.error)}`);
  await prisma.auditLog
    .create({
      data: {
        actor: session.email,
        action: "funding.deposit.bands",
        objectType: "PlatformSetting",
        objectId: "marketplace.deposit_method_bands",
        after: result.bands,
      },
    })
    .catch(() => undefined);
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=bands");
}

export async function actionConfirmManualDeposit(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  const fundingId = String(formData.get("fundingId") ?? "").trim();
  const result = await confirmManualDeposit({
    depositId: String(formData.get("depositId") ?? ""),
    actor: session.email,
  });
  if (!result.ok) {
    redirect(`/admin/marketplace/${fundingId}?error=${encodeURIComponent(result.error)}`);
  }
  revalidatePath(`/admin/marketplace/${fundingId}`);
  revalidatePath("/payments");
  redirect(`/admin/marketplace/${fundingId}?confirmed=1`);
}

export async function actionSaveMarketplaceSettings(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  try {
    await saveMarketplaceSettings({
      maxRevisions: Number(formData.get("maxRevisions")),
      maxEvidence: Number(formData.get("maxEvidence")),
      maxGrossCents: Math.round(Number(formData.get("maxGrossUsd") ?? 0) * 100),
      partialRefundsEnabled: formData.get("partialRefundsEnabled") === "on",
      changeOrdersEnabled: formData.get("changeOrdersEnabled") === "on",
      maxChangeOrders: Number(formData.get("maxChangeOrders")),
      riskControlsEnabled: formData.get("riskControlsEnabled") === "on",
      maxOpenDisputes: Number(formData.get("maxOpenDisputes")),
      cancelUnconfirmed: formData.get("cancelUnconfirmed") === "on",
      autoApprovalEnabled: formData.get("autoApprovalEnabled") === "on",
      killFeeBps: Math.round(Number(formData.get("killFeePercent") ?? 0) * 100),
      killFeeFixedCents: Math.round(Number(formData.get("killFeeFixedUsd") ?? 0) * 100),
    });
    await setProductSwitch("financial_reports", formData.get("financialReports") === "on");
    await setProductSwitch("collab_os_v1", formData.get("collabOsV1") === "on");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save settings.";
    redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=settings");
}

export async function actionSaveJurisdiction(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const code = String(formData.get("code") ?? "").trim().toUpperCase();
  const existing = code
    ? await prisma.collaborationJurisdiction.findUnique({ where: { code } })
    : null;
  const postedCurrency = String(formData.get("currency") ?? "").trim().toUpperCase();
  const postedDigits = String(formData.get("minorDigits") ?? "").trim();
  const postedProvider = String(formData.get("providerCode") ?? "").trim().toLowerCase();
  if (
    existing &&
    (postedCurrency !== existing.currency ||
      postedDigits !== String(existing.minorDigits) ||
      postedProvider !== existing.providerCode)
  ) {
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(ROUTE_FIELDS_MESSAGE)}`);
  }
  try {
    await saveJurisdiction({
      code: String(formData.get("code") ?? ""),
      label: String(formData.get("label") ?? ""),
      escrowTermAllowed: flag(formData, "escrowTermAllowed"),
      fullPrefundingEnabled: flag(formData, "fullPrefundingEnabled"),
      managedIntroductionEnabled: flag(formData, "managedIntroductionEnabled"),
      managedNegotiationEnabled: flag(formData, "managedNegotiationEnabled"),
      approvedProviderIds: formData.getAll("approvedProviderIds").map((value) => String(value)),
      legalReviewStatus: String(formData.get("legalReviewStatus") ?? ""),
      capabilityNotes: String(formData.get("capabilityNotes") ?? ""),
      capabilitiesEffectiveFrom: String(formData.get("capabilitiesEffectiveFrom") ?? "") || null,
      capabilitiesEffectiveTo: String(formData.get("capabilitiesEffectiveTo") ?? "") || null,
      reviewWindowHours: String(formData.get("reviewWindowHours") ?? ""),
      maxRevisions: String(formData.get("maxRevisions") ?? ""),
      currency: String(formData.get("currency") ?? ""),
      minorDigits: String(formData.get("minorDigits") ?? ""),
      providerCode: String(formData.get("providerCode") ?? ""),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the jurisdiction.";
    const code = String(formData.get("code") ?? "").trim().toUpperCase();
    const codeQuery = code ? `&code=${encodeURIComponent(code)}` : "";
    redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent(message)}${codeQuery}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/payment-settings");
  revalidatePath("/payments");
  redirect(`/admin/payment-settings?section=deal-rules&mktSaved=jurisdiction${code ? `&code=${encodeURIComponent(code)}` : ""}`);
}

export async function actionSaveTemplates(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const titles = formData.getAll("title").map((value) => String(value));
  const shares = formData.getAll("sharePercent").map((value) => Number(value));
  const ids = formData.getAll("id").map((value) => String(value));
  const active = formData.getAll("activeIndex").map((value) => String(value));
  const rows = titles.map((title, index) => ({
    id: ids[index] || undefined,
    title,
    sharePercent: shares[index] ?? 0,
    active: active.includes(String(index)),
  }));
  const extraTitle = String(formData.get("newTitle") ?? "").trim();
  const extraShare = Number(formData.get("newSharePercent") ?? 0);
  if (extraTitle) {
    rows.push({ id: undefined, title: extraTitle, sharePercent: extraShare, active: flag(formData, "newActive") });
  }
  try {
    await saveMilestoneTemplates(rows);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save milestone templates.";
    redirect(`/admin/contracts?mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/payments");
  redirect("/admin/contracts?mktSaved=templates");
}

export async function actionSaveMarketplaceProvider(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const enabledRaw = String(formData.get("enabled") ?? "").trim().toLowerCase();
  const clearRaw = String(formData.get("clearWebhook") ?? "").trim().toLowerCase();
  const code = String(formData.get("code") ?? "");
  const enteredName = String(formData.get("name") ?? "").trim();
  const [{ buildMarketplaceProviderOptions, marketplaceProviderCatalogLabel }, { listProviders }] =
    await Promise.all([
      import("@/app/admin/marketplace/provider-catalog"),
      import("@/lib/providers"),
    ]);
  const [paymentGateways, config] = await Promise.all([
    listProviders("payment").catch(() => []),
    marketplaceConfig().catch(() => null),
  ]);
  const options = buildMarketplaceProviderOptions({
    paymentGateways,
    configuredMarketplace: (config?.providers ?? []).filter((row) => row.code !== "demo"),
  });
  try {
    await saveMarketplaceProvider({
      code,
      name: enteredName || marketplaceProviderCatalogLabel(code, null, options),
      enabled: enabledRaw === "1" || enabledRaw === "on" || enabledRaw === "true",
      webhook: String(formData.get("webhook") ?? ""),
      clearWebhook: clearRaw === "1" || clearRaw === "on" || clearRaw === "true",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the provider.";
    redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/payment-settings");
  const savedCode = code.trim().toLowerCase();
  redirect(
    `/admin/payment-settings?section=deal-rules&mktSaved=provider${savedCode ? `&code=${encodeURIComponent(savedCode)}` : ""}`,
  );
}

export async function actionSaveWise(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  try {
    await saveWiseProvider({
      enabled: flag(formData, "enabled"),
      baseUrl: String(formData.get("baseUrl") ?? ""),
      apiVersion: String(formData.get("apiVersion") ?? "v3"),
      profileId: String(formData.get("profileId") ?? ""),
      token: String(formData.get("token") ?? ""),
      clearToken: flag(formData, "clearToken"),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save Wise.";
    redirect(`/admin/payment-settings?section=providers&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/payments");
  redirect("/admin/payment-settings?section=providers&mktSaved=wise");
}

export async function actionCheckWiseRate(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const draft = wiseRateCheckDraft({
    currency: String(formData.get("currency") ?? ""),
    amount: String(formData.get("amount") ?? ""),
    minorDigits: String(formData.get("minorDigits") ?? ""),
  });
  if (!draft.ok) {
    redirect(`/admin/payment-settings?section=providers&mktError=${encodeURIComponent(draft.error)}`);
  }
  const quoted = await quoteWiseUserRate({
    currency: draft.currency,
    usdCents: draft.usdCents,
    minorDigits: draft.minorDigits,
  });
  if (!quoted.ok || quoted.source !== "wise") {
    const message = quoted.ok ? "Wise did not return a user rate. Nothing was funded." : quoted.error;
    redirect(`/admin/payment-settings?section=providers&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  redirect(`/admin/payment-settings?section=providers&mktSaved=wise-rate&wiseCurrency=${encodeURIComponent(draft.currency)}&wiseRate=${encodeURIComponent(String(quoted.rate))}`);
}

export async function actionSaveFxRates(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const currencies = formData.getAll("currency").map((value) => String(value));
  const active = formData.getAll("activeIndex").map((value) => String(value));
  const rows = currencies.map((currency, index) => ({
    currency,
    active: active.includes(String(index)),
  }));
  const extra = String(formData.get("newCurrency") ?? "").trim();
  if (extra) {
    rows.push({
      currency: extra,
      active: flag(formData, "newActive"),
    });
  }
  try {
    await saveFxRates(rows);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save FX rates.";
    redirect(`/admin/payment-settings?section=providers&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/payments");
  redirect("/admin/payment-settings?section=providers&mktSaved=fx");
}

export async function actionSaveRevenueParties(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const labels = formData.getAll("label").map((value) => String(value));
  const shares = formData.getAll("sharePercent").map((value) => Number(value));
  const ids = formData.getAll("id").map((value) => String(value));
  const active = formData.getAll("activeIndex").map((value) => String(value));
  const rows = labels.map((label, index) => ({
    id: ids[index] || undefined,
    label,
    sharePercent: shares[index] ?? 0,
    active: active.includes(String(index)),
  }));
  const extra = String(formData.get("newLabel") ?? "").trim();
  if (extra) {
    rows.push({
      id: undefined,
      label: extra,
      sharePercent: Number(formData.get("newSharePercent") ?? 0),
      active: flag(formData, "newActive"),
    });
  }
  try {
    await saveRevenueParties(rows);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save revenue shares.";
    redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=shares");
}

export async function actionSaveDisputeReasons(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const labels = formData.getAll("label").map((value) => String(value));
  const ids = formData.getAll("id").map((value) => String(value));
  const active = formData.getAll("activeIndex").map((value) => String(value));
  const rows = labels.map((label, index) => ({
    id: ids[index] || undefined,
    label,
    active: active.includes(String(index)),
  }));
  const extra = String(formData.get("newLabel") ?? "").trim();
  if (extra) rows.push({ id: undefined, label: extra, active: formData.get("newActive") === "on" });
  try {
    await saveDisputeReasons(rows);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save dispute reasons.";
    redirect(`/admin/trust?mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/trust");
  redirect("/admin/trust?mktSaved=reasons");
}

export async function actionSaveAttributionPolicy(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  try {
    await saveAttributionPolicy({
      windowDays: Number(formData.get("attributionWindowDays")),
      minGrossCents: Math.round(Number(formData.get("repeatMinUsd") ?? 0) * 100),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save attribution settings.";
    redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/payments");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=attribution");
}

export async function actionSaveAttributionSources(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const labels = formData.getAll("label").map((value) => String(value));
  const ids = formData.getAll("id").map((value) => String(value));
  const active = formData.getAll("activeIndex").map((value) => String(value));
  const rows = labels.map((label, index) => ({
    id: ids[index] || undefined,
    label,
    active: active.includes(String(index)),
  }));
  const extra = String(formData.get("newLabel") ?? "").trim();
  if (extra) rows.push({ id: undefined, label: extra, active: formData.get("newActive") === "on" });
  try {
    await saveAttributionSources(rows);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save attribution sources.";
    redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/payments");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=sources");
}

export async function actionFileAttributionClaim(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const result = await fileAttributionClaim({
    businessName: String(formData.get("businessName") ?? ""),
    creatorSlug: String(formData.get("creatorSlug") ?? ""),
    evidence: String(formData.get("evidence") ?? ""),
    fundingId: String(formData.get("fundingId") ?? "") || null,
    filedBy: "admin",
  });
  if (!result.ok) {
    redirect(`/admin/trust?mktError=${encodeURIComponent(result.error)}`);
  }
  revalidatePath("/admin/marketplace");
  redirect("/admin/trust?mktSaved=attribution_claim");
}

export async function actionResolveAttributionClaim(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const decision = String(formData.get("decision") ?? "") as "upheld" | "rejected";
  const result = await resolveAttributionClaim({
    claimId: String(formData.get("claimId") ?? ""),
    decision,
    adminNote: String(formData.get("adminNote") ?? ""),
    actor: "admin",
  });
  if (!result.ok) {
    redirect(`/admin/trust?mktError=${encodeURIComponent(result.error)}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/payments");
  redirect("/admin/trust?mktSaved=attribution_resolved");
}

export async function actionEnqueueAutoApproval() {
  await requireAdminAction("marketplace.manage");
  await enqueueAutoApprovalSweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=auto_approval");
}

export async function actionEnqueueReviewDeadlineSweep() {
  await requireAdminAction("marketplace.manage");
  await enqueueReviewDeadlineSweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=review_deadlines");
}

export async function actionEnqueueDisputeSlaSweep() {
  await requireAdminAction("marketplace.manage");
  await enqueueDisputeSlaSweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=dispute_sla");
}

export async function actionEnqueueProviderHoldWarnSweep() {
  await requireAdminAction("marketplace.manage");
  await enqueueProviderHoldWarnSweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=hold_warnings");
}

export async function actionEnqueueFailedPayoutRetrySweep() {
  await requireAdminAction("marketplace.manage");
  await enqueueFailedPayoutRetrySweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=payout_retry");
}

export async function actionEnqueueFundingReconciliationSweep() {
  await requireAdminAction("marketplace.manage");
  await enqueueFundingReconciliationSweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=funding_recon");
}

export async function actionCancelUnfundedPrefund(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  const { cancelUnfundedPrefund } = await import("@/lib/funding-checkout");
  const fundingId = String(formData.get("fundingId") ?? "").trim();
  if (!fundingId) redirect("/admin/deals?view=funding&error=" + encodeURIComponent("Choose a funding record."));
  const result = await cancelUnfundedPrefund({ fundingId, actor: session.email });
  if (!result.ok) redirect(`/admin/deals?view=funding&error=${encodeURIComponent(result.error)}`);
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/deals");
  redirect("/admin/deals?view=funding&saved=prefund_cancelled");
}

export async function actionAcceptFundingSettlement(formData: FormData) {
  const session = await requireAdminAction("collab_finance.high_risk");
  const { requireCollabFinanceHighRisk } = await import("@/lib/admin-auth");
  const stepUp = await requireCollabFinanceHighRisk(session, String(formData.get("stepUpPassword") ?? ""));
  if (!stepUp.ok) redirect(`/admin/finance?error=${encodeURIComponent(stepUp.error)}`);
  const { acceptFundingSettlement } = await import("@/lib/collaboration-cancellation");
  const fundingId = String(formData.get("fundingId") ?? "").trim();
  if (!fundingId) redirect("/admin/finance?error=" + encodeURIComponent("Choose a funding record."));
  const result = await acceptFundingSettlement({ fundingId, actor: session.email });
  if (!result.ok) redirect(`/admin/finance?error=${encodeURIComponent(result.error)}`);
  revalidatePath("/admin/finance");
  revalidatePath("/admin/marketplace");
  redirect("/admin/finance?saved=settlement_accepted");
}

export async function actionExecuteHeldCancellation(formData: FormData) {
  const session = await requireAdminAction("collab_finance.high_risk");
  const { requireCollabFinanceHighRisk } = await import("@/lib/admin-auth");
  const stepUp = await requireCollabFinanceHighRisk(
    session,
    String(formData.get("stepUpPassword") ?? ""),
  );
  if (!stepUp.ok) {
    redirect(`/admin/finance?error=${encodeURIComponent(stepUp.error)}`);
  }
  const { executeHeldCancellation, isCancellationReason } = await import("@/lib/collaboration-cancellation");
  const fundingId = String(formData.get("fundingId") ?? "").trim();
  const reasonRaw = String(formData.get("reason") ?? "").trim();
  const currentMilestoneId = String(formData.get("currentMilestoneId") ?? "").trim() || null;
  const note = String(formData.get("note") ?? "").trim();
  const acceptedPartialUsd = String(formData.get("acceptedPartialUsd") ?? "").trim();
  if (!fundingId) redirect("/admin/finance?error=" + encodeURIComponent("Choose a funding record."));
  if (!isCancellationReason(reasonRaw)) {
    redirect("/admin/finance?error=" + encodeURIComponent("Choose a valid cancellation reason."));
  }
  const acceptedPartialCents =
    acceptedPartialUsd === "" ? null : Math.round(Number(acceptedPartialUsd) * 100);
  if (acceptedPartialCents != null && (!Number.isFinite(acceptedPartialCents) || acceptedPartialCents < 0)) {
    redirect("/admin/finance?error=" + encodeURIComponent("Accepted partial amount is invalid."));
  }
  const result = await executeHeldCancellation({
    fundingId,
    reason: reasonRaw,
    currentMilestoneId,
    acceptedPartialCents,
    actor: "admin",
    note,
    evidence: {
      providerCaseId: String(formData.get("providerCaseId") ?? "").trim() || null,
      providerReference: String(formData.get("providerReference") ?? "").trim() || null,
      amountCents: (() => {
        const raw = String(formData.get("evidenceAmountUsd") ?? "").trim();
        if (!raw) return null;
        const cents = Math.round(Number(raw) * 100);
        return Number.isFinite(cents) && cents >= 0 ? cents : null;
      })(),
      reasonCode: String(formData.get("evidenceReasonCode") ?? "").trim() || null,
      receivedAt: String(formData.get("evidenceReceivedAt") ?? "").trim() || null,
      attachmentUrls: String(formData.get("evidenceAttachmentUrls") ?? "")
        .split(/[\n,]+/)
        .map((u) => u.trim())
        .filter(Boolean)
        .slice(0, 10),
    },
  });
  if (!result.ok) {
    redirect(`/admin/finance?error=${encodeURIComponent(result.error)}`);
  }
  revalidatePath("/admin/finance");
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect(
    result.paymentRisk
      ? "/admin/finance?saved=payment_risk"
      : "/admin/finance?saved=cancellation_queued",
  );
}

export async function actionEnqueueScheduledReleaseSweep() {
  await requireAdminAction("marketplace.manage");
  await enqueueScheduledReleaseSweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=scheduled_release");
}

export async function actionSaveReleaseAutomation(formData: FormData) {
  const session = await requireAdminAction("payouts.release");
  const automaticReleaseApprovalEnabled = formData.get("automaticReleaseApprovalEnabled") === "on";
  const automaticProviderReleaseEnabled = formData.get("automaticProviderReleaseEnabled") === "on";
  await saveReleaseAutomation({
    actor: session.email,
    automaticReleaseApprovalEnabled,
    automaticProviderReleaseEnabled,
  });
  if (automaticReleaseApprovalEnabled || automaticProviderReleaseEnabled) await enqueueScheduledReleaseSweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/payment-settings");
  redirect("/admin/marketplace?saved=release_automation");
}

export async function actionScheduleMilestoneRelease(formData: FormData) {
  const session = await requireAdminAction("payouts.release");
  const fundingId = String(formData.get("fundingId") ?? "").trim();
  const milestoneId = String(formData.get("milestoneId") ?? "").trim();
  const result = await scheduleMilestoneRelease({ fundingId, milestoneId, actor: session.email });
  if (!result.ok) {
    redirect(`/admin/marketplace?error=${encodeURIComponent(result.error)}`);
  }
  const gate = await getLaunchGate().catch(() => null);
  if (gate?.automaticReleaseApprovalEnabled && gate.automaticProviderReleaseEnabled) await enqueueScheduledReleaseSweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/marketplace?saved=release_scheduled");
}

export async function actionApproveReleasePush(formData: FormData) {
  const session = await requireAdminAction("payouts.release");
  const milestoneId = String(formData.get("milestoneId") ?? "").trim();
  const updated = await prisma.fundingMilestone.updateMany({
    where: { id: milestoneId, status: "release_scheduled", releaseApprovedAt: null },
    data: { releaseApprovedAt: new Date() },
  });
  if (updated.count !== 1) {
    redirect("/admin/marketplace?error=" + encodeURIComponent("That payout is not waiting for approval."));
  }
  await prisma.auditLog
    .create({
      data: {
        actor: session.email,
        action: "milestone_release_approved",
        objectType: "FundingMilestone",
        objectId: milestoneId,
      },
    })
    .catch(() => undefined);
  const gate = await getLaunchGate().catch(() => null);
  if (gate?.automaticProviderReleaseEnabled) await enqueueScheduledReleaseSweep();
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/marketplace?saved=release_approved");
}

export async function actionPushProviderRelease(formData: FormData) {
  await requireAdminAction("payouts.release");
  const milestoneId = String(formData.get("milestoneId") ?? "").trim();
  const result = await pushScheduledRelease(milestoneId);
  if (!result.ok) {
    redirect(`/admin/marketplace?error=${encodeURIComponent(result.error)}`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/admin/jobs");
  redirect("/admin/marketplace?saved=provider_release");
}

/** A payout whose automatic sends ran out of retries: try once more now. */
export async function actionRetryProviderRelease(formData: FormData) {
  const session = await requireAdminAction("payouts.release");
  const milestoneId = String(formData.get("milestoneId") ?? "").trim();
  await resetFailedReleaseCommand(milestoneId);
  await prisma.auditLog
    .create({ data: { actor: session.email, action: "milestone_release_retry", objectType: "FundingMilestone", objectId: milestoneId, after: {} } })
    .catch(() => undefined);
  const result = await pushScheduledRelease(milestoneId);
  if (!result.ok) {
    const last = await prisma.auditLog.findFirst({
      where: { action: "milestone_release_skipped", objectId: milestoneId },
      orderBy: { createdAt: "desc" },
      select: { after: true },
    });
    const reason = (last?.after as { error?: unknown } | null)?.error;
    redirect(`/admin/marketplace?error=${encodeURIComponent(typeof reason === "string" && reason ? reason : result.error)}`);
  }
  revalidatePath("/admin/marketplace");
  redirect("/admin/marketplace?saved=provider_release");
}

/** Catalog options — admin-managed collaboration type / timeframe picks used on Campaign Intent. */
export async function actionSaveCatalogOption(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const kind = String(formData.get("kind") ?? "").trim();
  const label = String(formData.get("label") ?? "").trim();
  if (!isCatalogKind(kind)) {
    redirect(`/admin/taxonomy?mktError=${encodeURIComponent("Unknown catalog kind.")}#catalog`);
  }
  const result = await saveCatalogOption({ kind, label });
  if (!result.ok) {
    redirect(`/admin/taxonomy?mktError=${encodeURIComponent(result.error)}#catalog`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/collaboration/business");
  redirect("/admin/taxonomy?mktSaved=catalog_option#catalog");
}

export async function actionDeactivateCatalogOption(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const id = String(formData.get("id") ?? "");
  const result = await deactivateCatalogOption(id);
  if (!result.ok) {
    redirect(`/admin/taxonomy?mktError=${encodeURIComponent(result.error)}#catalog`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/collaboration/business");
  redirect("/admin/taxonomy?mktSaved=catalog_option_removed#catalog");
}

export async function actionActivateCatalogOption(formData: FormData) {
  await requireAdminAction("marketplace.manage");
  const id = String(formData.get("id") ?? "");
  const result = await activateCatalogOption(id);
  if (!result.ok) {
    redirect(`/admin/taxonomy?mktError=${encodeURIComponent(result.error)}#catalog`);
  }
  revalidatePath("/admin/marketplace");
  revalidatePath("/collaboration/business");
  redirect("/admin/taxonomy?mktSaved=catalog_option_restored#catalog");
}

