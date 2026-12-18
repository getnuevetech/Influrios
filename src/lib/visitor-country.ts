/**
 * Where a visitor is, for launch countries and the waitlist. A signed-in member's profile country wins;
 * then a country the visitor chose ("Not in Brazil? Choose your country"); then a CDN country header;
 * then their IP address in DB-IP's free country database, read from a file on our own server.
 * When none of these answers, the country is unknown and the visitor is let through: never block on a guess.
 */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Reader, type CountryResponse } from "mmdb-lib";
import { cookies, headers } from "next/headers";
import { clientIpFrom } from "@/lib/client-ip";
import { countryByCode } from "@/lib/countries";
import { launchCountryCode, launchStatusOf, type LaunchStatus } from "@/lib/launch-countries";

export const CHOSEN_COUNTRY_COOKIE = "influrios_country";

export type CountrySource = "profile" | "chosen" | "header" | "ip";

export type VisitorCountry = {
  code: string | null;
  name: string;
  source: CountrySource | null;
  /** null when the country is unknown: treat as open. */
  status: LaunchStatus | null;
};

type GeoRecord = { country?: { iso_code?: string }; country_code?: string };

let cached: { file: string; mtimeMs: number; reader: Reader<CountryResponse> } | null = null;
let lastStat = 0;

function databaseFile() {
  return process.env.GEOIP_COUNTRY_DB || path.join(process.cwd(), "data", "geoip", "dbip-country-lite.mmdb");
}

function reader(): Reader<CountryResponse> | null {
  const file = databaseFile();
  const now = Date.now();
  // Look for a newer file at most once an hour.
  if (cached && cached.file === file && now - lastStat < 3_600_000) return cached.reader;
  lastStat = now;
  try {
    const { mtimeMs } = statSync(file);
    if (cached && cached.file === file && cached.mtimeMs === mtimeMs) return cached.reader;
    cached = { file, mtimeMs, reader: new Reader<CountryResponse>(readFileSync(file)) };
    return cached.reader;
  } catch {
    cached = null;
    return null;
  }
}

/** Country code for an IP address, or null (private address, no database, not found). */
export function countryForIp(ip: string | null | undefined): string | null {
  const address = (ip ?? "").trim().replace(/^::ffff:/, "");
  if (!address || address === "unknown") return null;
  const db = reader();
  if (!db) return null;
  try {
    // DB-IP's own file has country.iso_code; repackaged copies have country_code.
    const row = db.get(address) as unknown as GeoRecord | null;
    return launchCountryCode(row?.country?.iso_code ?? row?.country_code ?? null);
  } catch {
    return null;
  }
}

/** Country from the request alone: a CDN header if one is set, else the IP address. */
export function countryFromRequest(headerStore: Pick<Headers, "get">): { code: string | null; source: "header" | "ip" | null } {
  const header = launchCountryCode(headerStore.get("cf-ipcountry") ?? headerStore.get("x-country-code"));
  if (header && header !== "XX" && header !== "T1") return { code: header, source: "header" };
  const ip = clientIpFrom(headerStore);
  const code = countryForIp(ip);
  return { code, source: code ? "ip" : null };
}

/** The visitor's country and its launch status, for the current request. */
export async function visitorCountry(): Promise<VisitorCountry> {
  let code: string | null = null;
  let source: CountrySource | null = null;
  const { getAccountSession } = await import("@/lib/accounts");
  const session = await getAccountSession().catch(() => null);
  if (session?.id) {
    const { accountBillingCountry } = await import("@/lib/tax-settings");
    code = launchCountryCode(await accountBillingCountry(session.id).catch(() => ""));
    if (code) source = "profile";
  }
  if (!code) {
    const jar = await cookies();
    code = launchCountryCode(jar.get(CHOSEN_COUNTRY_COOKIE)?.value);
    if (code && !countryByCode(code)) code = null;
    if (code) source = "chosen";
  }
  if (!code) {
    const found = countryFromRequest(await headers());
    code = found.code;
    source = found.source;
  }
  return { code, name: countryByCode(code)?.name ?? code ?? "", source, status: code ? await launchStatusOf(code) : null };
}

/** Sign up is closed only in a Not available country. Coming soon and unknown countries may sign up. */
export function signupOpen(country: Pick<VisitorCountry, "status">) {
  return country.status !== "off";
}

/** Where the waitlist page lives, keeping where the visitor was going. */
export function notAvailableHref(next?: string | null, country?: string | null) {
  const query = new URLSearchParams();
  if (next && next.startsWith("/") && !next.startsWith("//")) query.set("next", next);
  if (country) query.set("country", country);
  const suffix = query.toString();
  return suffix ? `/not-available?${suffix}` : "/not-available";
}

/** Sign-up pages and actions: send a visitor from a Not available country to the waitlist instead. */
export async function redirectIfSignupClosed(next: string) {
  const visitor = await visitorCountry();
  if (signupOpen(visitor)) return visitor;
  const { redirect } = await import("next/navigation");
  redirect(notAvailableHref(next, visitor.code));
}
