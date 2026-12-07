/**
 * Money movements on a gateway. Each movement is recorded before the gateway is called, keyed by an
 * idempotency key, so a retry finds the same row and never moves money twice.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export const MOVEMENT_KINDS = ["tax_transfer", "influencer_payout", "fee_transfer", "subscription_transfer", "refund", "tax_reversal"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export type MovementStatus = "pending" | "sent" | "settled" | "failed" | "reversed";

export type MovementInput = {
  gateway: string;
  kind: MovementKind;
  fromRole: string;
  toRole: string;
  toAccountId?: string;
  fundingId?: string;
  milestoneId?: string;
  subscriptionRef?: string;
  amountCents: number;
  currency: string;
  idempotencyKey: string;
  details?: Record<string, unknown>;
};

/** Open (or find) the movement for this key. A settled or sent row is returned as is. */
export async function openMovement(input: MovementInput) {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error("A movement needs a positive amount.");
  const key = input.idempotencyKey.trim();
  if (!key) throw new Error("A movement needs an idempotency key.");
  const existing = await prisma.moneyMovement.findUnique({ where: { idempotencyKey: key } });
  if (existing) return existing;
  return prisma.moneyMovement.create({
    data: {
      gateway: input.gateway.trim().toLowerCase(),
      kind: input.kind,
      fromRole: input.fromRole,
      toRole: input.toRole,
      toAccountId: input.toAccountId ?? "",
      fundingId: input.fundingId ?? "",
      milestoneId: input.milestoneId ?? "",
      subscriptionRef: input.subscriptionRef ?? "",
      amountCents: input.amountCents,
      currency: input.currency.trim().toUpperCase(),
      idempotencyKey: key,
      detailsJson: (input.details ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });
}

/** True when the movement already reached the gateway and must not be sent again. */
export function movementDone(row: { status: string }) {
  return row.status === "sent" || row.status === "settled";
}

export async function markMovementSent(id: string, externalRef: string, settled = false) {
  return prisma.moneyMovement.update({
    where: { id },
    data: {
      status: settled ? "settled" : "sent",
      externalRef,
      failureReason: "",
      ...(settled ? { settledAt: new Date() } : {}),
    },
  });
}

export async function markMovementFailed(id: string, reason: string) {
  return prisma.moneyMovement.update({
    where: { id },
    data: { status: "failed", failureReason: reason.slice(0, 500) },
  });
}

export async function movementsForFunding(fundingId: string) {
  return prisma.moneyMovement.findMany({ where: { fundingId }, orderBy: { createdAt: "asc" } });
}
