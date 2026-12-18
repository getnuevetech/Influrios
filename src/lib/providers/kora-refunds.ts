/**
 * Kora refunds and deal tax.
 *
 * A refund goes back to the payment the business made (refunds/initiate, full or partial), as a tracked
 * MoneyMovement. The ledger moves when Kora confirms it (refund.success), and the matching share of the
 * deal's tax returns from the Tax bucket. Deal tax itself moves to the Tax bucket in the ledger: Kora has
 * one balance, so no money leaves Kora for it.
 */
import { prisma } from "@/lib/db";
import { markMovementFailed, markMovementSent, movementDone, openMovement } from "@/lib/money-movements";
import { koraRequest, type KoraEvent } from "@/lib/providers/kora";
import { loadKoraConfig } from "@/lib/providers/kora-config";
import type { KoraEventResult } from "@/lib/providers/kora-events";
import type { DealTaxTransfer } from "@/lib/tax-transfers";

/** The refund in the charge's local currency: same currency as is, USD at the rate the charge used. */
export function koraRefundLocalMinor(input: { amountCents: number; currency: string; charge: { localCurrency: string; minorPerUsd: number } }) {
  const currency = input.currency.toUpperCase();
  if (currency === input.charge.localCurrency.toUpperCase()) return input.amountCents;
  return Math.round((input.amountCents * input.charge.minorPerUsd) / 100);
}

/** Kora's references allow letters, digits, "_" and "-". */
function refundReference(base: string) {
  return base.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60);
}

/** Ask Kora to refund part or all of one paid charge. Nothing moves in the ledger until Kora confirms. */
export async function requestKoraRefund(input: {
  chargeReference: string;
  /** In the charge's app currency. */
  amountCents: number;
  movementKey: string;
  fundingId?: string;
  milestoneId?: string;
  reason: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; reference: string } | { ok: false; error: string }> {
  const charge = await prisma.koraCharge.findUnique({ where: { reference: input.chargeReference } });
  if (!charge || charge.status !== "paid") return { ok: false, error: "There is no paid Kora payment to refund." };
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > charge.amountCents) {
    return { ok: false, error: "The refund must be more than zero and no more than the payment. Nothing was refunded." };
  }
  const settings = await loadKoraConfig().catch(() => null);
  if (!settings) return { ok: false, error: "Kora is not connected. Nothing was refunded." };
  const localMinor = koraRefundLocalMinor({ amountCents: input.amountCents, currency: charge.currency, charge });
  const row = await openMovement({
    gateway: "kora",
    kind: "refund",
    fromRole: "COLLABORATION",
    toRole: "BUSINESS",
    fundingId: input.fundingId,
    milestoneId: input.milestoneId,
    amountCents: input.amountCents,
    currency: charge.currency,
    idempotencyKey: `kora:${input.movementKey}`,
    details: { chargeReference: charge.reference, localCurrency: charge.localCurrency, localMinor, reason: input.reason.slice(0, 200) },
  });
  if (movementDone(row)) return { ok: true, reference: row.externalRef };
  const attempts = await prisma.auditLog.count({ where: { action: "kora_refund_attempt", objectId: row.id } }).catch(() => 0);
  const reference = refundReference(`${input.movementKey}_${attempts + 1}`);
  await prisma.auditLog.create({ data: { actor: "kora", action: "kora_refund_attempt", objectType: "MoneyMovement", objectId: row.id, after: { reference } } }).catch(() => undefined);
  await prisma.moneyMovement.update({ where: { id: row.id }, data: { externalRef: reference, status: "pending", failureReason: "" } });
  const sent = await koraRequest<{ reference?: string; status?: string }>({
    baseUrl: settings.baseUrl,
    key: settings.secretKey,
    method: "POST",
    path: "refunds/initiate",
    fetchImpl: input.fetchImpl,
    body: {
      reference,
      payment_reference: charge.reference,
      transaction_reference: charge.koraReference || charge.reference,
      amount: localMinor / 100,
      reason: input.reason.slice(0, 150),
    },
  });
  if (!sent.ok) {
    await markMovementFailed(row.id, sent.error);
    return { ok: false, error: `Kora refused the refund: ${sent.error}` };
  }
  await markMovementSent(row.id, reference, false);
  return { ok: true, reference };
}

/** Refund the business on Kora. With no amount, everything Influrios still holds for the deal. */
export async function refundDealOnKora(input: { fundingId: string; amountCents?: number; milestoneId?: string; fetchImpl?: typeof fetch }) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: input.fundingId }, include: { entries: true } });
  if (!funding) return { ok: false as const, error: "Funding not found." };
  const charge = await prisma.koraCharge.findFirst({ where: { purpose: "funding", objectId: funding.id, status: "paid" }, orderBy: { paidAt: "asc" } });
  if (!charge) return { ok: false as const, error: "This deal has no Kora payment to refund." };
  const { ledgerMovements, reconcileLedger } = await import("@/lib/ledger");
  const held = reconcileLedger(ledgerMovements(funding.entries), funding.grossCents).heldCents;
  const amount = input.amountCents ?? held;
  if (!Number.isInteger(amount) || amount <= 0) return { ok: false as const, error: "Nothing is left to refund." };
  if (amount > held) return { ok: false as const, error: "The refund is larger than what Influrios still holds. Nothing was refunded." };
  const earlier = await prisma.moneyMovement.count({ where: { gateway: "kora", fundingId: funding.id, kind: "refund" } });
  return requestKoraRefund({
    chargeReference: charge.reference,
    amountCents: Math.min(amount, charge.amountCents),
    movementKey: `refund_${funding.id}_${earlier + 1}`,
    fundingId: funding.id,
    milestoneId: input.milestoneId,
    reason: `Influrios refund for ${funding.title}`,
    fetchImpl: input.fetchImpl,
  });
}

/** One party's deal tax, booked from Collaboration to the Tax bucket in the ledger. */
export async function moveTaxOnKora(input: { fundingId: string; transfer: DealTaxTransfer }) {
  const { dealTaxKey } = await import("@/lib/tax-transfers");
  const { bookKoraLedgerMove } = await import("@/lib/providers/kora-ledger");
  const key = dealTaxKey(input.fundingId, input.transfer.party, input.transfer.details.agreementVersion).replace(/:/g, "_");
  const booked = await bookKoraLedgerMove({
    kind: "tax_transfer",
    toRole: "TAX",
    amountCents: input.transfer.amountCents,
    currency: input.transfer.currency,
    fundingId: input.fundingId,
    key,
    details: input.transfer.details as Record<string, unknown>,
  });
  if (!booked.ok) return booked;
  await prisma.ledgerEntry
    .create({
      data: {
        fundingId: input.fundingId,
        kind: "tax_transferred",
        party: input.transfer.party,
        accountPurpose: "TAX",
        amountCents: input.transfer.amountCents,
        provider: "kora",
        eventId: booked.transferId,
        detailsJson: { ...input.transfer.details, transferId: booked.transferId, ledgerOnly: true } as never,
      },
    })
    .catch(() => undefined);
  return { ok: true as const, transferId: booked.transferId };
}

/** The refund's share of the deal tax goes back from the Tax bucket to Collaboration, in the ledger. */
export async function reverseDealTaxOnKora(input: { fundingId: string; refundCents: number; refundRef: string }) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: input.fundingId }, select: { id: true, grossCents: true, currency: true } });
  if (!funding || funding.grossCents <= 0) return { ok: true as const, reversedCents: 0 };
  const rows = await prisma.moneyMovement.findMany({ where: { gateway: "kora", fundingId: funding.id, kind: { in: ["tax_transfer", "tax_reversal"] } } });
  const moved = rows.filter((row) => row.kind === "tax_transfer" && movementDone(row)).reduce((sum, row) => sum + row.amountCents, 0);
  const reversed = rows.filter((row) => row.kind === "tax_reversal" && row.status !== "failed").reduce((sum, row) => sum + row.amountCents, 0);
  const share = Math.min(Math.round((moved * input.refundCents) / funding.grossCents), moved - reversed);
  if (share <= 0) return { ok: true as const, reversedCents: 0 };
  const { bookKoraLedgerMove } = await import("@/lib/providers/kora-ledger");
  const booked = await bookKoraLedgerMove({
    kind: "tax_reversal",
    fromRole: "TAX",
    toRole: "COLLABORATION",
    amountCents: share,
    currency: funding.currency,
    fundingId: funding.id,
    key: `taxrev_${input.refundRef}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60),
    details: { refundRef: input.refundRef, refundCents: input.refundCents, taxMovedCents: moved, alreadyReversedCents: reversed },
  });
  if (!booked.ok) return booked;
  await prisma.ledgerEntry
    .create({
      data: {
        fundingId: funding.id,
        kind: "tax_reversed",
        party: "deal",
        accountPurpose: "TAX",
        amountCents: share,
        provider: "kora",
        eventId: booked.transferId,
        detailsJson: { refundRef: input.refundRef, refundCents: input.refundCents, taxMovedCents: moved, ledgerOnly: true } as never,
      },
    })
    .catch(() => undefined);
  return { ok: true as const, reversedCents: share };
}

/** Signed refund.* events: success posts the refund to the ledger and returns the tax share; failure is flagged. */
export async function koraRefundEventHandler(event: KoraEvent): Promise<KoraEventResult> {
  if (!event.event.startsWith("refund.")) return { handled: false };
  const row = await prisma.moneyMovement.findFirst({ where: { gateway: "kora", kind: "refund", externalRef: { in: [event.reference, event.merchantReference].filter(Boolean) } } });
  if (!row) return { handled: true, ok: true, result: "unknown_refund" };
  if (event.event === "refund.failed" || event.status === "failed") {
    await markMovementFailed(row.id, String(event.data.message ?? "Kora could not refund the payment."));
    await prisma.auditLog
      .create({ data: { actor: "kora", action: "kora.refund_failed", objectType: "MoneyMovement", objectId: row.id, after: { reference: event.reference, fundingId: row.fundingId } } })
      .catch(() => undefined);
    return { handled: true, ok: true, result: "failed" };
  }
  if (event.event !== "refund.success" && event.status !== "success") return { handled: true, ok: true, result: "in_progress" };
  if (row.fundingId) {
    const { applyMarketplaceEvent } = await import("@/lib/marketplace-ledger");
    const posted = await applyMarketplaceEvent({
      provider: "kora",
      eventId: `refund_${row.externalRef || row.id}`,
      eventType: "payout.refunded",
      fundingId: row.fundingId,
      amountCents: row.amountCents,
      currency: row.currency,
      milestoneId: row.milestoneId || undefined,
    });
    if (!posted.applied && posted.result !== "duplicate") {
      // Kora has the money moving; the ledger refused it, so admin sees it and no tax goes back yet.
      await prisma.auditLog
        .create({ data: { actor: "kora", action: "kora.refund_unposted", objectType: "CollaborationFunding", objectId: row.fundingId, after: { reference: event.reference, result: posted.result } } })
        .catch(() => undefined);
      return { handled: true, ok: true, result: String(posted.result) };
    }
  }
  if (row.status !== "settled") await prisma.moneyMovement.update({ where: { id: row.id }, data: { status: "settled", settledAt: new Date() } });
  if (row.fundingId) await reverseDealTaxOnKora({ fundingId: row.fundingId, refundCents: row.amountCents, refundRef: row.externalRef || row.id }).catch(() => undefined);
  return { handled: true, ok: true, result: "refunded" };
}
