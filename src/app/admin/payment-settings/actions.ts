"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { prisma } from "@/lib/db";
import { saveCanonicalCountryRoute } from "@/lib/canonical-country-route";
import { getLaunchGate, recordProviderStagingTraces, saveDeferredFundingSwitches, saveLaunchApprovals } from "@/lib/launch-gate";
import { parseBackoffHours, saveProcessTimings } from "@/lib/process-timing";

export async function actionSaveCanonicalCountryRoute(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const countryCode = String(formData.get("countryCode") ?? "");
  try {
    const digits = String(formData.get("minorDigits") ?? "").trim();
    await saveCanonicalCountryRoute({
      countryCode,
      actor: session.email,
      gatewayCode: String(formData.get("gatewayCode") ?? ""),
      currency: String(formData.get("currency") ?? ""),
      minorDigits: digits ? Number(digits) : null,
      payoutMethods: formData.getAll("payoutMethod").map((value) => String(value)),
      notes: String(formData.get("notes") ?? ""),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the country route.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  revalidatePath("/admin/marketplace/settings");
  redirect(`/admin/payment-settings?section=routes&saved=${encodeURIComponent(countryCode.trim().toUpperCase())}`);
}

function minorUnits(formData: FormData, name: string) {
  const value = Number(String(formData.get(name) ?? "").trim());
  return Number.isInteger(value) && value >= 0 ? value : null;
}

export async function actionSaveLaunchApprovals(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  try {
    await saveLaunchApprovals({
      actor: session.email,
      reason: String(formData.get("reason") ?? ""),
      approvals: {
        feeSchedulesApproved: formData.get("feeSchedulesApproved") === "on",
        taxTreatmentApproved: formData.get("taxTreatmentApproved") === "on",
        earningRefundPolicyApproved: formData.get("earningRefundPolicyApproved") === "on",
        providerRouteApproved: formData.get("providerRouteApproved") === "on",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the launch approvals.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=routes&saved=launch-approvals");
}

export async function actionSaveSandboxTestAccounts(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  try {
    const { saveSandboxTestEmails } = await import("@/lib/launch-gate");
    await saveSandboxTestEmails({
      actor: session.email,
      reason: String(formData.get("reason") ?? ""),
      emails: String(formData.get("emails") ?? ""),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the test accounts.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=routes&saved=test-accounts");
}

export async function actionSaveDeferredFunding(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  const gate = await getLaunchGate().catch(() => null);
  try {
    await saveDeferredFundingSwitches({
      actor: session.email,
      reason: String(formData.get("reason") ?? ""),
      switches: {
        crossBorderFundingEnabled: formData.get("crossBorderFundingEnabled") === "on",
        teamFundingEnabled: formData.get("teamFundingEnabled") === "on",
        // Retired switch: automatic milestone approval is the Deal rules switch alone.
        automaticMilestoneApprovalEnabled: gate?.automaticMilestoneApprovalEnabled === true,
        automaticProviderSwitchingEnabled: gate?.automaticProviderSwitchingEnabled === true,
        allInBudgetEntryEnabled: formData.get("allInBudgetEntryEnabled") === "on",
        automaticReleaseApprovalEnabled: gate?.automaticReleaseApprovalEnabled === true,
        automaticProviderReleaseEnabled: gate?.automaticProviderReleaseEnabled === true,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the funding switches.";
    redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=funding_paths");
}

function whole(formData: FormData, name: string) {
  const value = Number(String(formData.get(name) ?? "").trim());
  return Number.isInteger(value) ? value : null;
}

export async function actionSaveProcessTimings(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  const backoff = parseBackoffHours(String(formData.get("failedPayoutBackoffHours") ?? ""));
  const reviewWindowHours = whole(formData, "reviewWindowHours");
  const quoteValidHours = whole(formData, "quoteValidHours");
  const unknownCommandMinutes = whole(formData, "unknownCommandMinutes");
  const providerCommandMaxAttempts = whole(formData, "providerCommandMaxAttempts");
  const disputeSlaHours = whole(formData, "disputeSlaHours");
  const providerHoldWarnHours = whole(formData, "providerHoldWarnHours");
  const failedPayoutMaxAttempts = whole(formData, "failedPayoutMaxAttempts");
  const staleFundingHours = whole(formData, "staleFundingHours");
  const reviewDeadlineLeadHours = whole(formData, "reviewDeadlineLeadHours");
  const teamProposalLifeDays = whole(formData, "teamProposalLifeDays");
  if (
    !backoff ||
    reviewWindowHours == null ||
    quoteValidHours == null ||
    unknownCommandMinutes == null ||
    providerCommandMaxAttempts == null ||
    disputeSlaHours == null ||
    providerHoldWarnHours == null ||
    failedPayoutMaxAttempts == null ||
    staleFundingHours == null ||
    reviewDeadlineLeadHours == null ||
    teamProposalLifeDays == null
  ) {
    redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent("Enter whole numbers for every process clock.")}`);
  }
  try {
    await saveProcessTimings(
      {
        reviewWindowHours,
        quoteValidHours,
        unknownCommandMinutes,
        providerCommandMaxAttempts,
        disputeSlaHours,
        providerHoldWarnHours,
        failedPayoutBackoffHours: backoff,
        failedPayoutMaxAttempts,
        staleFundingHours,
        reviewDeadlineLeadHours,
        teamProposalLifeDays,
      },
      session.email,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the process clocks.";
    redirect(`/admin/payment-settings?section=deal-rules&mktError=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  revalidatePath("/admin/marketplace/settings");
  redirect("/admin/payment-settings?section=deal-rules&mktSaved=process_clocks");
}

export async function actionRecordProviderTrace(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  const businessPaysCents = minorUnits(formData, "businessPaysCents");
  const influencerReceivesCents = minorUnits(formData, "influencerReceivesCents");
  const platformFeesTotalCents = minorUnits(formData, "platformFeesTotalCents");
  const taxCents = minorUnits(formData, "taxCents");
  if (
    businessPaysCents == null ||
    influencerReceivesCents == null ||
    platformFeesTotalCents == null ||
    taxCents == null
  ) {
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent("Trace amounts must be whole minor units.")}`);
  }
  try {
    await recordProviderStagingTraces({
      actor: session.email,
      currency: String(formData.get("currency") ?? ""),
      businessPaysCents,
      influencerReceivesCents,
      platformFeesTotalCents,
      taxCents,
      collectionRef: String(formData.get("collectionRef") ?? ""),
      holdingRef: String(formData.get("holdingRef") ?? ""),
      releaseRef: String(formData.get("releaseRef") ?? ""),
      payoutRef: String(formData.get("payoutRef") ?? ""),
      refundRef: String(formData.get("refundRef") ?? ""),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The test transaction was not recorded.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=routes&saved=provider-trace");
}

/**
 * Save an Influrios-owned account for one role (Subscription, Tax, Operations) on one gateway. A Stripe
 * account is checked with Stripe first: it must be a connected account of this platform.
 */
export async function actionSavePlatformAccount(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const { asPlatformRole, PLATFORM_ROLE_LABELS, savePlatformAccount } = await import("@/lib/platform-accounts");
  const gateway = String(formData.get("gateway") ?? "").trim().toLowerCase();
  const role = asPlatformRole(String(formData.get("role") ?? ""));
  const accountId = String(formData.get("accountId") ?? "").trim();
  const label = role ? PLATFORM_ROLE_LABELS[role] : "account";
  try {
    if (!role) throw new Error("Choose an account. Nothing was saved.");
    if (role === "COLLABORATION" && gateway !== "airwallex") {
      throw new Error("On this gateway the Collaboration account is the platform balance itself. Nothing was saved.");
    }
    if (!gateway) throw new Error("Choose a gateway. Nothing was saved.");
    if (accountId && gateway === "airwallex" && !/^acct_[A-Za-z0-9_-]{6,}$/.test(accountId)) {
      throw new Error("Enter an Airwallex account id that starts with acct_ (Airwallex: Settings → Account details). Nothing was saved.");
    }
    if (accountId && gateway === "stripe") {
      if (!/^acct_[A-Za-z0-9]+$/.test(accountId)) throw new Error("Enter a Stripe account id that starts with acct_.");
      const { stripeCredentials, stripeGet } = await import("@/lib/stripe-admin");
      const creds = await stripeCredentials();
      if (!creds.ok) throw new Error("Connect Stripe first. Nothing was saved.");
      const read = await stripeGet(`/v1/accounts/${accountId}`, creds.secret);
      if (!read.ok) throw new Error(`Stripe did not find that connected account: ${read.error} Nothing was saved.`);
    }
    if (accountId) {
      // Influrios's structure on every gateway: Collaboration, Subscription, Operations and Tax are four separate accounts.
      const { listPlatformAccounts } = await import("@/lib/platform-accounts");
      const clash = (await listPlatformAccounts(gateway)).find((row) => row.role !== role && row.externalAccountId === accountId);
      if (clash) {
        const other = PLATFORM_ROLE_LABELS[clash.role as keyof typeof PLATFORM_ROLE_LABELS] ?? clash.role;
        throw new Error(`That account is saved as the ${other} account. Each role needs its own account: save the ${other} account's own id first, then this one. Nothing was saved.`);
      }
      if (gateway === "airwallex" && role !== "COLLABORATION") {
        const { loadAirwallexConfig } = await import("@/lib/providers/airwallex-config");
        const settings = await loadAirwallexConfig().catch(() => null);
        if (settings?.holdingAccountId && settings.holdingAccountId === accountId) {
          throw new Error(`That is the main (Collaboration) account. ${label} needs its own Airwallex account under the same organisation. Nothing was saved.`);
        }
      }
    }
    const saved = await savePlatformAccount({ gateway, role, accountId });
    await prisma.auditLog.create({
      data: {
        actor: session.email,
        action: "platform_account.saved",
        objectType: "PlatformGatewayAccount",
        objectId: `${gateway}:${role}`,
        before: { accountId: saved.before },
        after: { accountId: saved.after },
      },
    });
    // Tax (and subscription amounts) held back while the account was missing move now.
    if (saved.after && (role === "TAX" || role === "SUBSCRIPTION")) await catchUpHeldTax();
  } catch (error) {
    const message = error instanceof Error ? error.message : `Could not save the ${label} account.`;
    redirect(`/admin/payment-settings?section=roles&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect(`/admin/payment-settings?section=roles&saved=${(role ?? "platform").toLowerCase()}-account`);
}

/** Create the Subscription, Tax or Operations account in Airwallex under the Influrios legal entity. */
export async function actionCreateAirwallexRoleAccount(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const role = String(formData.get("role") ?? "");
  try {
    if (role !== "SUBSCRIPTION" && role !== "TAX" && role !== "OPERATIONS") throw new Error("Choose Subscription, Tax or Operations.");
    const { createAirwallexRoleAccount } = await import("@/lib/providers/airwallex-runtime");
    const created = await createAirwallexRoleAccount({ role, email: session.email });
    if (!created.ok) throw new Error(created.error);
    await prisma.auditLog.create({
      data: { actor: session.email, action: "platform_account.created", objectType: "PlatformGatewayAccount", objectId: `airwallex:${role}`, after: { accountId: created.accountId } },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create the account.";
    redirect(`/admin/payment-settings?section=roles&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect(`/admin/payment-settings?section=roles&saved=airwallex-${role.toLowerCase()}`);
}

/** Suspend every enabled country route that cannot complete a deal (Admin review PS1). */
export async function actionSuspendUnreadyRoutes() {
  const session = await requireAdminAction("collab_finance.manage");
  const { unreadyRoutes } = await import("@/lib/route-readiness");
  const unready = await unreadyRoutes();
  const codes = unready.map((row) => row.countryCode);
  if (codes.length) {
    await prisma.countryActivationCorridor.updateMany({ where: { countryCode: { in: codes }, active: true }, data: { active: false } });
    await prisma.auditLog
      .create({
        data: {
          actor: session.email,
          action: "corridor.suspend_unready",
          objectType: "CountryActivationCorridor",
          objectId: codes.join(","),
          after: { suspended: unready },
        },
      })
      .catch(() => undefined);
  }
  revalidatePath("/admin/payment-settings");
  redirect(`/admin/payment-settings?section=routes&saved=${encodeURIComponent(`Suspended ${codes.length} countr${codes.length === 1 ? "y" : "ies"}`)}`);
}

/** Run the Airwallex balance check for one day again (keeps earlier explanations). */
export async function actionRunAirwallexReconciliation(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const day = new Date(`${String(formData.get("day") ?? "").trim()}T00:00:00Z`);
  let error = "";
  if (Number.isNaN(day.getTime()) || day.getTime() > Date.now()) error = "Choose a past day.";
  else {
    const { reconcileAirwallexDay } = await import("@/lib/providers/airwallex-reconciliation");
    const result = await reconcileAirwallexDay(day).catch((cause: unknown) => ({ ok: false as const, error: cause instanceof Error ? cause.message : "The check did not run." }));
    if (!result.ok) error = result.error;
    else {
      await prisma.auditLog
        .create({ data: { actor: session.email, action: "reconciliation_run", objectType: "GatewayReconciliation", objectId: `airwallex:${day.toISOString().slice(0, 10)}`, after: { wallets: result.wallets } } })
        .catch(() => undefined);
    }
  }
  if (error) redirect(`/admin/payment-settings?section=roles&error=${encodeURIComponent(error)}#airwallex-check`);
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=roles&saved=reconciliation#airwallex-check");
}

/** Record what an unmatched balance change or transfer is. */
export async function actionExplainReconciliationItem(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const { explainReconciliationItem } = await import("@/lib/gateway-reconciliation");
  const result = await explainReconciliationItem({
    itemId: String(formData.get("itemId") ?? ""),
    note: String(formData.get("note") ?? ""),
    actor: session.email,
  });
  if (!result.ok) redirect(`/admin/payment-settings?section=roles&error=${encodeURIComponent(result.error)}#airwallex-check`);
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=roles&saved=explained#airwallex-check");
}

/** Tax and subscription money held back while a role account was missing: move it now (the hourly sweep finishes the rest). */
async function catchUpHeldTax() {
  const { sweepUnmovedDealTax } = await import("@/lib/jobs");
  const { sweepSubscriptionInvoices } = await import("@/lib/stripe-subscription-money");
  const deals = await sweepUnmovedDealTax(50).catch(() => null);
  await sweepSubscriptionInvoices(90, 100).catch(() => undefined);
  return deals;
}

/** Create an Influrios-owned Stripe account for a role and open Stripe's onboarding for it. */
export async function actionCreateStripeRoleAccount(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const role = String(formData.get("role") ?? "");
  let url = "";
  try {
    if (role !== "SUBSCRIPTION" && role !== "TAX" && role !== "OPERATIONS") throw new Error("Choose Subscription, Tax or Operations.");
    const { platformAccountId, savePlatformAccount } = await import("@/lib/platform-accounts");
    if (await platformAccountId("stripe", role)) throw new Error("That account is already saved. Use Finish setup if Stripe still needs details.");
    const { createStripePlatformRoleAccount, openConnectLink } = await import("@/lib/stripe-admin");
    const created = await createStripePlatformRoleAccount({ role, email: session.email });
    if (!created.ok) throw new Error(created.error);
    await savePlatformAccount({ gateway: "stripe", role, accountId: created.accountId });
    await prisma.auditLog.create({
      data: { actor: session.email, action: "platform_account.created", objectType: "PlatformGatewayAccount", objectId: `stripe:${role}`, after: { accountId: created.accountId } },
    });
    const { getAppOrigin } = await import("@/lib/billing");
    const back = `${getAppOrigin()}/admin/payment-settings?section=roles`;
    const link = await openConnectLink({ accountId: created.accountId, refreshUrl: back, returnUrl: `${back}&saved=stripe-${role.toLowerCase()}` });
    if (!link.ok) throw new Error(`The account was created (${created.accountId}); open Finish setup to give Stripe the details. ${link.error}`);
    url = link.url;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create the account.";
    redirect(`/admin/payment-settings?section=roles&error=${encodeURIComponent(message)}`);
  }
  redirect(url);
}

/** Reopen Stripe's onboarding for a saved role account that cannot receive transfers yet. */
export async function actionFinishStripeRoleAccount(formData: FormData) {
  await requireAdminAction("collab_finance.manage");
  const role = String(formData.get("role") ?? "");
  let url = "";
  try {
    if (role !== "SUBSCRIPTION" && role !== "TAX" && role !== "OPERATIONS") throw new Error("Choose Subscription, Tax or Operations.");
    const { platformAccountId } = await import("@/lib/platform-accounts");
    const accountId = await platformAccountId("stripe", role);
    if (!accountId) throw new Error("No account is saved for that role.");
    const { openConnectLink } = await import("@/lib/stripe-admin");
    const { getAppOrigin } = await import("@/lib/billing");
    const back = `${getAppOrigin()}/admin/payment-settings?section=roles`;
    const link = await openConnectLink({ accountId, refreshUrl: back, returnUrl: `${back}&saved=stripe-${role.toLowerCase()}` });
    if (!link.ok) throw new Error(link.error);
    url = link.url;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not open Stripe.";
    redirect(`/admin/payment-settings?section=roles&error=${encodeURIComponent(message)}`);
  }
  redirect(url);
}

/** Move tax (and subscription amounts) that waited in the Collaboration account while a role account was missing. */
export async function actionMoveWaitingTax() {
  const session = await requireAdminAction("collab_finance.manage");
  const result = await catchUpHeldTax();
  await prisma.auditLog
    .create({ data: { actor: session.email, action: "tax.catch_up", objectType: "PlatformGatewayAccount", objectId: "stripe:TAX", after: { owing: result?.owing ?? null, moved: result?.moved ?? null } } })
    .catch(() => undefined);
  revalidatePath("/admin/payment-settings");
  redirect(`/admin/payment-settings?section=roles&saved=tax-moved&moved=${result?.moved ?? 0}`);
}

/** Fees & policies: minimum value and default fee split for paired collaborations. */
export async function actionSavePeerSettings(formData: FormData) {
  const session = await requireAdminAction("commerce.manage");
  const { getPeerSettings, PEER_CURRENCY, savePeerSettings } = await import("@/lib/peer-collaboration");
  const before = await getPeerSettings();
  const minimum = Math.round(Number(formData.get("minimumValue") ?? 0) * 100);
  if (!Number.isFinite(minimum) || minimum < 0) {
    redirect(`/admin/payment-settings?section=tax&error=${encodeURIComponent("Enter a minimum value of 0 or more. Nothing was saved.")}`);
  }
  const splitMethod = formData.get("splitMethod") === "equal" ? "equal" : "audience";
  const after = await savePeerSettings({ splitMethod, minimumValueCents: { ...before.minimumValueCents, [PEER_CURRENCY]: minimum } });
  await prisma.auditLog
    .create({ data: { actor: session.email, action: "peer_collaboration.settings_saved", objectType: "PlatformSetting", objectId: "peer.collaboration", before: before as never, after: after as never } })
    .catch(() => undefined);
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=tax&saved=peer");
}

/** Clear every country's own gateway except the US. Runs only when an admin presses it with the confirm word. */
export async function actionResetNonUsCountries(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const { resetNonUsCountryProviders } = await import("@/lib/country-route-reset");
  let cleared = 0;
  try {
    ({ cleared } = await resetNonUsCountryProviders({
      actor: session.email,
      confirm: String(formData.get("confirm") ?? ""),
      reason: String(formData.get("reason") ?? ""),
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not reset the countries.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}#reset-countries`);
  }
  revalidatePath("/admin/payment-settings");
  redirect(
    `/admin/payment-settings?section=routes&saved=${encodeURIComponent(`provider settings cleared on ${cleared} countr${cleared === 1 ? "y" : "ies"}`)}`,
  );
}

/** Move paid mentorship and campaign page fees that are still in the main account to Operations. */
export async function actionMoveOwingOneOffFees() {
  const session = await requireAdminAction("collab_finance.manage");
  const { moveOneOffFee, oneOffFeesOwing } = await import("@/lib/one-off-payments");
  const owing = await oneOffFeesOwing();
  let moved = 0;
  let failed = 0;
  for (const row of owing) {
    const result = await moveOneOffFee(row).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
    if (result.ok) moved += 1;
    else failed += 1;
  }
  await prisma.auditLog
    .create({ data: { actor: session.email, action: "one_off_fees.move", objectType: "MoneyMovement", objectId: "operations", after: { moved, failed } } })
    .catch(() => undefined);
  revalidatePath("/admin/payment-settings");
  const note = failed ? `moved ${moved} fee${moved === 1 ? "" : "s"}; ${failed} could not move yet` : `moved ${moved} fee${moved === 1 ? "" : "s"} to Operations`;
  redirect(`/admin/payment-settings?section=providers&saved=${encodeURIComponent(note)}`);
}

/** Pricing & policies -> Deal types by country: the managed deal type switches for each Live country. */
export async function actionSaveDealTypes(formData: FormData) {
  const session = await requireAdminAction("marketplace.manage");
  const { saveManagedDealTypes } = await import("@/lib/deal-types-by-country");
  const values = new Map<string, { managedIntro: boolean; managedCampaign: boolean }>();
  for (const raw of formData.getAll("country")) {
    const code = String(raw).trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) continue;
    values.set(code, { managedIntro: formData.get(`managed_intro:${code}`) === "on", managedCampaign: formData.get(`managed_campaign:${code}`) === "on" });
  }
  const changed = await saveManagedDealTypes({ values, actor: session.email });
  revalidatePath("/admin/payment-settings");
  redirect(`/admin/payment-settings?section=tax&dealTypesSaved=${encodeURIComponent(changed.join(", ") || "none")}#deal-types`);
}
