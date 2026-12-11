/**
 * Contract money on Airwallex, following the Influrios structure:
 *   - the business pays on Airwallex's hosted page into the Collaboration account (the platform account);
 *   - once paid, the deal's tax moves wallet-to-wallet to the Tax account;
 *   - on each milestone release, two movements: the influencer's net amount is paid to their own bank
 *     (from the Collaboration account for a ledger account; through their own wallet for a full account) and both fees
 *     move wallet-to-wallet to Operations;
 *   - each movement is recorded before Airwallex is called and settles on Airwallex's own status events.
 * A milestone counts as paid only when Airwallex reports the payout paid; a payout that fails, even
 * after it was paid, is posted back and the influencer is asked to fix their bank details.
 */
import { prisma } from "@/lib/db";
import { getAppOrigin } from "@/lib/billing";
import { markMovementFailed, markMovementSent, movementDone, openMovement, type MovementKind } from "@/lib/money-movements";
import { platformAccountId } from "@/lib/platform-accounts";
import type { DealTaxTransfer } from "@/lib/tax-transfers";
import {
  airwallexToken,
  checkoutSessionBody,
  createAirwallexCheckoutSession,
  createAirwallexPayout,
  createAirwallexWalletTransfer,
  fromAirwallexAmount,
  getAirwallexBalances,
  getAirwallexCheckoutSession,
  parseAirwallexMovementEvent,
} from "@/lib/providers/airwallex";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";

async function auth() {
  const settings = await loadAirwallexConfig();
  if (!settings) return { ok: false as const, error: "Airwallex is not connected. Nothing was charged." };
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  if (!login.ok) return login;
  return { ok: true as const, baseUrl: settings.baseUrl, token: login.token };
}

// ---------- business payment ----------

/**
 * Open (or reopen) Airwallex's payment page for a funded deal. An open page that has not expired is
 * reused; an expired one is replaced with a fresh page for the same amount.
 */
export async function openAirwallexDeposit(input: { fundingId: string; amountCents: number; email?: string }) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: input.fundingId }, select: { id: true, title: true, currency: true, status: true } });
  if (!funding || funding.status !== "awaiting_provider") return { ok: false as const, error: "This funding is not waiting for a payment. Nothing was charged." };
  const session = await auth();
  if (!session.ok) return session;
  const open = await prisma.fundingDeposit.findMany({
    where: { fundingId: funding.id, status: "gateway_opened", method: "card" },
    orderBy: { createdAt: "desc" },
  });
  for (const deposit of open) {
    if (deposit.amountCents !== input.amountCents) continue;
    const read = await getAirwallexCheckoutSession({ ...session, sessionId: deposit.reference });
    if (read.ok && read.status === "ACTIVE" && read.url.startsWith("https://")) return { ok: true as const, reference: deposit.reference, url: read.url };
  }
  const { getAirwallexMainAccountId } = await import("@/lib/providers/airwallex");
  const main = await getAirwallexMainAccountId(session);
  if (!main.ok) return { ok: false as const, error: `${main.error} Nothing was charged.` };
  const origin = getAppOrigin();
  const created = await createAirwallexCheckoutSession({
    ...session,
    body: checkoutSessionBody({
      // The Collaboration account is the main Influrios account.
      holdingAccountId: main.accountId,
      requestId: `deposit_${funding.id}_${open.length + 1}`,
      fundingId: funding.id,
      amountMinor: input.amountCents,
      currency: funding.currency,
      title: funding.title,
      successUrl: `${origin}/payments?returned=1&funding=${encodeURIComponent(funding.id)}`,
      backUrl: `${origin}/payments?funding=${encodeURIComponent(funding.id)}`,
    }),
  });
  if (!created.ok) return created;
  await prisma.fundingDeposit.create({
    data: { fundingId: funding.id, method: "card", status: "gateway_opened", amountCents: input.amountCents, currency: funding.currency, reference: created.sessionId },
  });
  return { ok: true as const, reference: created.sessionId, url: created.url };
}

type PaymentEvent = { eventId: string; name: string; paymentIntentId: string; fundingId: string; amountCents: number; currency: string };

function paymentEvent(body: string): PaymentEvent | null {
  try {
    const parsed = JSON.parse(body) as { id?: unknown; name?: unknown; data?: { object?: Record<string, unknown> } };
    const object = parsed.data?.object ?? {};
    const metadata = (object.metadata ?? {}) as Record<string, unknown>;
    const currency = String(object.currency ?? "").toUpperCase();
    const fundingId = String(metadata.fundingId ?? object.merchant_order_id ?? "");
    if (!parsed.id || !fundingId || !/^[A-Z]{3}$/.test(currency)) return null;
    return {
      eventId: String(parsed.id),
      name: String(parsed.name ?? ""),
      paymentIntentId: String(object.id ?? ""),
      fundingId,
      amountCents: fromAirwallexAmount(object.amount, currency),
      currency,
    };
  } catch {
    return null;
  }
}

/**
 * A succeeded payment for a deal: checked against the open deposit (same deal, currency and amount),
 * then the hold is posted, the deposit confirmed and the deal's tax moved to the Tax account.
 */
export async function applyAirwallexPayment(body: string) {
  const event = paymentEvent(body);
  if (!event) return { handled: false as const };
  if (event.fundingId.startsWith("peer_")) {
    // A member's share of the fees on a paired collaboration (no business, no deal hold).
    if (event.name !== "payment_intent.succeeded") return { handled: true as const, result: "ignored" };
    const member = await prisma.peerCollaborationMember.findFirst({ where: { paymentRef: event.fundingId } });
    if (!member) return { handled: true as const, result: "unknown_peer_payment" };
    if (event.currency !== "USD" || event.amountCents !== member.chargeCents + member.taxCents) {
      await prisma.auditLog
        .create({ data: { actor: "airwallex", action: "airwallex.peer_payment_mismatch", objectType: "PeerCollaborationMember", objectId: member.id, after: event as never } })
        .catch(() => undefined);
      return { handled: true as const, result: "mismatch" };
    }
    const { confirmPeerPayment } = await import("@/lib/peer-collaboration");
    const confirmed = await confirmPeerPayment({ memberId: member.id, gateway: "airwallex", paymentRef: event.fundingId });
    return { handled: true as const, result: confirmed.ok ? "peer_paid" : "peer_failed" };
  }
  if (event.name !== "payment_intent.succeeded") return { handled: true as const, result: "ignored" };
  const deposit = await prisma.fundingDeposit.findFirst({
    where: { fundingId: event.fundingId, method: "card", status: { in: ["gateway_opened", "confirmed"] } },
    orderBy: { createdAt: "desc" },
  });
  if (!deposit) return { handled: true as const, result: "no_deposit" };
  if (deposit.currency.toUpperCase() !== event.currency || deposit.amountCents !== event.amountCents) {
    await prisma.auditLog
      .create({ data: { actor: "airwallex", action: "airwallex.payment_mismatch", objectType: "FundingDeposit", objectId: deposit.id, after: event as never } })
      .catch(() => undefined);
    return { handled: true as const, result: "mismatch" };
  }
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: event.fundingId }, select: { grossCents: true } });
  if (!funding) return { handled: true as const, result: "no_funding" };
  const { applyMarketplaceEvent } = await import("@/lib/marketplace-ledger");
  // The ledger holds the deal amount; the business's tax on top is moved to the Tax account below.
  const held = await applyMarketplaceEvent({
    provider: "airwallex",
    eventId: event.eventId,
    eventType: "funding.held",
    fundingId: event.fundingId,
    amountCents: funding.grossCents,
    currency: deposit.currency,
  });
  if (deposit.status !== "confirmed") {
    await prisma.fundingDeposit.update({ where: { id: deposit.id }, data: { status: "confirmed", confirmedBy: "airwallex", confirmedAt: new Date() } });
  }
  if (event.paymentIntentId) {
    await prisma.collaborationFunding.update({ where: { id: event.fundingId }, data: { providerPaymentId: event.paymentIntentId } }).catch(() => undefined);
  }
  const { moveDealTaxToTaxAccount } = await import("@/lib/tax-transfers");
  await moveDealTaxToTaxAccount(event.fundingId).catch(() => undefined);
  return { handled: true as const, result: held.applied ? "held" : held.result };
}

// ---------- wallet transfers (tax, fees) ----------

export async function walletTransfer(input: {
  kind: MovementKind;
  toRole: string;
  destination: string;
  amountCents: number;
  currency: string;
  fundingId?: string;
  subscriptionRef?: string;
  fromRole?: string;
  milestoneId?: string;
  key: string;
  reason: import("@/lib/providers/airwallex").AirwallexTransferReason;
  reference: string;
  details?: Record<string, unknown>;
}) {
  const row = await openMovement({
    gateway: "airwallex",
    kind: input.kind,
    fromRole: input.fromRole ?? "COLLABORATION",
    toRole: input.toRole,
    toAccountId: input.destination,
    fundingId: input.fundingId,
    subscriptionRef: input.subscriptionRef,
    milestoneId: input.milestoneId,
    amountCents: input.amountCents,
    currency: input.currency,
    idempotencyKey: `airwallex:${input.key}`,
    details: input.details,
  });
  if (movementDone(row)) return { ok: true as const, transferId: row.externalRef, movementId: row.id };
  const session = await auth();
  // A role saved as the main account itself (e.g. Subscription = the main account): the money is already
  // there, so nothing is sent and the movement is recorded as settled in place.
  if (session.ok) {
    const { getAirwallexMainAccountId } = await import("@/lib/providers/airwallex");
    const main = await getAirwallexMainAccountId(session);
    if (main.ok && main.accountId === input.destination) {
      await markMovementSent(row.id, `same-account:${row.id}`, true);
      return { ok: true as const, transferId: `same-account:${row.id}`, movementId: row.id };
    }
  }
  if (!session.ok) return session;
  const sent = await createAirwallexWalletTransfer({
    ...session,
    requestId: input.key,
    destination: input.destination,
    amountMinor: input.amountCents,
    currency: input.currency,
    reason: input.reason,
    reference: input.reference,
  });
  if (!sent.ok) {
    await markMovementFailed(row.id, sent.error);
    return sent;
  }
  // Settled when Airwallex reports connected_account_transfer.settled.
  await markMovementSent(row.id, sent.transferId, sent.status.toUpperCase() === "SETTLED");
  return { ok: true as const, transferId: sent.transferId, movementId: row.id };
}

/** One party's deal tax, Collaboration → Tax account, with the tax details on the movement. */
export async function moveTaxOnAirwallex(input: { fundingId: string; transfer: DealTaxTransfer }) {
  const tax = await platformAccountId("airwallex", "TAX");
  if (!tax) return { ok: false as const, error: "The Airwallex Tax account is not set." };
  const { dealTaxKey } = await import("@/lib/tax-transfers");
  const key = dealTaxKey(input.fundingId, input.transfer.party, input.transfer.details.agreementVersion).replace(/:/g, "_");
  const sent = await walletTransfer({
    kind: "tax_transfer",
    toRole: "TAX",
    destination: tax,
    amountCents: input.transfer.amountCents,
    currency: input.transfer.currency,
    fundingId: input.fundingId,
    key,
    reason: "transfer_to_own_account",
    reference: `Tax ${input.transfer.party} ${input.fundingId}`,
    details: input.transfer.details,
  });
  if (!sent.ok) return sent;
  if (!sent.transferId) return { ok: true as const, transferId: "" };
  // One tax entry per transfer (unique on provider, event, kind and party), so a retry adds nothing.
  await prisma.ledgerEntry
    .create({
      data: {
        fundingId: input.fundingId,
        kind: "tax_transferred",
        party: input.transfer.party,
        accountPurpose: "TAX",
        amountCents: input.transfer.amountCents,
        provider: "airwallex",
        eventId: sent.transferId,
        detailsJson: { ...input.transfer.details, transferId: sent.transferId, toAccount: tax } as never,
      },
    })
    .catch(() => undefined);
  return { ok: true as const, transferId: sent.transferId };
}

/**
 * Earned fees not yet in Operations, moved wallet to wallet. One transfer at a time per deal: while
 * one is on its way nothing more is sent, and the hourly sweep sends the rest once it has settled.
 */
export async function settleAirwallexFees(fundingId: string) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: fundingId }, select: { id: true, currency: true } });
  if (!funding) return { ok: false as const, error: "Funding not found." };
  const inFlight = await prisma.moneyMovement.count({ where: { gateway: "airwallex", fundingId, kind: "fee_transfer", status: { in: ["pending", "sent"] } } });
  if (inFlight > 0) return { ok: true as const, sentCents: 0 };
  const { unsettledFeeCents } = await import("@/lib/stripe-release");
  const fees = Math.max(0, await unsettledFeeCents(fundingId));
  if (fees === 0) return { ok: true as const, sentCents: 0 };
  const operations = await platformAccountId("airwallex", "OPERATIONS");
  if (!operations) return { ok: false as const, error: "The Airwallex Operations account is not set." };
  const settledCount = await prisma.moneyMovement.count({ where: { gateway: "airwallex", fundingId, kind: "fee_transfer" } });
  const sent = await walletTransfer({
    kind: "fee_transfer",
    toRole: "OPERATIONS",
    destination: operations,
    amountCents: fees,
    currency: funding.currency,
    fundingId,
    key: `ops_${fundingId}_${settledCount + 1}`.slice(0, 50),
    reason: "transfer_to_own_account",
    reference: `Fees ${fundingId}`,
  });
  return sent.ok ? { ok: true as const, sentCents: fees } : sent;
}

/** Deals on Airwallex with earned fees still to move to Operations (hourly retry). */
export async function sweepAirwallexFees(limit = 20) {
  const owed = await prisma.collaborationFunding.findMany({
    where: { providerCode: "airwallex", entries: { some: { kind: "fee_eligible" } } },
    select: { id: true },
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
  for (const row of owed) await settleAirwallexFees(row.id).catch(() => undefined);
}

// ---------- milestone release ----------

/** The Collaboration account's available balance in a currency, in minor units; null when it cannot be read. */
async function holdingAvailable(currency: string) {
  const session = await auth();
  if (!session.ok) return null;
  const read = await getAirwallexBalances(session);
  if (!read.ok) return null;
  return read.balances.find((row) => row.currency === currency.toUpperCase())?.availableCents ?? 0;
}

type Recipient = { slug: string; amountCents: number };

async function recipientAccount(slug: string) {
  const creator = await prisma.creator.findUnique({ where: { slug }, select: { id: true } });
  if (!creator) return null;
  const link = await prisma.payoutGatewayAccount.findUnique({ where: { creatorId_gateway: { creatorId: creator.id, gateway: "airwallex" } } });
  return link?.beneficiaryId && link.status !== "RESTRICTED" ? link : null;
}

/**
 * Release one milestone: each influencer's net amount to their bank, and the milestone's fees to
 * Operations. Sends nothing while the Collaboration account does not yet hold enough available money, so a payment
 * Airwallex still holds back is never paid out early. A team milestone pays each member their share.
 */
export async function releaseMilestoneOnAirwallex(input: {
  fundingId: string;
  milestoneId: string;
  amountCents: number;
  shares?: { label: string; amountCents: number }[];
}) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: input.fundingId } });
  if (!funding) return { ok: false as const, error: "Funding not found." };
  const recipients: Recipient[] = input.shares?.length
    ? input.shares.filter((share) => share.amountCents > 0).map((share) => ({ slug: share.label, amountCents: share.amountCents }))
    : [{ slug: funding.creatorSlug, amountCents: input.amountCents }];
  const team = recipients.length > 1 || Boolean(input.shares?.length);
  const accounts = new Map<string, NonNullable<Awaited<ReturnType<typeof recipientAccount>>>>();
  for (const recipient of recipients) {
    const link = await recipientAccount(recipient.slug);
    if (!link) return { ok: false as const, error: `${recipient.slug} has not finished Airwallex payout setup. Nothing was sent.` };
    accounts.set(recipient.slug, link);
  }
  const keyFor = (slug: string) => (team ? `pay_${input.milestoneId}_${slug}` : `pay_${input.milestoneId}`).slice(0, 50);
  const sentAlready = await prisma.moneyMovement.findMany({
    where: { idempotencyKey: { in: recipients.map((row) => `airwallex:${keyFor(row.slug)}`) } },
  });
  const stillToPay = recipients
    .filter((row) => !sentAlready.some((done) => done.idempotencyKey === `airwallex:${keyFor(row.slug)}` && movementDone(done)))
    .reduce((sum, row) => sum + row.amountCents, 0);
  // As on Stripe (where a payout is tied to its deal's own charge), the deal's own payment must have
  // settled before any of it is paid out; a balance made of other deals' money is not enough.
  if (stillToPay > 0) {
    if (!funding.providerPaymentId) return { ok: false as const, waiting: true, error: "The deal's payment is not recorded yet. Nothing was sent." };
    const payAuth = await auth();
    if (!payAuth.ok) return payAuth;
    const { airwallexPaymentSettled, getAirwallexFundingStatus } = await import("@/lib/providers/airwallex");
    const payment = await getAirwallexFundingStatus({ ...payAuth, paymentId: funding.providerPaymentId });
    if (!payment.ok) return { ok: false as const, error: `The deal's payment could not be checked: ${payment.error}` };
    if (!airwallexPaymentSettled(payment.attemptStatus)) {
      return { ok: false as const, waiting: true, error: "Waiting for Airwallex to settle the business payment for this deal. Nothing was sent." };
    }
  }
  const available = await holdingAvailable(funding.currency);
  if (available === null) return { ok: false as const, error: "Airwallex balances could not be read. Nothing was sent." };
  if (available < stillToPay) {
    return { ok: false as const, waiting: true, error: "Waiting for Airwallex to make the business payment available. Nothing was sent." };
  }
  const session = await auth();
  if (!session.ok) return session;

  // 1. Each influencer's net amount.
  const references: string[] = [];
  for (const recipient of recipients) {
    const link = accounts.get(recipient.slug)!;
    const payoutKey = keyFor(recipient.slug);
    const movement = await openMovement({
      gateway: "airwallex",
      kind: "influencer_payout",
      fromRole: "COLLABORATION",
      toRole: "INFLUENCER",
      toAccountId: link.externalAccountId,
      fundingId: funding.id,
      milestoneId: input.milestoneId,
      amountCents: recipient.amountCents,
      currency: funding.currency,
      idempotencyKey: `airwallex:${payoutKey}`,
      details: { creatorSlug: recipient.slug, beneficiaryId: link.beneficiaryId, accountType: link.accountType, milestoneTotalCents: input.amountCents },
    });
    if (movementDone(movement)) {
      references.push(movement.externalRef);
      continue;
    }
    if (link.accountType === "full") {
      // A full account holds its own money: move it to their wallet, then pay out from it.
      const toWallet = await createAirwallexWalletTransfer({
        ...session,
        requestId: `w${payoutKey}`.slice(0, 50),
        destination: link.externalAccountId,
        amountMinor: recipient.amountCents,
        currency: funding.currency,
        reason: "professional_business_services",
        reference: `Milestone ${input.milestoneId}`,
      });
      if (!toWallet.ok) {
        await markMovementFailed(movement.id, toWallet.error);
        return toWallet;
      }
    }
    const paid = await createAirwallexPayout({
      ...session,
      requestId: payoutKey,
      beneficiaryId: link.beneficiaryId,
      amountMinor: recipient.amountCents,
      currency: funding.currency,
      reference: `Influrios ${funding.title}`.slice(0, 140),
      reason: "professional_business_services",
      onBehalfOf: link.accountType === "full" ? link.externalAccountId : undefined,
      metadata: { fundingId: funding.id, milestoneId: input.milestoneId },
    });
    if (!paid.ok) {
      await markMovementFailed(movement.id, paid.error);
      return paid;
    }
    // Sent, not settled: the milestone is paid when Airwallex reports the payout paid.
    await markMovementSent(movement.id, paid.transferId, false);
    references.push(paid.transferId);
  }

  // 2. Fees already earned go to Operations now; this milestone's fees follow once its payout is paid.
  await settleAirwallexFees(funding.id);
  return { ok: true as const, reference: references.join(",") };
}

// ---------- status events ----------

async function notifyFailedPayout(fundingId: string, milestoneId: string, reason: string) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: fundingId }, select: { creatorSlug: true, title: true } });
  const creator = funding ? await prisma.creator.findUnique({ where: { slug: funding.creatorSlug }, select: { userId: true } }) : null;
  if (creator?.userId) {
    await prisma.accountNotice
      .upsert({
        where: { userId_kind_sourceId: { userId: creator.userId, kind: "payout_failed", sourceId: `payout_failed:${milestoneId}` } },
        create: {
          userId: creator.userId,
          kind: "payout_failed",
          sourceId: `payout_failed:${milestoneId}`,
          title: `Your payout for ${funding?.title ?? "a collaboration"} could not reach your bank`,
          detail: "Check your bank details on your payout account. The money is safe with Influrios and is sent again once fixed.",
          href: "/creator/earnings/airwallex",
        },
        update: { readAt: null, createdAt: new Date() },
      })
      .catch(() => undefined);
  }
  await prisma.auditLog
    .create({ data: { actor: "airwallex", action: "airwallex.payout_failed", objectType: "FundingMilestone", objectId: milestoneId, after: { fundingId, reason } } })
    .catch(() => undefined);
}

/**
 * Payout and wallet transfer status events. A paid payout posts the release; a failed one posts a
 * failure (or a return when it had been paid) and tells the influencer and admin. Settled fee and tax
 * transfers are marked settled; a failed one is marked failed for the hourly retry.
 */
export async function applyAirwallexMovementEvent(body: string) {
  const event = parseAirwallexMovementEvent(body);
  if (!event) return { handled: false as const };
  const row =
    (event.objectId ? await prisma.moneyMovement.findFirst({ where: { gateway: "airwallex", externalRef: event.objectId } }) : null) ??
    (event.requestId ? await prisma.moneyMovement.findUnique({ where: { idempotencyKey: `airwallex:${event.requestId}` } }) : null);
  if (!row) return { handled: true as const, result: "unknown_movement" };
  if (event.outcome === "in_progress") return { handled: true as const, result: "in_progress" };
  const { applyMarketplaceEvent } = await import("@/lib/marketplace-ledger");
  if (event.outcome === "settled") {
    if (row.status !== "settled") {
      await prisma.moneyMovement.update({ where: { id: row.id }, data: { status: "settled", settledAt: new Date(), failureReason: "" } });
    }
    if (row.kind === "influencer_payout" && row.milestoneId) {
      // The milestone is paid once every influencer's payout for it is paid (one for a solo deal).
      const legs = await prisma.moneyMovement.findMany({
        where: { gateway: "airwallex", kind: "influencer_payout", milestoneId: row.milestoneId, status: { notIn: ["failed", "reversed"] } },
      });
      if (legs.every((leg) => leg.status === "settled")) {
        await applyMarketplaceEvent({
          provider: "airwallex",
          eventId: `release_${row.milestoneId}_${legs.map((leg) => leg.externalRef).sort().join("_")}`.slice(0, 180),
          eventType: "payout.released",
          fundingId: row.fundingId,
          amountCents: legs.reduce((sum, leg) => sum + leg.amountCents, 0),
          currency: row.currency,
          milestoneId: row.milestoneId,
        });
        await settleAirwallexFees(row.fundingId).catch(() => undefined);
      }
    }
    if (row.kind === "fee_transfer") {
      await applyMarketplaceEvent({ provider: "airwallex", eventId: event.eventId, eventType: "fee.settled", fundingId: row.fundingId, amountCents: row.amountCents, currency: row.currency });
    }
    return { handled: true as const, result: "settled" };
  }
  // Failed.
  const wasPaid = row.status === "settled";
  await prisma.moneyMovement.update({ where: { id: row.id }, data: { status: wasPaid ? "reversed" : "failed", failureReason: event.reason.slice(0, 500) || "Airwallex reported a failure." } });
  if (row.kind === "influencer_payout" && row.milestoneId) {
    await applyMarketplaceEvent({
      provider: "airwallex",
      eventId: event.eventId,
      eventType: wasPaid ? "payout.returned" : "payout.failed",
      fundingId: row.fundingId,
      amountCents: row.amountCents,
      currency: row.currency,
      milestoneId: row.milestoneId,
    });
    await notifyFailedPayout(row.fundingId, row.milestoneId, event.reason);
  }
  return { handled: true as const, result: wasPaid ? "returned" : "failed" };
}

// ---------- refunds ----------

/**
 * Refund the business on Airwallex, back to the payment they made. With no amount, everything still
 * held is refunded. The refund is a tracked movement; the ledger moves when Airwallex accepts it.
 */
export async function refundDealOnAirwallex(input: { fundingId: string; amountCents?: number; milestoneId?: string }) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: input.fundingId }, include: { entries: true } });
  if (!funding) return { ok: false as const, error: "Funding not found." };
  if (!funding.providerPaymentId) return { ok: false as const, error: "This deal has no Airwallex payment to refund." };
  const { ledgerMovements, reconcileLedger } = await import("@/lib/ledger");
  const held = reconcileLedger(ledgerMovements(funding.entries), funding.grossCents).heldCents;
  const amount = input.amountCents ?? held;
  if (!Number.isInteger(amount) || amount <= 0) return { ok: false as const, error: "Nothing is left to refund." };
  if (amount > held) return { ok: false as const, error: "The refund is larger than what Influrios still holds. Nothing was refunded." };
  const earlier = await prisma.moneyMovement.count({ where: { gateway: "airwallex", fundingId: funding.id, kind: "refund" } });
  const key = `refund_${funding.id}_${earlier + 1}`.slice(0, 50);
  const row = await openMovement({
    gateway: "airwallex",
    kind: "refund",
    fromRole: "COLLABORATION",
    toRole: "BUSINESS",
    toAccountId: "",
    fundingId: funding.id,
    milestoneId: input.milestoneId,
    amountCents: amount,
    currency: funding.currency,
    idempotencyKey: `airwallex:${key}`,
    details: { paymentIntentId: funding.providerPaymentId, heldCents: held },
  });
  if (movementDone(row)) return { ok: true as const, reference: row.externalRef };
  const session = await auth();
  if (!session.ok) return session;
  const { refundAirwallexPayment } = await import("@/lib/providers/airwallex");
  const sent = await refundAirwallexPayment({
    ...session,
    paymentId: funding.providerPaymentId,
    requestId: key,
    amountCents: amount,
    currency: funding.currency,
    metadata: { fundingId: funding.id, movementId: row.id, ...(input.milestoneId ? { milestoneId: input.milestoneId } : {}) },
  });
  if (!sent.ok) {
    await markMovementFailed(row.id, sent.error);
    return sent;
  }
  await markMovementSent(row.id, sent.refundId, false);
  return { ok: true as const, reference: sent.refundId };
}

/**
 * The share of the deal's tax that belongs to a refund goes back from the Tax account to the Collaboration account, so
 * the Tax account only keeps tax on money Influrios kept. If Airwallex refuses the transfer, the movement
 * stays failed and shows on reconciliation with the amount to move by hand.
 */
export async function reverseDealTaxOnAirwallex(input: { fundingId: string; refundCents: number; refundRef: string }) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: input.fundingId }, select: { id: true, grossCents: true, currency: true } });
  if (!funding || funding.grossCents <= 0) return { ok: true as const, reversedCents: 0 };
  const rows = await prisma.moneyMovement.findMany({ where: { gateway: "airwallex", fundingId: funding.id, kind: { in: ["tax_transfer", "tax_reversal"] } } });
  const moved = rows.filter((row) => row.kind === "tax_transfer" && movementDone(row)).reduce((sum, row) => sum + row.amountCents, 0);
  const reversed = rows.filter((row) => row.kind === "tax_reversal" && row.status !== "failed").reduce((sum, row) => sum + row.amountCents, 0);
  const share = Math.min(Math.round((moved * input.refundCents) / funding.grossCents), moved - reversed);
  if (share <= 0) return { ok: true as const, reversedCents: 0 };
  const tax = await platformAccountId("airwallex", "TAX");
  const key = `taxrev_${input.refundRef}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 50);
  const row = await openMovement({
    gateway: "airwallex",
    kind: "tax_reversal",
    fromRole: "TAX",
    toRole: "COLLABORATION",
    toAccountId: "",
    fundingId: funding.id,
    amountCents: share,
    currency: funding.currency,
    idempotencyKey: `airwallex:${key}`,
    details: { refundRef: input.refundRef, refundCents: input.refundCents, taxMovedCents: moved, alreadyReversedCents: reversed, fromAccount: tax },
  });
  if (movementDone(row)) return { ok: true as const, reversedCents: share };
  const session = await auth();
  if (!session.ok || !tax) {
    await markMovementFailed(row.id, !tax ? "The Airwallex Tax account is not set." : session.ok ? "" : session.error);
    return { ok: false as const, error: "The tax share could not be moved back. It is listed on reconciliation." };
  }
  const { createAirwallexWalletTransfer, getAirwallexMainAccountId } = await import("@/lib/providers/airwallex");
  const main = await getAirwallexMainAccountId(session);
  // The Tax account is another account in the organisation: the transfer is made logged in as it.
  const { airwallexSessionFor } = await import("@/lib/providers/airwallex-config");
  const taxSession = await airwallexSessionFor(tax);
  const sent = !main.ok
    ? main
    : !taxSession.ok
      ? taxSession
      : await createAirwallexWalletTransfer({
        baseUrl: taxSession.baseUrl,
        token: taxSession.token,
        requestId: key,
        destination: main.accountId,
        amountMinor: share,
        currency: funding.currency,
        reason: "transfer_to_own_account",
        reference: `Tax back for refund ${input.refundRef}`.slice(0, 140),
      });
  if (!sent.ok) {
    await markMovementFailed(row.id, `Move ${share} (minor units) from the Tax account to the main account by hand: ${sent.error}`);
    return { ok: false as const, error: sent.error };
  }
  await markMovementSent(row.id, sent.transferId, false);
  await prisma.ledgerEntry
    .create({
      data: {
        fundingId: funding.id,
        kind: "tax_reversed",
        party: "deal",
        accountPurpose: "TAX",
        amountCents: share,
        provider: "airwallex",
        eventId: sent.transferId,
        detailsJson: { refundRef: input.refundRef, refundCents: input.refundCents, taxMovedCents: moved, transferId: sent.transferId } as never,
      },
    })
    .catch(() => undefined);
  return { ok: true as const, reversedCents: share };
}

/** Refund events: accepted posts the refund to the ledger and moves the tax share back; failed is flagged. */
export async function applyAirwallexRefundEvent(body: string) {
  const { parseAirwallexRefundEvent } = await import("@/lib/providers/airwallex");
  const event = parseAirwallexRefundEvent(body);
  if (!event) return { handled: false as const };
  const row =
    (event.refundId ? await prisma.moneyMovement.findFirst({ where: { gateway: "airwallex", kind: "refund", externalRef: event.refundId } }) : null) ??
    (event.requestId ? await prisma.moneyMovement.findUnique({ where: { idempotencyKey: `airwallex:${event.requestId}` } }) : null);
  if (!row || !row.fundingId) return { handled: true as const, result: "unknown_refund" };
  if (event.outcome === "in_progress") return { handled: true as const, result: "in_progress" };
  if (event.outcome === "failed") {
    await markMovementFailed(row.id, event.reason || "Airwallex could not refund the payment.");
    await prisma.auditLog
      .create({ data: { actor: "airwallex", action: "airwallex.refund_failed", objectType: "CollaborationFunding", objectId: row.fundingId, after: { refundId: event.refundId, reason: event.reason } } })
      .catch(() => undefined);
    return { handled: true as const, result: "failed" };
  }
  const amount = event.amountCents > 0 ? event.amountCents : row.amountCents;
  const { applyMarketplaceEvent } = await import("@/lib/marketplace-ledger");
  // accepted and settled both arrive; one ledger event per refund.
  const posted = await applyMarketplaceEvent({
    provider: "airwallex",
    eventId: `refund_${event.refundId || row.id}`,
    eventType: "payout.refunded",
    fundingId: row.fundingId,
    amountCents: amount,
    currency: event.currency || row.currency,
    milestoneId: row.milestoneId || undefined,
  });
  if (!posted.applied && posted.result !== "duplicate") {
    // The ledger refused this refund (policy, amount or milestone). Airwallex has the money moving, so the
    // movement stays open and admin sees it; no tax goes back until the ledger takes the refund.
    await prisma.auditLog
      .create({
        data: {
          actor: "airwallex",
          action: "airwallex.refund_unposted",
          objectType: "CollaborationFunding",
          objectId: row.fundingId,
          after: { refundId: event.refundId, amountCents: amount, currency: event.currency || row.currency, result: posted.result },
        },
      })
      .catch(() => undefined);
    return { handled: true as const, result: posted.result };
  }
  if (row.status !== "settled") {
    await prisma.moneyMovement.update({ where: { id: row.id }, data: { status: "settled", settledAt: new Date(), externalRef: event.refundId || row.externalRef } });
  }
  await reverseDealTaxOnAirwallex({ fundingId: row.fundingId, refundCents: amount, refundRef: event.refundId || row.id }).catch(() => undefined);
  return { handled: true as const, result: posted.applied ? "refunded" : posted.result };
}
