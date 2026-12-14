/**
 * Start over for every country except the US: clear each country's own gateway (collection and payout
 * slots) so countries can be set again by group or one by one. Gateways that come from a country group
 * stay. Fee rules, legal review, currency, payout methods and on/off stay as they are. The holding ledger
 * provider goes back to "primary" only where the country has no open deal. Deals already funded keep the
 * route they were funded on. A full copy of what is cleared is saved in the audit log first.
 */
import { prisma } from "@/lib/db";
import { CLOSED_DEAL_STATUSES } from "@/lib/route-audit";

/** Countries the reset never touches. */
export const RESET_KEEPS = ["US"] as const;

export const RESET_CONFIRM_WORD = "RESET";

export type ResetRow = {
  countryCode: string;
  gateway: string | null;
  payoutGateway: string | null;
  holding: string | null;
  holdingReset: boolean;
  openDeals: number;
};

export type ResetPreview = {
  rows: ResetRow[];
  openDeals: number;
  keptByGroup: string[];
};


/** What the reset would clear, country by country. Reads only. `only` and `keep` are for tests. */
export async function previewNonUsReset(only?: string[], keep: readonly string[] = RESET_KEEPS): Promise<ResetPreview> {
  const inScope = (code: string) => !only || only.includes(code);
  const kept = (code: string) => keep.includes(code);
  const [corridors, routes, jurisdictions, open] = await Promise.all([
    prisma.countryActivationCorridor.findMany({
      select: { countryCode: true, collectionProviderCode: true, gatewaySource: true },
    }),
    prisma.paymentCountryRoute.findMany({ include: { provider: { select: { code: true } } } }),
    prisma.collaborationJurisdiction.findMany({ select: { code: true, providerCode: true } }),
    prisma.collaborationFunding.groupBy({
      by: ["jurisdictionCode"],
      where: { status: { notIn: [...CLOSED_DEAL_STATUSES] } },
      _count: { _all: true },
    }),
  ]);
  const corridorBy = new Map(corridors.map((row) => [row.countryCode, row]));
  const routeBy = new Map(routes.map((row) => [row.countryCode, row]));
  const holdingBy = new Map(jurisdictions.map((row) => [row.code, row.providerCode]));
  const openBy = new Map(open.map((row) => [row.jurisdictionCode, row._count._all]));
  const keptByGroup = corridors
    .filter((row) => inScope(row.countryCode) && !kept(row.countryCode) && row.gatewaySource === "group" && row.collectionProviderCode)
    .map((row) => row.countryCode)
    .sort();
  const codes = [...new Set([...corridorBy.keys(), ...routeBy.keys(), ...holdingBy.keys()])]
    .filter((code) => inScope(code) && !kept(code) && corridorBy.get(code)?.gatewaySource !== "group")
    .sort();
  const rows: ResetRow[] = [];
  for (const countryCode of codes) {
    const gateway = corridorBy.get(countryCode)?.collectionProviderCode || null;
    const payoutGateway = routeBy.get(countryCode)?.provider.code ?? null;
    const holding = holdingBy.get(countryCode) ?? null;
    const openDeals = openBy.get(countryCode) ?? 0;
    const holdingReset = Boolean(holding && holding !== "primary" && openDeals === 0);
    if (!gateway && !payoutGateway && !holdingReset) continue;
    rows.push({ countryCode, gateway, payoutGateway, holding, holdingReset, openDeals });
  }
  return { rows, openDeals: rows.reduce((sum, row) => sum + row.openDeals, 0), keptByGroup };
}

/** Clear the preview's provider settings. Runs only from an admin's press with the confirm word. */
export async function resetNonUsCountryProviders(input: { actor: string; confirm: string; reason: string; only?: string[]; keep?: readonly string[] }) {
  if (input.confirm.trim() !== RESET_CONFIRM_WORD) throw new Error(`Type ${RESET_CONFIRM_WORD} to confirm.`);
  const reason = input.reason.trim();
  if (reason.length < 8) throw new Error("Give a reason of at least 8 characters.");
  const preview = await previewNonUsReset(input.only, input.keep);
  if (preview.rows.length === 0) return { cleared: 0 };
  const codes = preview.rows.map((row) => row.countryCode);
  const holdingCodes = preview.rows.filter((row) => row.holdingReset).map((row) => row.countryCode);
  await prisma.$transaction([
    prisma.auditLog.create({
      data: {
        actor: input.actor.slice(0, 120),
        action: "country_routes.reset",
        objectType: "CountryRoute",
        objectId: "all-but-US",
        before: { rows: preview.rows, keptByGroup: preview.keptByGroup },
        after: { reason: reason.slice(0, 500), cleared: codes },
      },
    }),
    prisma.countryActivationCorridor.updateMany({
      where: { countryCode: { in: codes }, NOT: { gatewaySource: "group" } },
      data: { collectionProviderCode: null, gatewaySource: "" },
    }),
    prisma.paymentCountryRoute.deleteMany({ where: { countryCode: { in: codes } } }),
    prisma.collaborationJurisdiction.updateMany({
      where: { code: { in: holdingCodes } },
      data: { providerCode: "primary" },
    }),
  ]);
  return { cleared: codes.length };
}
