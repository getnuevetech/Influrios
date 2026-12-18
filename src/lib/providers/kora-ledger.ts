/**
 * Kora keeps one balance per currency and has no sub-accounts. The Influrios purposes (Collaboration,
 * Subscription, Operations, Tax) are kept apart in the ledger: a move between purposes is a MoneyMovement
 * booked as settled with an external ref of "ledger:<id>", and no money leaves Kora.
 */
import { prisma } from "@/lib/db";
import { markMovementSent, movementDone, openMovement, type MovementKind } from "@/lib/money-movements";
import type { SubscriptionGatewayOps } from "@/lib/subscription-charges";

export async function bookKoraLedgerMove(input: {
  kind: MovementKind;
  toRole: string;
  fromRole?: string;
  amountCents: number;
  currency: string;
  key: string;
  ref?: string;
  fundingId?: string;
  milestoneId?: string;
  reference?: string;
  details?: Record<string, unknown>;
}) {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) return { ok: false as const, error: "Nothing to move." };
  const row = await openMovement({
    gateway: "kora",
    kind: input.kind,
    fromRole: input.fromRole ?? "COLLABORATION",
    toRole: input.toRole,
    toAccountId: `ledger_${input.toRole.toLowerCase()}`,
    fundingId: input.fundingId,
    milestoneId: input.milestoneId,
    subscriptionRef: input.ref,
    amountCents: input.amountCents,
    currency: input.currency,
    idempotencyKey: `kora:${input.key}`,
    details: { ...(input.details ?? {}), ledgerOnly: true, ...(input.reference ? { reference: input.reference } : {}) },
  });
  if (movementDone(row)) return { ok: true as const, transferId: row.externalRef, movementId: row.id };
  const ref = `ledger:${row.id}`;
  await markMovementSent(row.id, ref, true);
  return { ok: true as const, transferId: ref, movementId: row.id };
}

async function payerCountry(chargeId: string) {
  const charge = await prisma.subscriptionCharge.findUnique({ where: { id: chargeId }, select: { userId: true } });
  if (!charge) return { userId: "", country: "" };
  const { buyerTaxCountry } = await import("@/lib/tax-settings");
  return { userId: charge.userId, country: await buyerTaxCountry(charge.userId).catch(() => "") };
}

export const koraSubscriptionOps: SubscriptionGatewayOps = {
  async openChargePage(charge) {
    const { openKoraCheckout } = await import("@/lib/providers/kora-checkout");
    const { getAppOrigin } = await import("@/lib/billing");
    const payer = await payerCountry(charge.id);
    const opened = await openKoraCheckout({
      purpose: "subscription",
      objectId: charge.id,
      userId: payer.userId,
      amountCents: charge.totalCents,
      currency: charge.currency,
      countryCode: payer.country,
      title: charge.title,
      email: charge.email,
      redirectUrl: `${getAppOrigin()}/account?tab=billing&paid=1`,
    });
    return opened.ok ? { ok: true, ref: opened.reference, url: opened.url } : opened;
  },
  async splitPaid(split) {
    const moves = [
      { kind: "subscription_transfer" as const, toRole: "SUBSCRIPTION", amountCents: split.netCents, key: `sub_${split.ref}` },
      { kind: "fee_transfer" as const, toRole: "OPERATIONS", amountCents: split.operationsCents ?? 0, key: `subops_${split.ref}` },
      { kind: "tax_transfer" as const, toRole: "TAX", amountCents: split.taxCents, key: `subtax_${split.ref}` },
    ];
    for (const move of moves) {
      if (move.amountCents <= 0) continue;
      const booked = await bookKoraLedgerMove({ ...move, currency: split.currency, ref: split.ref, details: split.details });
      if (!booked.ok) return booked;
    }
    return { ok: true };
  },
};
