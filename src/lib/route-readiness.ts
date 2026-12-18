/**
 * Can a country route complete a deal? Collection, holding and payout must each point at a provider
 * that is switched on and set up. A route can be "Enabled" and still miss one of these.
 */
import { prisma } from "@/lib/db";
import { holdingGatewayCode } from "@/lib/payment-provider-adapter";

export type RouteReadinessInput = {
  countryCode: string;
  blockedReason: string | null;
  collectionProvider: string | null;
  holdingProvider: string | null;
  payoutGatewayActive: boolean;
};

export function routeMissing(
  input: RouteReadinessInput,
  ctx: { enabledGateways: Set<string>; readyHolding: Set<string>; dealChain?: Map<string, string[]> },
): string[] {
  if (input.blockedReason) return [];
  const missing: string[] = [];
  const collection = input.collectionProvider?.trim().toLowerCase() || "";
  if (!collection) missing.push("no collection provider");
  else if (!ctx.enabledGateways.has(collection)) missing.push(`collection provider ${collection} is off or not set up`);
  else {
    // The deal gateway must hold the main account and the Operations and Tax accounts.
    const chain = ctx.dealChain?.get(collection) ?? ctx.dealChain?.get(collection.split(/[_-]/)[0]);
    for (const gap of chain ?? []) missing.push(`${collection}: ${gap}`);
  }
  // A gateway with its own adapter holds the deals it collects, so the collection check above covers holding.
  if (!holdingGatewayCode(collection)) {
    const holding = input.holdingProvider?.trim().toLowerCase() || "";
    if (!holding) missing.push("no holding provider");
    else if (!ctx.readyHolding.has(holding)) missing.push(`holding provider ${holding} is not set up`);
  }
  if (!input.payoutGatewayActive) missing.push("no active payout gateway");
  return missing;
}

/** Everything routeMissing needs, read once. */
export async function loadRouteReadinessContext() {
  const [gateways, marketplace, facts] = await Promise.all([
    prisma.integrationProvider
      .findMany({ where: { kind: "payment", enabled: true }, select: { code: true, secretCipher: true } })
      .catch(() => []),
    import("@/lib/marketplace-ledger").then((mod) => mod.marketplaceConfig()).catch(() => null),
    import("@/lib/payment-flow-facts").then((mod) => mod.loadGatewayFacts()).catch(() => null),
  ]);
  const enabledGateways = new Set(
    gateways.filter((row) => Boolean(row.secretCipher)).map((row) => row.code.trim().toLowerCase()),
  );
  // A gateway's code and its family name ("stripe_collab" → "stripe") both identify it on a route.
  for (const code of [...enabledGateways]) enabledGateways.add(code.split(/[_-]/)[0]);
  const readyHolding = new Set(
    (marketplace?.providers ?? []).filter((row) => row.ready).map((row) => row.code.trim().toLowerCase()),
  );
  for (const code of [...readyHolding]) readyHolding.add(code.split(/[_-]/)[0]);
  const { chainMissing } = await import("@/lib/payment-flows");
  const dealChain = new Map<string, string[]>();
  for (const [code, row] of facts ?? []) {
    const gaps = chainMissing(row, "DEAL").filter((gap) => gap !== "gateway is off" && gap !== "API key not saved");
    dealChain.set(code, gaps);
  }
  return { enabledGateways, readyHolding, dealChain };
}

/** Every country route that cannot complete a deal, with what it is missing. */
export async function unreadyRoutes(): Promise<{ countryCode: string; missing: string[] }[]> {
  const { decidePaymentRoute } = await import("@/lib/payment-route");
  const { storedPayoutMethodList } = await import("@/lib/corridor-checkout");
  const [corridors, jurisdictions, routes, ctx] = await Promise.all([
    prisma.countryActivationCorridor.findMany(),
    prisma.collaborationJurisdiction.findMany(),
    prisma.paymentCountryRoute.findMany({ include: { provider: { select: { code: true, enabled: true } } } }),
    loadRouteReadinessContext(),
  ]);
  const corridorByCode = new Map(corridors.map((row) => [row.countryCode, row]));
  const jurisdictionByCode = new Map(jurisdictions.map((row) => [row.code, row]));
  const routeByCode = new Map(routes.map((row) => [row.countryCode, row]));
  const codes = [...new Set([...corridorByCode.keys(), ...jurisdictionByCode.keys(), ...routeByCode.keys()])];
  const out: { countryCode: string; missing: string[] }[] = [];
  for (const code of codes) {
    const corridor = corridorByCode.get(code);
    const jurisdiction = jurisdictionByCode.get(code);
    const route = routeByCode.get(code);
    const decision = decidePaymentRoute({
      countryCode: code,
      corridorActive: corridor?.active,
      corridorCurrency: corridor?.currency,
      corridorCollectionProvider: corridor?.collectionProviderCode,
      corridorPayoutMethods: storedPayoutMethodList(corridor?.payoutMethodsJson),
      jurisdictionCurrency: jurisdiction?.currency,
      jurisdictionMinorDigits: jurisdiction?.minorDigits,
      jurisdictionHoldingProvider: jurisdiction?.providerCode,
      jurisdictionProtectedPayments: jurisdiction?.protectedPaymentsEnabled,
      gatewayProvider: route?.provider.code,
      gatewayActive: route ? route.active && route.provider.enabled : null,
    });
    const missing = routeMissing(
      {
        countryCode: code,
        blockedReason: decision.blockedReason,
        collectionProvider: decision.collectionProvider ?? null,
        holdingProvider: jurisdiction?.providerCode ?? null,
        payoutGatewayActive: Boolean(route && route.active && route.provider.enabled),
      },
      ctx,
    );
    if (missing.length) out.push({ countryCode: code, missing });
  }
  return out.sort((a, b) => a.countryCode.localeCompare(b.countryCode));
}
