/**
 * Which countries Influrios is open in, read straight from Country routes and Legal: a country is Live when its
 * route is on, it has a gateway (its own or its group's) and its legal review (Admin -> Legal -> Countries) is
 * Approved and in effect. Every other country is Coming soon: visitors from there see the waitlist message, and no
 * money moves. There is no separate list to keep in step.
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

/**
 * Live means the route is on and has a gateway, the country is not in the Blocked group, and its legal review is
 * Approved and in effect. Only the legal review can hold back a country that is otherwise ready.
 */
export function launchStatusFromRoute(input: {
  active: boolean | null | undefined;
  gatewayCode: string | null | undefined;
  blocked?: boolean;
  legalApproved: boolean;
}): LaunchStatus {
  return input.active && (input.gatewayCode ?? "").trim() && !input.blocked && input.legalApproved ? "live" : "off";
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
  const [route, blocked, legal] = await Promise.all([
    prisma.countryActivationCorridor
      .findUnique({ where: { countryCode: code }, select: { active: true, collectionProviderCode: true } })
      .catch(() => null),
    import("@/lib/payment-gateway-resolver").then((lib) => lib.blockedCountryCodes()).catch(() => new Set<string>()),
    import("@/lib/country-legal").then((lib) => lib.countryLegalFor(code)),
  ]);
  const { legalHoldReason } = await import("@/lib/country-legal");
  return launchStatusFromRoute({ active: route?.active, gatewayCode: route?.collectionProviderCode, blocked: blocked.has(code), legalApproved: legalHoldReason(legal) === null });
}

/** Every Live country code, read from Country routes (route on + gateway, not Blocked) and Legal (Approved). */
export async function liveCountryCodes(): Promise<Set<string>> {
  const [routes, blocked, approved] = await Promise.all([
    prisma.countryActivationCorridor.findMany({ select: { countryCode: true, active: true, collectionProviderCode: true } }),
    import("@/lib/payment-gateway-resolver").then((lib) => lib.blockedCountryCodes()).catch(() => new Set<string>()),
    import("@/lib/country-legal").then((lib) => lib.legalApprovedCodes()),
  ]);
  return new Set(
    routes
      .filter(
        (row) =>
          launchStatusFromRoute({ active: row.active, gatewayCode: row.collectionProviderCode, blocked: blocked.has(row.countryCode), legalApproved: approved.has(row.countryCode) }) === "live",
      )
      .map((row) => row.countryCode),
  );
}

/**
 * The countries a person may pick when creating an account or setting their profile country: Live ones only.
 * With the launch check off (tests, local work) every country is offered.
 */
export async function liveCountryOptions(): Promise<{ code: string; name: string }[]> {
  const { COUNTRIES } = await import("@/lib/countries");
  if (gateOff()) return COUNTRIES;
  if (testStatuses) return COUNTRIES.filter((row) => testStatuses?.get(row.code) === "live");
  const live = await liveCountryCodes().catch(() => new Set<string>());
  return COUNTRIES.filter((row) => live.has(row.code));
}

export type MoneyGate = { ok: true } | { ok: false; status: LaunchStatus; error: string };

/** Money may move for this country only when it is Live. Unknown country: allowed (the gateway decides). */
export async function moneyGateFor(countryCode: string | null | undefined, countryName?: string): Promise<MoneyGate> {
  const status = await launchStatusOf(countryCode);
  if (status == null || status === "live") return { ok: true };
  const name = countryName || countryByCode(countryCode)?.name || (countryCode ?? "").toUpperCase();
  return { ok: false, status, error: `Payments are not open in ${name} yet. Nothing was charged.` };
}

/**
 * A country picked on a sign-up or profile form must be Live. Returns the refusal to show, or null when the country
 * is Live, unknown, or left blank.
 */
export async function notLiveCountryError(value: string | null | undefined): Promise<string | null> {
  const { resolveCountry } = await import("@/lib/countries");
  const country = resolveCountry(value);
  if (!country) return null;
  return (await launchStatusOf(country.code)) === "off" ? `Influrios is not open in ${country.name} yet. Choose a country from the list.` : null;
}
