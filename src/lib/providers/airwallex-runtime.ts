import { prisma } from "@/lib/db";
import { readShareSnapshot } from "@/lib/fx-share";
import { parseApprovedProviderIds } from "@/lib/jurisdiction-capabilities";
import type { PaymentProviderAdapter } from "@/lib/payment-provider-adapter";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";
import {
  cancelAirwallexFunding,
  createAirwallexFunding,
  createAirwallexIntroFeeIntent,
  fundingSplitPlan,
  getAirwallexFundingStatus,
  getAirwallexPayoutStatus,
  jurisdictionAllowsAirwallexIntent,
  airwallexToken,
  parseAirwallexWebhook,
  reconcileAirwallexTransaction,
  refundAirwallexPayment,
  releaseAirwallexSplit,
  splitIdsForMilestone,
  verifyAirwallexWebhook,
  type AirwallexSplit,
} from "@/lib/providers/airwallex";
import { GATEWAY_ACCOUNT_SELECT, gatewayAccountId } from "@/lib/payout-gateway-accounts";

async function session() {
  const settings = await loadAirwallexConfig();
  if (!settings) return { ok: false as const, error: "Save and enable the Airwallex client id, API key, and base URL in admin. Nothing was charged." };
  // One login per 25 minutes per key, not one per call.
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey });
  if (!login.ok) return login;
  return { ok: true as const, settings, token: login.token };
}

async function connectedAccountForSlug(slug: string) {
  const creator = await prisma.creator.findUnique({
    where: { slug },
    select: { payoutGatewayAccounts: { select: GATEWAY_ACCOUNT_SELECT } },
  });
  return gatewayAccountId(creator?.payoutGatewayAccounts, "airwallex");
}

function splitMap(splits: AirwallexSplit[], splitIds: string[]) {
  const map: Record<string, string[]> = {};
  splits.forEach((split, index) => {
    const id = splitIds[index];
    if (!id) return;
    map[split.milestoneId] = [...(map[split.milestoneId] ?? []), id];
  });
  return map;
}

/** Opens the payment and stores the payment id and split ids. Does not mark the funding held. */
export async function openAirwallexFundingCollection(input: {
  fundingId: string;
}): Promise<{ ok: true; reference: string; url?: string } | { ok: false; error: string }> {
  const funding = await prisma.collaborationFunding.findUnique({
    where: { id: input.fundingId },
    include: { milestones: { orderBy: { sortOrder: "asc" } } },
  });
  if (!funding || funding.status !== "awaiting_provider") {
    return { ok: false, error: "This funding is not waiting for a provider. Nothing was charged." };
  }
  const jurisdiction = await prisma.collaborationJurisdiction.findUnique({ where: { code: funding.jurisdictionCode } });
  const allowed = jurisdictionAllowsAirwallexIntent(parseApprovedProviderIds(jurisdiction?.approvedProviderIds));
  if (!allowed.ok) return allowed;
  const { payoutAccountForCollection, readRouteAccounts } = await import("@/lib/payment-route");
  const storedAccounts = readRouteAccounts(funding.routeSnapshotJson);
  const livePrimary = await connectedAccountForSlug(funding.creatorSlug);
  const payoutAccount = payoutAccountForCollection({
    frozenPayoutAccountId: storedAccounts?.payoutAccountId,
    livePayoutAccountId: livePrimary,
  });
  const primaryAccount = payoutAccount.accountId;
  const parties = readShareSnapshot(funding.shareSnapshotJson);
  const resolved: { label: string; shareBps: number; connectedAccountId: string }[] = [];
  if (parties && parties.length >= 2) {
    for (const party of parties) {
      const accountId = await connectedAccountForSlug(party.label);
      if (accountId) resolved.push({ ...party, connectedAccountId: accountId });
    }
  }
  const teamParties = resolved.length >= 2 && parties && resolved.length === parties.length ? resolved : null;
  if (!teamParties && !primaryAccount) {
    return { ok: false, error: "Add the creator's connected account before opening checkout. Nothing was charged." };
  }
  if (!teamParties && payoutAccount.shouldStore) {
    const base =
      funding.routeSnapshotJson && typeof funding.routeSnapshotJson === "object"
        ? { ...(funding.routeSnapshotJson as Record<string, unknown>) }
        : {};
    await prisma.collaborationFunding.update({
      where: { id: funding.id },
      data: {
        routeSnapshotJson: {
          ...base,
          accounts: {
            holdingAccountId: storedAccounts?.holdingAccountId ?? "",
            operationsAccountId: storedAccounts?.operationsAccountId ?? "",
            payoutAccountId: primaryAccount,
          },
        },
      },
    });
  }
  const plan = fundingSplitPlan({
    milestones: funding.milestones.map((milestone) => ({
      id: milestone.id,
      amountCents: milestone.amountCents,
      title: milestone.title,
    })),
    grossCents: funding.grossCents,
    feeCents: funding.feeCents,
    financialPlan: (funding.feeSnapshotJson as { financialPlan?: unknown } | null)?.financialPlan,
    connectedAccountId: primaryAccount,
    parties: teamParties,
  });
  if (!plan.ok) return plan;
  const auth = await session();
  if (!auth.ok) return auth;
  const { holdingAccountForCollection } = await import("@/lib/payment-route");
  const holding = holdingAccountForCollection({
    frozenHoldingAccountId: storedAccounts?.holdingAccountId,
    liveHoldingAccountId: auth.settings.holdingAccountId,
  });
  if (!holding.ok) return holding;
  const opened = await createAirwallexFunding({
    baseUrl: auth.settings.baseUrl,
    token: auth.token,
    request: {
      fundingId: funding.id,
      amountCents: funding.grossCents,
      currency: funding.currency,
      holdingAccountId: holding.holdingAccountId,
      splits: plan.splits,
    },
  });
  if (!opened.ok) return opened;
  if (opened.splitIds.length !== plan.splits.length) {
    return { ok: false, error: "Airwallex did not return a split id for every milestone. Nothing was stored." };
  }
  const mapped = splitMap(plan.splits, opened.splitIds);
  await prisma.$transaction(async (tx) => {
    await tx.collaborationFunding.update({
      where: { id: funding.id },
      data: { providerPaymentId: opened.paymentId, providerSplitJson: mapped },
    });
    for (const milestone of funding.milestones) {
      const ids = mapped[milestone.id] ?? [];
      if (ids[0]) {
        await tx.fundingMilestone.update({ where: { id: milestone.id }, data: { providerSplitId: ids[0] } });
      }
    }
  });
  return { ok: true, reference: opened.paymentId, url: opened.url };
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
      const opened = await openAirwallexFundingCollection({ fundingId: input.fundingId });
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
      const funding = await prisma.collaborationFunding.findUnique({
        where: { id: input.fundingId },
        include: { milestones: { where: { id: input.milestoneId }, take: 1 } },
      });
      if (!funding) return { ok: false, error: "Prefund not found." };
      const milestone = funding.milestones[0];
      const splitIds = splitIdsForMilestone(funding.providerSplitJson, input.milestoneId, milestone?.providerSplitId);
      if (splitIds.length < 1) return { ok: false, error: "This milestone has no FundsSplit id. Nothing was released." };
      const auth = await session();
      if (!auth.ok) return auth;
      for (const splitId of splitIds) {
        const released = await releaseAirwallexSplit({
          baseUrl: auth.settings.baseUrl,
          token: auth.token,
          splitId,
          requestId: `release_${input.fundingId}_${input.milestoneId}_${splitId}`,
        });
        if (!released.ok) return released;
      }
      return { ok: true, reference: splitIds.join(",") };
    },
    async createPartialRefund(input) {
      const funding = await paymentIdForFunding(input.fundingId);
      if (!funding.ok) return funding;
      const auth = await session();
      if (!auth.ok) return auth;
      const refunded = await refundAirwallexPayment({
        baseUrl: auth.settings.baseUrl,
        token: auth.token,
        paymentId: funding.paymentId,
        requestId: `refund_${input.fundingId}_${input.amountCents}_${input.milestoneId ?? "funding"}`,
        amountCents: input.amountCents,
        currency: funding.currency,
      });
      if (!refunded.ok) return refunded;
      return { ok: true, reference: refunded.refundId };
    },
    async createFullRefund(input) {
      const funding = await paymentIdForFunding(input.fundingId);
      if (!funding.ok) return funding;
      const auth = await session();
      if (!auth.ok) return auth;
      const refunded = await refundAirwallexPayment({
        baseUrl: auth.settings.baseUrl,
        token: auth.token,
        paymentId: funding.paymentId,
        requestId: `refund_full_${input.fundingId}`,
      });
      if (!refunded.ok) return refunded;
      return { ok: true, reference: refunded.refundId };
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
 * Create the Influrios account for one role (Collection, Tax or Operations) in Airwallex, under the
 * Influrios legal entity, and save it as that role's account. Holding is the main platform wallet.
 */
export async function createAirwallexRoleAccount(input: { role: "COLLECTION" | "TAX" | "OPERATIONS"; email: string }) {
  const { platformAccountId, savePlatformAccount, PLATFORM_ROLE_LABELS } = await import("@/lib/platform-accounts");
  if (await platformAccountId("airwallex", input.role)) return { ok: false as const, error: "That account is already saved." };
  const auth = await session();
  if (!auth.ok) return auth;
  if (!auth.settings.legalEntityId) {
    return { ok: false as const, error: "Save the Influrios legal entity id on Payment gateways first. Nothing was created." };
  }
  const { createAirwallexEntityAccount } = await import("@/lib/providers/airwallex");
  const created = await createAirwallexEntityAccount({
    baseUrl: auth.settings.baseUrl,
    token: auth.token,
    legalEntityId: auth.settings.legalEntityId,
    nickname: `Influrios ${PLATFORM_ROLE_LABELS[input.role]}`,
    email: input.email,
    requestId: `influrios_${input.role.toLowerCase()}_${auth.settings.legalEntityId}`,
  });
  if (!created.ok) return created;
  await savePlatformAccount({ gateway: "airwallex", role: input.role, accountId: created.accountId });
  return { ok: true as const, accountId: created.accountId };
}

/** Balances of the Holding wallet and each saved role account, for admin. A failed read shows as an error. */
export async function airwallexWalletBalances() {
  const auth = await session();
  if (!auth.ok) return { ok: false as const, error: auth.error };
  const { listPlatformAccounts } = await import("@/lib/platform-accounts");
  const { getAirwallexBalances } = await import("@/lib/providers/airwallex");
  const accounts = (await listPlatformAccounts("airwallex")).filter((row) => row.role !== "HOLDING");
  const wallets = [{ role: "HOLDING", accountId: "" }, ...accounts.map((row) => ({ role: row.role, accountId: row.externalAccountId }))];
  const rows = [];
  for (const wallet of wallets) {
    const read = await getAirwallexBalances({ baseUrl: auth.settings.baseUrl, token: auth.token, onBehalfOf: wallet.accountId || undefined });
    rows.push({ ...wallet, ...(read.ok ? { balances: read.balances, error: "" } : { balances: [], error: read.error }) });
  }
  return { ok: true as const, wallets: rows };
}
