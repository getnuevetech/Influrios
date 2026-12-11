/**
 * Milestone release on Stripe (separate charges and transfers).
 *
 * The business's full payment sits in the Influrios platform balance (the Collaborations account).
 * When the business payment is confirmed, the deal's tax is transferred to the Influrios-owned Tax account.
 * When a milestone is released:
 *   1. the influencer's net amount is transferred to their Stripe connected account, and
 *   2. that milestone's platform fees (business + influencer share) are transferred to the
 *      Influrios-owned Operations connected account.
 * Every transfer is recorded as a money movement before Stripe is called.
 * Each transfer is tied to the original charge (source_transaction) and is posted to the ledger
 * only after Stripe returns the transfer object. Idempotency keys make retries safe.
 */
import { prisma } from "@/lib/db";
import { markMovementFailed, markMovementSent, movementDone, openMovement, type MovementInput } from "@/lib/money-movements";
import { GATEWAY_ACCOUNT_SELECT, gatewayAccountId } from "@/lib/payout-gateway-accounts";
import { platformAccountId } from "@/lib/platform-accounts";
import type { DealTaxTransfer } from "@/lib/tax-transfers";

const ACCOUNT = /^acct_[A-Za-z0-9]+$/;
const CHECKOUT_SESSION = /^cs_[A-Za-z0-9_]+$/;

export type StripeReleaseConfig =
  | { ok: true; secret: string; operationsAccountId: string }
  | { ok: false; reason: string };

/** Stripe key and Operations account are both required; otherwise releases stay external. */
export async function stripeReleaseConfig(): Promise<StripeReleaseConfig> {
  const { stripeCredentials } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials().catch(() => null);
  if (!creds?.ok) return { ok: false, reason: "Stripe is not connected." };
  const operations = await platformAccountId("stripe", "OPERATIONS");
  if (!ACCOUNT.test(operations)) return { ok: false, reason: "The Operations Stripe account is not set." };
  return { ok: true, secret: creds.secret, operationsAccountId: operations };
}

/** Body for POST /v1/transfers. Amounts are integer minor units. */
export function transferBody(input: {
  amountCents: number;
  currency: string;
  destination: string;
  chargeId: string;
  fundingId: string;
  milestoneId: string;
  purpose: "influencer_payout" | "platform_fees" | "tax";
}) {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error("A transfer needs a positive amount.");
  if (!ACCOUNT.test(input.destination)) throw new Error("The destination is not a Stripe connected account.");
  if (!/^(ch|py)_[A-Za-z0-9]+$/.test(input.chargeId)) throw new Error("The original charge is missing.");
  const body = new URLSearchParams();
  body.set("amount", String(input.amountCents));
  body.set("currency", input.currency.toLowerCase());
  body.set("destination", input.destination);
  body.set("source_transaction", input.chargeId);
  body.set("transfer_group", input.fundingId);
  body.set("metadata[fundingId]", input.fundingId);
  body.set("metadata[milestoneId]", input.milestoneId);
  body.set("metadata[purpose]", input.purpose);
  return body;
}

/** Unsettled milestone fees that are due to Operations, from posted ledger entries. */
export async function unsettledFeeCents(fundingId: string) {
  const { eligiblePlatformFeePosition } = await import("@/lib/payment-engine");
  const entries = await prisma.ledgerEntry.findMany({
    where: { fundingId },
    select: { kind: true, amountCents: true, party: true, milestoneId: true },
  });
  const position = eligiblePlatformFeePosition(entries);
  return (
    Math.max(0, position.eligibleBusinessCents - position.settledBusinessCents) +
    Math.max(0, position.eligibleInfluencerCents - position.settledInfluencerCents)
  );
}

async function chargeForFunding(fundingId: string, secret: string) {
  const deposit = await prisma.fundingDeposit.findFirst({
    where: { fundingId, status: "confirmed", method: { in: ["card", "ach_online", "bank_transfer"] } },
    orderBy: { confirmedAt: "desc" },
    select: { reference: true },
  });
  const session = deposit?.reference?.trim() ?? "";
  if (!CHECKOUT_SESSION.test(session)) return { ok: false as const, error: "No confirmed Stripe deposit for this funding." };
  const { stripeGet } = await import("@/lib/stripe-admin");
  const read = await stripeGet(`/v1/checkout/sessions/${session}?expand[]=payment_intent`, secret);
  if (!read.ok) return { ok: false as const, error: read.error };
  const intent = read.payload.payment_intent as { latest_charge?: unknown } | string | null;
  const charge = intent && typeof intent === "object" ? String(intent.latest_charge ?? "") : "";
  if (!charge) return { ok: false as const, error: "Stripe has no charge for this deposit yet." };
  return { ok: true as const, chargeId: charge };
}

/**
 * Record Stripe's own processing fee for a funded collaboration, read from the charge's balance
 * transaction. It is a cost, not platform revenue. Safe to call repeatedly: one entry per charge.
 */
export async function recordStripeProcessingFee(fundingId: string): Promise<{ ok: boolean; reason?: string }> {
  const { stripeCredentials, stripeGet } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials().catch(() => null);
  if (!creds?.ok) return { ok: false, reason: "Stripe is not connected." };
  const funding = await prisma.collaborationFunding.findUnique({
    where: { id: fundingId },
    select: { currency: true, entries: { where: { kind: "provider_fee" }, select: { id: true }, take: 1 } },
  });
  if (!funding) return { ok: false, reason: "Funding not found." };
  if (funding.entries.length) return { ok: true };
  const charge = await chargeForFunding(fundingId, creds.secret);
  if (!charge.ok) return { ok: false, reason: charge.error };
  const read = await stripeGet(`/v1/charges/${charge.chargeId}?expand[]=balance_transaction`, creds.secret);
  if (!read.ok) return { ok: false, reason: read.error };
  const bt = read.payload.balance_transaction as { fee?: unknown; currency?: unknown } | string | null;
  if (!bt || typeof bt !== "object") return { ok: false, reason: "Stripe has not settled this charge yet." };
  const fee = Number(bt.fee);
  // Only record it when Stripe settled in the deal's currency; a converted fee would mix currencies.
  if (String(bt.currency ?? "").toUpperCase() !== funding.currency.toUpperCase()) {
    return { ok: false, reason: "Stripe settled this charge in another currency." };
  }
  const { providerFeePosting } = await import("@/lib/payment-engine");
  const posting = providerFeePosting({ amountCents: fee, providerReference: charge.chargeId });
  if (!posting.ok) return { ok: false, reason: posting.error };
  await prisma.ledgerEntry
    .create({
      data: {
        fundingId,
        kind: "provider_fee",
        party: "provider",
        amountCents: fee,
        provider: "stripe",
        eventId: `processing_fee:${charge.chargeId}`,
      },
    })
    .catch(() => undefined);
  return { ok: true };
}

async function transfer(secret: string, body: URLSearchParams, idempotencyKey: string) {
  const { stripeApiRequest } = await import("@/lib/stripe-admin");
  return stripeApiRequest({ method: "POST", path: "/v1/transfers", secret, body, idempotencyKey });
}

/**
 * Record the movement, then transfer. A movement already sent returns its transfer id without calling
 * Stripe again. A Stripe transfer to a connected account settles on creation.
 */
async function trackedTransfer(
  secret: string,
  body: URLSearchParams,
  stripeKey: string,
  movement: Omit<MovementInput, "gateway" | "idempotencyKey" | "toAccountId" | "amountCents" | "currency">,
) {
  const row = await openMovement({
    ...movement,
    gateway: "stripe",
    idempotencyKey: `stripe:${stripeKey}`,
    toAccountId: body.get("destination") ?? "",
    amountCents: Number(body.get("amount")),
    currency: String(body.get("currency") ?? ""),
  });
  if (movementDone(row)) return { ok: true as const, id: row.externalRef, repeat: true };
  const sent = await transfer(secret, body, stripeKey);
  if (!sent.ok) {
    await markMovementFailed(row.id, sent.error);
    return sent;
  }
  await markMovementSent(row.id, sent.id, true);
  return { ok: true as const, id: sent.id, repeat: false };
}

/**
 * Transfer one party's deal tax from the platform balance (the Collaboration account) to the Tax account, tied to the
 * business charge, and post it to the ledger with the tax details. Safe to call repeatedly.
 */
export async function moveTaxOnStripe(input: { fundingId: string; transfer: DealTaxTransfer }) {
  const { stripeCredentials } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials().catch(() => null);
  if (!creds?.ok) return { ok: false as const, error: "Stripe is not connected." };
  const taxAccount = await platformAccountId("stripe", "TAX");
  if (!ACCOUNT.test(taxAccount)) return { ok: false as const, error: "The Tax Stripe account is not set." };
  const { dealTaxKey } = await import("@/lib/tax-transfers");
  const key = dealTaxKey(input.fundingId, input.transfer.party, input.transfer.details.agreementVersion);
  const existing = await prisma.moneyMovement.findUnique({ where: { idempotencyKey: `stripe:${key}` } });
  if (existing && movementDone(existing)) {
    await postTaxLedger({ fundingId: input.fundingId, transfer: input.transfer, transferId: existing.externalRef, details: existing.detailsJson, taxAccount: existing.toAccountId });
    return { ok: true as const, transferId: existing.externalRef };
  }
  const charge = await chargeForFunding(input.fundingId, creds.secret);
  if (!charge.ok) return charge;
  const body = transferBody({
    amountCents: input.transfer.amountCents,
    currency: input.transfer.currency,
    destination: taxAccount,
    chargeId: charge.chargeId,
    fundingId: input.fundingId,
    milestoneId: "",
    purpose: "tax",
  });
  body.set("metadata[taxParty]", input.transfer.party);
  body.set("metadata[taxType]", input.transfer.details.taxType.slice(0, 450));
  body.set("metadata[jurisdiction]", input.transfer.details.jurisdiction);
  if (input.transfer.details.rateBps != null) body.set("metadata[rateBps]", String(input.transfer.details.rateBps));
  body.set("metadata[taxableBaseCents]", String(input.transfer.details.taxableBaseCents));
  const sent = await trackedTransfer(creds.secret, body, key, {
    kind: "tax_transfer",
    fromRole: "COLLABORATION",
    toRole: "TAX",
    fundingId: input.fundingId,
    details: { ...input.transfer.details, chargeId: charge.chargeId },
  });
  if (!sent.ok) {
    await audit("tax_transfer_failed", input.fundingId, { party: input.transfer.party, amountCents: input.transfer.amountCents, error: sent.error });
    return { ok: false as const, error: sent.error };
  }
  await postTaxLedger({
    fundingId: input.fundingId,
    transfer: input.transfer,
    transferId: sent.id,
    details: { ...input.transfer.details, chargeId: charge.chargeId },
    taxAccount,
  });
  await audit("tax_transferred", input.fundingId, {
    party: input.transfer.party,
    amountCents: input.transfer.amountCents,
    transferId: sent.id,
    jurisdiction: input.transfer.details.jurisdiction,
  });
  return { ok: true as const, transferId: sent.id };
}

async function audit(action: string, objectId: string, after: Record<string, unknown>) {
  await prisma.auditLog
    .create({ data: { actor: "system", action, objectType: "CollaborationFunding", objectId, after: after as never } })
    .catch(() => undefined);
}

/** Send any milestone fees that are due but not yet with Operations. Safe to call repeatedly. */
export async function settleFeesToOperations(input: { fundingId: string; milestoneId: string; config?: StripeReleaseConfig }) {
  const config = input.config ?? (await stripeReleaseConfig());
  if (!config.ok) return { ok: false as const, error: config.reason };
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: input.fundingId } });
  if (!funding) return { ok: false as const, error: "Funding not found." };
  const due = await unsettledFeeCents(funding.id);
  if (due <= 0) return { ok: true as const, settledCents: 0 };
  const charge = await chargeForFunding(funding.id, config.secret);
  if (!charge.ok) return charge;
  const sent = await trackedTransfer(
    config.secret,
    transferBody({
      amountCents: due,
      currency: funding.currency,
      destination: config.operationsAccountId,
      chargeId: charge.chargeId,
      fundingId: funding.id,
      milestoneId: input.milestoneId,
      purpose: "platform_fees",
    }),
    `ops-${funding.id}-${due}-${input.milestoneId}`,
    { kind: "fee_transfer", fromRole: "COLLABORATION", toRole: "OPERATIONS", fundingId: funding.id, milestoneId: input.milestoneId },
  );
  if (!sent.ok) {
    await audit("operations_fee_transfer_failed", funding.id, { milestoneId: input.milestoneId, amountCents: due, error: sent.error });
    return { ok: false as const, error: sent.error };
  }
  const { applyMarketplaceEvent } = await import("@/lib/marketplace-ledger");
  await applyMarketplaceEvent({
    provider: funding.providerCode,
    eventId: sent.id,
    eventType: "fee.settled",
    fundingId: funding.id,
    amountCents: due,
    currency: funding.currency,
  });
  await audit("operations_fee_transferred", funding.id, { milestoneId: input.milestoneId, amountCents: due, transferId: sent.id });
  return { ok: true as const, settledCents: due, transferId: sent.id };
}

/**
 * Release one milestone: influencer net to their connected account, then the milestone's fees to
 * Operations. Returns execution "provider" when Stripe moved the money.
 */
export async function releaseMilestoneOnStripe(input: { fundingId: string; milestoneId: string; amountCents: number }) {
  const config = await stripeReleaseConfig();
  if (!config.ok) return { ok: false as const, error: config.reason, configured: false as const };
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: input.fundingId } });
  if (!funding) return { ok: false as const, error: "Funding not found.", configured: true as const };
  const creator = await prisma.creator.findUnique({
    where: { slug: funding.creatorSlug },
    select: { id: true, payoutGatewayAccounts: { select: GATEWAY_ACCOUNT_SELECT } },
  });
  const influencerAccount = gatewayAccountId(creator?.payoutGatewayAccounts, "stripe");
  if (!creator || !ACCOUNT.test(influencerAccount)) {
    return { ok: false as const, error: "The influencer has not finished Stripe payout setup.", configured: true as const };
  }
  // Stripe must report the influencer verified with payouts enabled before any money moves to them.
  const { refreshCreatorConnectStatus } = await import("@/lib/stripe-connect-status");
  const reading = await refreshCreatorConnectStatus(creator.id);
  if (!reading.ok || reading.status !== "VERIFIED") {
    return {
      ok: false as const,
      error: "Stripe has not verified the influencer's payout account yet. Nothing was transferred.",
      configured: true as const,
    };
  }
  const charge = await chargeForFunding(funding.id, config.secret);
  if (!charge.ok) return { ...charge, configured: true as const };
  const sent = await trackedTransfer(
    config.secret,
    transferBody({
      amountCents: input.amountCents,
      currency: funding.currency,
      destination: influencerAccount,
      chargeId: charge.chargeId,
      fundingId: funding.id,
      milestoneId: input.milestoneId,
      purpose: "influencer_payout",
    }),
    `inf-${input.milestoneId}-${input.amountCents}`,
    { kind: "influencer_payout", fromRole: "COLLABORATION", toRole: "INFLUENCER", fundingId: funding.id, milestoneId: input.milestoneId },
  );
  if (!sent.ok) {
    await audit("influencer_transfer_failed", funding.id, { milestoneId: input.milestoneId, amountCents: input.amountCents, error: sent.error });
    return { ok: false as const, error: sent.error, configured: true as const };
  }
  const { applyMarketplaceEvent } = await import("@/lib/marketplace-ledger");
  await applyMarketplaceEvent({
    provider: funding.providerCode,
    eventId: sent.id,
    eventType: "payout.released",
    fundingId: funding.id,
    amountCents: input.amountCents,
    currency: funding.currency,
    milestoneId: input.milestoneId,
  });
  await audit("influencer_transferred", funding.id, { milestoneId: input.milestoneId, amountCents: input.amountCents, transferId: sent.id });
  // Fees follow the payout; if this transfer fails it is retried by the release sweep.
  await settleFeesToOperations({ fundingId: funding.id, milestoneId: input.milestoneId, config });
  return { ok: true as const, reference: sent.id, execution: "provider" as const, configured: true as const };
}

/** One ledger entry per tax transfer, with the tax details. Safe to call again for the same transfer. */
async function postTaxLedger(input: {
  fundingId: string;
  transfer: DealTaxTransfer;
  transferId: string;
  details: unknown;
  taxAccount: string;
}) {
  if (!input.transferId) return;
  const where = {
    provider_eventId_kind_party: { provider: "stripe", eventId: input.transferId, kind: "tax_transferred", party: input.transfer.party },
  };
  const existing = await prisma.ledgerEntry.findUnique({ where }).catch(() => null);
  if (existing) return;
  const details = input.details && typeof input.details === "object" ? (input.details as Record<string, unknown>) : input.transfer.details;
  await prisma.ledgerEntry.create({
    data: {
      fundingId: input.fundingId,
      kind: "tax_transferred",
      party: input.transfer.party,
      accountPurpose: "TAX",
      amountCents: input.transfer.amountCents,
      provider: "stripe",
      eventId: input.transferId,
      detailsJson: { ...details, transferId: input.transferId, toAccount: input.taxAccount } as never,
    },
  });
}

/**
 * A Stripe deal refund takes its share of the deal's tax back from the Tax account, the same rule as
 * every gateway: share = tax moved × refund ÷ business payment, never more than what is still there. The
 * share is reversed from the deal's tax transfers (Stripe transfer reversals), oldest first. Safe to call
 * repeatedly for the same refund. A failed reversal stays as a failed movement for admin.
 */
export async function reverseDealTaxOnStripe(input: { fundingId: string; refundCents: number; refundRef: string }) {
  const funding = await prisma.collaborationFunding.findUnique({
    where: { id: input.fundingId },
    select: { id: true, grossCents: true, currency: true, providerCode: true },
  });
  if (!funding || funding.grossCents <= 0 || input.refundCents <= 0) return { ok: true as const, reversedCents: 0 };
  if (!(funding.providerCode ?? "").trim().toLowerCase().startsWith("stripe")) return { ok: true as const, reversedCents: 0 };
  const rows = await prisma.moneyMovement.findMany({
    where: { gateway: "stripe", fundingId: funding.id, kind: { in: ["tax_transfer", "tax_reversal"] } },
    orderBy: { createdAt: "asc" },
  });
  const transfers = rows.filter((row) => row.kind === "tax_transfer" && movementDone(row) && row.externalRef.startsWith("tr_"));
  const reversals = rows.filter((row) => row.kind === "tax_reversal" && row.status !== "failed" && row.fundingId === funding.id);
  const moved = transfers.reduce((sum, row) => sum + row.amountCents, 0);
  const forThisRefund = reversals
    .filter((row) => String((row.detailsJson as { refundRef?: unknown } | null)?.refundRef ?? "") === input.refundRef)
    .reduce((sum, row) => sum + row.amountCents, 0);
  const otherRefunds = reversals.reduce((sum, row) => sum + row.amountCents, 0) - forThisRefund;
  const share = Math.min(Math.round((moved * input.refundCents) / funding.grossCents), moved - otherRefunds);
  // The same refund again: only what is still missing for it is sent.
  if (share - forThisRefund <= 0) return { ok: true as const, reversedCents: Math.max(share, 0) };
  const { stripeApiRequest, stripeCredentials } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials().catch(() => null);
  const refundKey = input.refundRef.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60);
  // What is already taken back from each transfer, so a later refund reverses from what remains.
  const takenFrom = new Map<string, number>();
  for (const row of reversals) {
    const from = String((row.detailsJson as { transferId?: unknown } | null)?.transferId ?? "");
    takenFrom.set(from, (takenFrom.get(from) ?? 0) + row.amountCents);
  }
  let left = share - forThisRefund;
  let done = forThisRefund;
  const problems: string[] = [];
  for (const source of transfers) {
    if (left <= 0) break;
    const amount = Math.min(left, source.amountCents - (takenFrom.get(source.externalRef) ?? 0));
    if (amount <= 0) continue;
    left -= amount;
    const row = await openMovement({
      gateway: "stripe",
      kind: "tax_reversal",
      fromRole: "TAX",
      toRole: "COLLABORATION",
      toAccountId: "",
      fundingId: funding.id,
      amountCents: amount,
      currency: funding.currency,
      idempotencyKey: `stripe:taxrev:${refundKey}:${source.externalRef}`,
      details: { refundRef: input.refundRef, refundCents: input.refundCents, taxMovedCents: moved, transferId: source.externalRef, ...(source.detailsJson && typeof source.detailsJson === "object" ? { taxType: (source.detailsJson as { taxType?: unknown }).taxType, jurisdiction: (source.detailsJson as { jurisdiction?: unknown }).jurisdiction } : {}) },
    });
    if (movementDone(row)) {
      done += amount;
      continue;
    }
    if (!creds?.ok) {
      await markMovementFailed(row.id, "Stripe is not connected.");
      problems.push("Stripe is not connected.");
      continue;
    }
    const body = new URLSearchParams({ amount: String(amount) });
    body.set("metadata[purpose]", "deal_tax_refund_reversal");
    body.set("metadata[fundingId]", funding.id);
    body.set("metadata[refundRef]", input.refundRef.slice(0, 450));
    const sent = await stripeApiRequest({
      method: "POST",
      path: `/v1/transfers/${source.externalRef}/reversals`,
      secret: creds.secret,
      body,
      idempotencyKey: `taxrev-${refundKey}-${source.externalRef}`,
    });
    if (!sent.ok) {
      await markMovementFailed(row.id, `Take ${amount} (minor units) back from the Tax account by hand: ${sent.error}`);
      problems.push(sent.error);
      continue;
    }
    await markMovementSent(row.id, sent.id, true);
    done += amount;
    await prisma.ledgerEntry
      .create({
        data: {
          fundingId: funding.id,
          kind: "tax_reversed",
          party: "deal",
          accountPurpose: "TAX",
          amountCents: amount,
          provider: "stripe",
          eventId: sent.id,
          detailsJson: { refundRef: input.refundRef, refundCents: input.refundCents, taxMovedCents: moved, transferId: source.externalRef, reversalId: sent.id } as never,
        },
      })
      .catch(() => undefined);
  }
  if (problems.length) {
    await audit("tax_reversal_failed", funding.id, { refundRef: input.refundRef, shareCents: share, error: problems.join("; ").slice(0, 500) });
    return { ok: false as const, error: problems.join("; "), reversedCents: done };
  }
  return { ok: true as const, reversedCents: done };
}

/**
 * Move money Influrios collected in the platform balance (the Collaboration account) to one of its own
 * accounts (Operations for fees, Tax for tax), tied to the charge when known. Recorded as a money
 * movement first; safe to repeat with the same key.
 */
export async function transferPlatformFunds(input: {
  kind: "fee_transfer" | "tax_transfer";
  toRole: "OPERATIONS" | "TAX";
  destination: string;
  amountCents: number;
  currency: string;
  ref: string;
  key: string;
  chargeId?: string;
}) {
  if (!ACCOUNT.test(input.destination) || input.amountCents <= 0) return { ok: false as const, error: "Nothing to move." };
  const { stripeCredentials } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials().catch(() => null);
  if (!creds?.ok) return { ok: false as const, error: "Stripe is not connected." };
  const body = new URLSearchParams({ amount: String(input.amountCents), currency: input.currency.toLowerCase(), destination: input.destination });
  if (input.chargeId) body.set("source_transaction", input.chargeId);
  body.set("metadata[purpose]", input.kind);
  body.set("metadata[ref]", input.ref.slice(0, 450));
  return trackedTransfer(creds.secret, body, input.key, { kind: input.kind, fromRole: "COLLABORATION", toRole: input.toRole, subscriptionRef: input.ref });
}
