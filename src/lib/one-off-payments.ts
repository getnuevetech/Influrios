/**
 * One-off payments (paired collaboration fees, paid mentorship, extra campaign pages, featured placements) land in the
 * gateway's main account and the fee then moves to its Operations account. These have no tax line of
 * their own today, so nothing moves to Tax. Earlier payments that never moved are listed as owing.
 */
import { prisma } from "@/lib/db";

export type OneOffKind = "mentorship" | "campaign_credit" | "featured_placement";

export function oneOffRef(kind: OneOffKind, id: string) {
  return `${kind}:${id}`;
}

const ONE_OFF_LABELS: Record<OneOffKind, string> = {
  mentorship: "Mentorship fee",
  campaign_credit: "Campaign page fee",
  featured_placement: "Featured placement fee",
};

/** Move one paid fee from the main account to Operations. Safe to repeat: the key makes it run once. */
export async function moveOneOffFee(input: {
  gateway: string;
  kind: OneOffKind;
  id: string;
  amountCents: number;
  currency: string;
  chargeId?: string;
}) {
  const gateway = input.gateway.trim().toLowerCase();
  if (input.amountCents <= 0 || !gateway) return { ok: false as const, error: "Nothing to move." };
  const { platformAccountId } = await import("@/lib/platform-accounts");
  const destination = await platformAccountId(gateway, "OPERATIONS");
  if (!destination) return { ok: false as const, error: "The Operations account is not set; the fee stays in the main account." };
  const { moveOwnFunds } = await import("@/lib/providers");
  const ref = oneOffRef(input.kind, input.id);
  return moveOwnFunds(gateway, {
    kind: "fee_transfer",
    toRole: "OPERATIONS",
    destination,
    amountCents: input.amountCents,
    currency: input.currency,
    ref,
    key: `oneoff_${input.kind}_${input.id}`.slice(0, 120),
    reference: `${ONE_OFF_LABELS[input.kind]} ${input.id}`.slice(0, 140),
    chargeId: input.chargeId,
  });
}

export type OwingFee = { kind: OneOffKind; id: string; gateway: string; amountCents: number; currency: string; paidAt: Date };

/** Paid one-off fees whose move to Operations never went out. */
export async function oneOffFeesOwing(take = 200): Promise<OwingFee[]> {
  const [mentorship, credits, featured] = await Promise.all([
    prisma.mentorshipRequest.findMany({
      where: { paymentStatus: "paid", amountCents: { gt: 0 } },
      select: { id: true, paymentProvider: true, amountCents: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take,
    }),
    prisma.campaignPageCredit.findMany({
      where: { checkoutSessionId: { not: null }, amountCents: { gt: 0 }, NOT: { status: "refunded" } },
      select: { id: true, amountCents: true, currency: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take,
    }),
    prisma.featuredPlacement.findMany({
      where: { source: "purchase", status: "scheduled", amountCents: { gt: 0 }, gateway: { notIn: ["", "none"] } },
      select: { id: true, gateway: true, amountCents: true, currency: true, paidAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take,
    }),
  ]);
  const all: OwingFee[] = [
    ...mentorship.map((row) => ({
      kind: "mentorship" as const,
      id: row.id,
      gateway: (row.paymentProvider ?? "stripe").toLowerCase(),
      amountCents: row.amountCents,
      currency: "USD",
      paidAt: row.updatedAt,
    })),
    ...credits.map((row) => ({
      kind: "campaign_credit" as const,
      id: row.id,
      gateway: "stripe",
      amountCents: row.amountCents,
      currency: row.currency.toUpperCase(),
      paidAt: row.createdAt,
    })),
    ...featured.map((row) => ({
      kind: "featured_placement" as const,
      id: row.id,
      gateway: row.gateway.toLowerCase(),
      amountCents: row.amountCents,
      currency: row.currency.toUpperCase(),
      paidAt: row.paidAt ?? row.createdAt,
    })),
  ];
  if (all.length === 0) return [];
  const moved = await prisma.moneyMovement.findMany({
    where: {
      kind: "fee_transfer",
      status: { in: ["sent", "settled"] },
      subscriptionRef: { in: all.map((row) => oneOffRef(row.kind, row.id)) },
    },
    select: { subscriptionRef: true },
  });
  const done = new Set(moved.map((row) => row.subscriptionRef));
  return all.filter((row) => !done.has(oneOffRef(row.kind, row.id)));
}
