/**
 * Which countries Influrios is open in, read straight from Country routes: a country is Live when its route is on
 * and it has a gateway (its own or its group's). Every other country is Coming soon: visitors from there see the
 * waitlist message, and no money moves. There is no separate list to keep in step.
 */
import { prisma } from "@/lib/db";
import { countryByCode } from "@/lib/countries";

export const LAUNCH_STATUSES = ["live", "off"] as const;
export type LaunchStatus = (typeof LAUNCH_STATUSES)[number];

export const LAUNCH_STATUS_LABELS: Record<LaunchStatus, string> = {
  live: "Live",
  off: "Coming soon",
};

/** A country code we can decide on: two letters. Anything else is "unknown", never refused on a guess. */
export function launchCountryCode(value: string | null | undefined): string | null {
  const code = (value ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/** Live means the route is on and has a gateway, and the country is not in the Blocked group. */
export function launchStatusFromRoute(input: { active: boolean | null | undefined; gatewayCode: string | null | undefined; blocked?: boolean }): LaunchStatus {
  return input.active && (input.gatewayCode ?? "").trim() && !input.blocked ? "live" : "off";
}

let testStatuses: Map<string, LaunchStatus> | null | undefined;

/**
 * Tests only. A map answers launch statuses from memory; null turns the check off (every country Live);
 * undefined goes back to the database. The test script starts with the check off (INFLURIOS_LAUNCH_GATE=off)
 * so tests of other features can use any country.
 */
export function setLaunchStatusesForTests(value: Map<string, LaunchStatus> | null | undefined) {
  testStatuses = value;
}

function gateOff() {
  if (testStatuses === null) return true;
  return testStatuses === undefined && process.env.INFLURIOS_LAUNCH_GATE === "off";
}

/** Launch status of one country. Unknown codes answer null: the caller decides (usually: let through). */
export async function launchStatusOf(countryCode: string | null | undefined): Promise<LaunchStatus | null> {
  const code = launchCountryCode(countryCode);
  if (!code) return null;
  if (gateOff()) return "live";
  if (testStatuses) return testStatuses.get(code) ?? "off";
  const [route, blocked] = await Promise.all([
    prisma.countryActivationCorridor
      .findUnique({ where: { countryCode: code }, select: { active: true, collectionProviderCode: true } })
      .catch(() => null),
    import("@/lib/payment-gateway-resolver").then((lib) => lib.blockedCountryCodes()).catch(() => new Set<string>()),
  ]);
  return launchStatusFromRoute({ active: route?.active, gatewayCode: route?.collectionProviderCode, blocked: blocked.has(code) });
}

/** Every Live country code, read from Country routes (route on + gateway, not Blocked). */
export async function liveCountryCodes(): Promise<Set<string>> {
  const [routes, blocked] = await Promise.all([
    prisma.countryActivationCorridor.findMany({ select: { countryCode: true, active: true, collectionProviderCode: true } }),
    import("@/lib/payment-gateway-resolver").then((lib) => lib.blockedCountryCodes()).catch(() => new Set<string>()),
  ]);
  return new Set(
    routes
      .filter((row) => launchStatusFromRoute({ active: row.active, gatewayCode: row.collectionProviderCode, blocked: blocked.has(row.countryCode) }) === "live")
      .map((row) => row.countryCode),
  );
}

export type MoneyGate = { ok: true } | { ok: false; status: LaunchStatus; error: string };

/** Money may move for this country only when it is Live. Unknown country: allowed (the gateway decides). */
export async function moneyGateFor(countryCode: string | null | undefined, countryName?: string): Promise<MoneyGate> {
  const status = await launchStatusOf(countryCode);
  if (status == null || status === "live") return { ok: true };
  const name = countryName || countryByCode(countryCode)?.name || (countryCode ?? "").toUpperCase();
  return { ok: false, status, error: `Payments are not open in ${name} yet. Nothing was charged.` };
}
