/** A read-only list of every country's saved route slots and open deals. */
import type { PrismaClient } from "@prisma/client";
import { gatewayFamily } from "@/lib/payment-flows";

/** Deal states after which no more money moves on the deal. */
export const CLOSED_DEAL_STATUSES = ["released", "refunded", "completed", "cancelled", "returned"] as const;

export type RouteAuditRow = {
  countryCode: string;
  currency: string | null;
  collection: string | null;
  holding: string | null;
  payout: string | null;
  openDeals: number;
  slotsDiffer: boolean;
};

function clean(value: string | null | undefined) {
  const text = (value ?? "").trim().toLowerCase();
  return text || null;
}

/** True when the set slots name more than one gateway. "primary" is the old holding placeholder, not a gateway. */
export function slotsDiffer(slots: Array<string | null>): boolean {
  const families = new Set(slots.filter((slot): slot is string => Boolean(slot) && slot !== "primary").map(gatewayFamily));
  return families.size > 1;
}

export async function loadRouteAudit(db: Pick<PrismaClient, "countryActivationCorridor" | "collaborationJurisdiction" | "paymentCountryRoute" | "collaborationFunding">): Promise<RouteAuditRow[]> {
  const [corridors, jurisdictions, routes, open] = await Promise.all([
    db.countryActivationCorridor.findMany(),
    db.collaborationJurisdiction.findMany(),
    db.paymentCountryRoute.findMany({ include: { provider: { select: { code: true } } } }),
    db.collaborationFunding.groupBy({
      by: ["jurisdictionCode"],
      where: { status: { notIn: [...CLOSED_DEAL_STATUSES] } },
      _count: { _all: true },
    }),
  ]);
  const corridorBy = new Map(corridors.map((row) => [row.countryCode, row]));
  const jurisdictionBy = new Map(jurisdictions.map((row) => [row.code, row]));
  const routeBy = new Map(routes.map((row) => [row.countryCode, row]));
  const openBy = new Map(open.map((row) => [row.jurisdictionCode, row._count._all]));
  const codes = [...new Set([...corridorBy.keys(), ...jurisdictionBy.keys(), ...routeBy.keys(), ...openBy.keys()])].sort();
  return codes.map((countryCode) => {
    const collection = clean(corridorBy.get(countryCode)?.collectionProviderCode);
    const holding = clean(jurisdictionBy.get(countryCode)?.providerCode);
    const payout = clean(routeBy.get(countryCode)?.provider.code);
    return {
      countryCode,
      currency: corridorBy.get(countryCode)?.currency ?? jurisdictionBy.get(countryCode)?.currency ?? null,
      collection,
      holding,
      payout,
      openDeals: openBy.get(countryCode) ?? 0,
      slotsDiffer: slotsDiffer([collection, holding, payout]),
    };
  });
}
