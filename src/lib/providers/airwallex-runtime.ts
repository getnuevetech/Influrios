import { prisma } from "@/lib/db";
import { parseApprovedProviderIds } from "@/lib/jurisdiction-capabilities";
import type { PaymentProviderAdapter } from "@/lib/payment-provider-adapter";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";
import {
  cancelAirwallexFunding,
  createAirwallexIntroFeeIntent,
  getAirwallexFundingStatus,
  getAirwallexPayoutStatus,
  jurisdictionAllowsAirwallexIntent,
  airwallexToken,
  parseAirwallexWebhook,
  reconcileAirwallexTransaction,
  verifyAirwallexWebhook,
} from "@/lib/providers/airwallex";

async function session() {
  const settings = await loadAirwallexConfig();
  if (!settings) return { ok: false as const, error: "Save and enable the Airwallex client id, API key, and base URL in admin. Nothing was charged." };
  // One login per 25 minutes per key, not one per call.
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  if (!login.ok) return login;
  return { ok: true as const, settings, token: login.token };
}

/**
 * Opens Airwallex's hosted payment page for the deal: the business pays the signed amount plus their
 * tax into the Collaboration account. Does not mark the funding held; the payment_intent.succeeded event does.
 */
export async function openAirwallexFundingCollection(input: {
  fundingId: string;
  amountCents: number;
  email?: string;
}): Promise<{ ok: true; reference: string; url?: string } | { ok: false; error: string }> {
  const funding = await prisma.collaborationFunding.findUnique({
    where: { id: input.fundingId },
    select: { status: true, jurisdictionCode: true },
  });
  if (!funding || funding.status !== "awaiting_provider") {
    return { ok: false, error: "This funding is not waiting for a provider. Nothing was charged." };
  }
  const jurisdiction = await prisma.collaborationJurisdiction.findUnique({ where: { code: funding.jurisdictionCode } });
  const allowed = jurisdictionAllowsAirwallexIntent(parseApprovedProviderIds(jurisdiction?.approvedProviderIds));
  if (!allowed.ok) return allowed;
  const { openAirwallexDeposit } = await import("@/lib/providers/airwallex-money");
  return openAirwallexDeposit({ fundingId: input.fundingId, amountCents: input.amountCents, email: input.email });
}

export async function openIntroFeeCheckout(introId: string): Promise<
  { ok: true; paymentId: string; url?: string } | { ok: false; error: string }
> {
  const intro = await prisma.managedIntro.findUnique({ where: { id: introId } });
  if (!intro) return { ok: false, error: "Introduction not found." };
  if (!intro.feeIntentRef || intro.feeExpectedCents == null || intro.feeExpectedCents <= 0) {
    return { ok: false, error: "Request an intro fee quote before opening checkout. Nothing was charged." };
  }
  const { introFeeQuoteCurrency } = await import("@/lib/managed-matching");
  const currency = introFeeQuoteCurrency(intro.feeQuoteJson);
  if (!currency) {
    return { ok: false, error: "This quote has no currency. Request a new intro fee quote. Nothing was charged." };
  }
  if (intro.status === "paid") return { ok: false, error: "This intro fee is already settled." };
  const auth = await session();
  if (!auth.ok) return auth;
  const opened = await createAirwallexIntroFeeIntent({
    baseUrl: auth.settings.baseUrl,
    token: auth.token,
    intentRef: intro.feeIntentRef,
    introId: intro.id,
    amountCents: intro.feeExpectedCents,
    currency,
  });
  if (!opened.ok) return opened;
  return opened;
}

async function paymentIdForFunding(fundingId: string) {
  const funding = await prisma.collaborationFunding.findUnique({
    where: { id: fundingId },
    select: { providerPaymentId: true, grossCents: true, currency: true },
  });
  if (!funding?.providerPaymentId) return { ok: false as const, error: "This funding has no provider payment id." };
  return { ok: true as const, paymentId: funding.providerPaymentId, grossCents: funding.grossCents, currency: funding.currency };
}

export function createAirwallexPaymentAdapter(): PaymentProviderAdapter {
  return {
    async getCapabilities() {
      return { code: "airwallex", funding: true, release: true, partialRefund: true, webhook: true };
    },
    async createFundingIntent(input) {
      const opened = await openAirwallexFundingCollection({ fundingId: input.fundingId, amountCents: input.amountCents });
      if (!opened.ok) return opened;
      return { ok: true, reference: opened.reference };
    },
    async getFundingStatus(reference) {
      const auth = await session();
      if (!auth.ok) return { error: auth.error };
      const status = await getAirwallexFundingStatus({
        baseUrl: auth.settings.baseUrl,
        token: auth.token,
        paymentId: reference,
      });
      if (!status.ok) return { error: status.error };
      return { status: status.status };
    },
    async cancelFunding(reference) {
      const funding = await paymentIdForFunding(reference);
      const paymentId = funding.ok ? funding.paymentId : reference;
      const auth = await session();
      if (!auth.ok) return auth;
      const cancelled = await cancelAirwallexFunding({
        baseUrl: auth.settings.baseUrl,
        token: auth.token,
        paymentId,
        requestId: `cancel_${paymentId}`,
      });
      if (!cancelled.ok) return cancelled;
      return { ok: true, reference: cancelled.paymentId };
    },
    async createReleaseOrTransfer(input) {
      // Influencer net to their bank and fees to Operations, tracked as money movements; the
      // milestone is paid when Airwallex reports the payout paid.
      const { releaseMilestoneOnAirwallex } = await import("@/lib/providers/airwallex-money");
      return releaseMilestoneOnAirwallex(input);
    },
    async createPartialRefund(input) {
      const { refundDealOnAirwallex } = await import("@/lib/providers/airwallex-money");
      return refundDealOnAirwallex({ fundingId: input.fundingId, amountCents: input.amountCents, milestoneId: input.milestoneId });
    },
    async createFullRefund(input) {
      const { refundDealOnAirwallex } = await import("@/lib/providers/airwallex-money");
      return refundDealOnAirwallex({ fundingId: input.fundingId });
    },
    async getPayoutStatus(reference) {
      const auth = await session();
      if (!auth.ok) return { error: auth.error };
      const status = await getAirwallexPayoutStatus({
        baseUrl: auth.settings.baseUrl,
        token: auth.token,
        splitId: reference,
      });
      if (!status.ok) return { error: status.error };
      return { status: status.status };
    },
    verifyWebhook(body, signature, secret, timestamp) {
      return verifyAirwallexWebhook({ body, signature, timestamp: timestamp ?? null, secret }).ok;
    },
    parseWebhook(body) {
      const parsed = parseAirwallexWebhook(body);
      if (!parsed.ok) return { error: parsed.error };
      return {
        provider: "airwallex",
        eventId: parsed.eventId,
        eventType: parsed.eventType,
        fundingId: parsed.fundingId,
        amountCents: parsed.amountCents,
        milestoneId: parsed.milestoneId,
      };
    },
    async reconcileTransaction(reference) {
      const auth = await session();
      if (!auth.ok) return auth;
      const reconciled = await reconcileAirwallexTransaction({
        baseUrl: auth.settings.baseUrl,
        token: auth.token,
        paymentId: reference,
      });
      if (!reconciled.ok) return reconciled;
      await prisma.auditLog
        .create({
          data: {
            actor: "airwallex",
            action: "provider_reconcile",
            objectType: "CollaborationFunding",
            objectId: reference.slice(0, 120),
            after: { status: reconciled.status, ledgerUnchanged: true },
          },
        })
        .catch(() => undefined);
      return { ok: true };
    },
  };
}

/**
 * Create the Influrios account for one role (Subscription, Tax or Operations) in Airwallex, under the
 * Influrios legal entity, and save it as that role's account. The Collaboration account is the main platform wallet.
 */
export async function createAirwallexRoleAccount(input: { role: "SUBSCRIPTION" | "TAX" | "OPERATIONS"; email: string }) {
  const { platformAccountId, savePlatformAccount, PLATFORM_ROLE_LABELS } = await import("@/lib/platform-accounts");
  if (await platformAccountId("airwallex", input.role)) return { ok: false as const, error: "That account is already saved." };
  const auth = await session();
  if (!auth.ok) return auth;
  // The legal entity comes from Airwallex itself; a saved id is only an override.
  let legalEntityId = auth.settings.legalEntityId;
  if (!legalEntityId) {
    const { getAirwallexLegalEntityId } = await import("@/lib/providers/airwallex");
    const read = await getAirwallexLegalEntityId({ baseUrl: auth.settings.baseUrl, token: auth.token });
    if (!read.ok) return { ok: false as const, error: `${read.error} Nothing was created.` };
    legalEntityId = read.legalEntityId;
  }
  const { createAirwallexEntityAccount } = await import("@/lib/providers/airwallex");
  const created = await createAirwallexEntityAccount({
    baseUrl: auth.settings.baseUrl,
    token: auth.token,
    legalEntityId,
    nickname: `Influrios ${PLATFORM_ROLE_LABELS[input.role]}`,
    email: input.email,
    requestId: `influrios_${input.role.toLowerCase()}_${legalEntityId}`,
  });
  if (!created.ok) {
    if (/cannot onboard accounts/i.test(created.error)) {
      return {
        ok: false as const,
        error: "Airwallex has not turned on connected accounts for this Influrios account. Ask Airwallex to enable connected accounts (Scale), then try again. Nothing was created.",
      };
    }
    return created;
  }
  await savePlatformAccount({ gateway: "airwallex", role: input.role, accountId: created.accountId });
  return { ok: true as const, accountId: created.accountId };
}

/** Balances of the Collaboration account and each saved role account, for admin. A failed read shows as an error. */
export async function airwallexWalletBalances() {
  const auth = await session();
  if (!auth.ok) return { ok: false as const, error: auth.error };
  const { listPlatformAccounts } = await import("@/lib/platform-accounts");
  const { getAirwallexBalances } = await import("@/lib/providers/airwallex");
  const accounts = (await listPlatformAccounts("airwallex")).filter((row) => row.role !== "COLLABORATION");
  const wallets = [{ role: "COLLABORATION", accountId: "" }, ...accounts.map((row) => ({ role: row.role, accountId: row.externalAccountId }))];
  const rows = [];
  for (const wallet of wallets) {
    // Subscription, Tax and Operations are other accounts in the organisation: log in as each one.
    const { airwallexSessionFor } = await import("@/lib/providers/airwallex-config");
    const account = wallet.accountId ? await airwallexSessionFor(wallet.accountId) : { ok: true as const, baseUrl: auth.settings.baseUrl, token: auth.token };
    if (!account.ok) {
      rows.push({ ...wallet, balances: [], error: account.error });
      continue;
    }
    const read = await getAirwallexBalances({ baseUrl: account.baseUrl, token: account.token });
    if (read.ok) {
      // Airwallex lists every currency it supports; only currencies holding money are worth showing.
      const balances = read.balances.filter((row) => row.totalCents !== 0 || row.availableCents !== 0 || row.pendingCents !== 0 || row.reservedCents !== 0);
      rows.push({ ...wallet, balances, error: "" });
      continue;
    }
    // The main account read fine, so a refusal here is about this account, not the API key.
    const error =
      !wallet.accountId && !auth.settings.holdingAccountId && /permission|403/i.test(read.error)
        ? "Save your main Airwallex account id as the Collaboration account id on Payment gateways → Airwallex. Your API key is linked to several accounts, so Influrios has to name the main account when it logs in."
        : wallet.accountId && /UNAUTHORIZED|credentials|status 401|HTTP 401|403/i.test(read.error)
        ? `Airwallex does not let Influrios act for ${wallet.accountId}. It must be an account opened under this Influrios platform (Create … account in Airwallex), not an id from another Airwallex account.`
        : read.error;
    rows.push({ ...wallet, balances: [], error });
  }
  return { ok: true as const, wallets: rows };
}
