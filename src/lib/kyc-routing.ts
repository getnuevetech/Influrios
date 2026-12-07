/**
 * Which KYC an influencer does follows their country's payment gateway, never a manual pick:
 * the gateway verifies identity when it offers KYC in that country and Influrios is connected to it;
 * otherwise the influencer completes KYC by document upload.
 */
import { countryCodeFromLocation } from "@/lib/contract-wizard";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import type { KycTypeCode } from "@/lib/kyc-types";
import { connectedIdentityGateways, gatewayKycCoverage, paymentRoutes } from "@/lib/providers";

export type KycRoute = {
  type: KycTypeCode;
  /** The gateway that runs the check when type is "gateway". */
  gateway: string | null;
  gatewayName: string | null;
  /** The country's payment gateway, whether or not it runs the check. */
  countryGateway: string | null;
  reason: string;
};

function countryName(code: string) {
  return corridorCountryByCode(code)?.name ?? code;
}

/** Pure rule: the country's gateway and what it covers decide the KYC type. */
export function chooseKycRoute(input: {
  countryCode: string | null;
  gatewayCode: string | null;
  gatewayName?: string | null;
  /** Gateways whose identity check admin has switched on (overrides the built-in connected flag). */
  connectedGateways?: readonly string[];
}): KycRoute {
  const country = (input.countryCode ?? "").trim().toUpperCase();
  const gateway = (input.gatewayCode ?? "").trim().toLowerCase() || null;
  const coverage = gatewayKycCoverage(gateway);
  const name = coverage?.name ?? input.gatewayName ?? gateway;
  const upload = (reason: string): KycRoute => ({ type: "government_id", gateway: null, gatewayName: null, countryGateway: gateway, reason });
  if (!country) return upload("The country is not known yet, so KYC is by document upload.");
  if (!gateway) return upload(`${countryName(country)} has no payment gateway set, so KYC is by document upload.`);
  if (!coverage || !coverage.countries.includes(country)) {
    return upload(`${name} does not verify identity in ${countryName(country)}, so KYC is by document upload.`);
  }
  if (!coverage.connected && !(input.connectedGateways ?? []).includes(gateway)) {
    return upload(`${name} verifies identity in ${countryName(country)}, but Influrios is not connected to that check yet, so KYC is by document upload.`);
  }
  return {
    type: "gateway",
    gateway,
    gatewayName: coverage.name,
    countryGateway: gateway,
    reason: `${coverage.name} verifies identity in ${countryName(country)}.`,
  };
}

/** The KYC route for a country, from its payment gateway route. */
export async function resolveKycRoute(countryCode: string | null | undefined): Promise<KycRoute> {
  const code = (countryCode ?? "").trim().toUpperCase() || null;
  if (!code) return chooseKycRoute({ countryCode: null, gatewayCode: null });
  const [routes, connected] = await Promise.all([paymentRoutes().catch(() => []), connectedIdentityGateways().catch(() => [] as string[])]);
  const route = routes.find((row) => row.countryCode === code) ?? null;
  return chooseKycRoute({ countryCode: code, gatewayCode: route?.providerCode ?? null, gatewayName: route?.providerName ?? null, connectedGateways: connected });
}

/** KYC routes for every routed country at once (admin lists). */
export async function kycRoutesByCountry(): Promise<Map<string, KycRoute>> {
  const [routes, connected] = await Promise.all([paymentRoutes().catch(() => []), connectedIdentityGateways().catch(() => [] as string[])]);
  return new Map(
    routes.map((row) => [
      row.countryCode,
      chooseKycRoute({ countryCode: row.countryCode, gatewayCode: row.providerCode, gatewayName: row.providerName, connectedGateways: connected }),
    ]),
  );
}

/** The KYC route for an influencer, from the country on their profile. */
export async function resolveKycRouteForLocation(locationCountry: string | null | undefined) {
  return resolveKycRoute(countryCodeFromLocation(locationCountry ?? null));
}
