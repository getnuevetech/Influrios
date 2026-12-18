/**
 * Which countries Influrios is open in. Each country is Live (everything open), Coming soon (sign up and
 * build a profile, but no money moves until its gateway is ready) or Not available (waitlist only).
 * A country with no row, or no status, is Not available. Money only ever moves for a Live country:
 * the gateway resolver refuses the rest, so the default gateway can never pick them up by failover.
 */
import { prisma } from "@/lib/db";
import { countryByCode } from "@/lib/countries";

export const LAUNCH_STATUSES = ["live", "soon", "off"] as const;
export type LaunchStatus = (typeof LAUNCH_STATUSES)[number];

export const LAUNCH_STATUS_LABELS: Record<LaunchStatus, string> = {
  live: "Live",
  soon: "Coming soon",
  off: "Not available",
};

export function normalizeLaunchStatus(value: unknown): LaunchStatus {
  const text = String(value ?? "").trim().toLowerCase();
  return (LAUNCH_STATUSES as readonly string[]).includes(text) ? (text as LaunchStatus) : "off";
}

/** A country code we can decide on: two letters. Anything else is "unknown", never refused on a guess. */
export function launchCountryCode(value: string | null | undefined): string | null {
  const code = (value ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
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
  const row = await prisma.country.findUnique({ where: { code }, select: { launchStatus: true } }).catch(() => null);
  return normalizeLaunchStatus(row?.launchStatus);
}

export type MoneyGate = { ok: true } | { ok: false; status: LaunchStatus; error: string };

/** Money may move for this country only when it is Live. Unknown country: allowed (the gateway decides). */
export async function moneyGateFor(countryCode: string | null | undefined, countryName?: string): Promise<MoneyGate> {
  const status = await launchStatusOf(countryCode);
  if (status == null || status === "live") return { ok: true };
  const name = countryName || countryByCode(countryCode)?.name || (countryCode ?? "").toUpperCase();
  return {
    ok: false,
    status,
    error:
      status === "soon"
        ? `Payments are not open in ${name} yet. Nothing was charged.`
        : `Influrios is not available in ${name} yet. Nothing was charged.`,
  };
}

export type LaunchCountryRow = { code: string; name: string; status: LaunchStatus };

/** Every country that is Live or Coming soon, Live first, then by name. */
export async function listLaunchCountries(): Promise<LaunchCountryRow[]> {
  const rows = await prisma.country.findMany({
    where: { launchStatus: { in: ["live", "soon"] } },
    select: { code: true, name: true, launchStatus: true },
  });
  return rows
    .map((row) => ({ code: row.code, name: countryByCode(row.code)?.name ?? row.name, status: normalizeLaunchStatus(row.launchStatus) }))
    .sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === "live" ? -1 : 1));
}

/** Set a country's status, creating its Country row when needed. Audited. */
export async function setLaunchStatus(input: { countryCode: string; status: string; actor: string; reason?: string }) {
  const code = launchCountryCode(input.countryCode);
  const country = countryByCode(code);
  if (!code || !country) throw new Error("Choose a country from the list.");
  if (!(LAUNCH_STATUSES as readonly string[]).includes(input.status)) throw new Error("Choose Live, Coming soon or Not available.");
  const status = input.status as LaunchStatus;
  const before = await prisma.country.findUnique({ where: { code } });
  const currency = before?.currency || (await corridorCurrency(code)) || "USD";
  await prisma.country.upsert({
    where: { code },
    update: { launchStatus: status },
    create: { code, name: country.name, currency, locale: "en", enabled: true, launchStatus: status },
  });
  await prisma.auditLog
    .create({
      data: {
        actor: input.actor,
        action: "launch_country.status",
        objectType: "Country",
        objectId: code,
        before: { launchStatus: normalizeLaunchStatus(before?.launchStatus) },
        after: { launchStatus: status, reason: (input.reason ?? "").slice(0, 500) },
      },
    })
    .catch(() => undefined);
  return { code, name: country.name, status };
}

async function corridorCurrency(code: string) {
  const { corridorCountryByCode } = await import("@/lib/corridor-countries");
  return corridorCountryByCode(code)?.currency ?? null;
}
