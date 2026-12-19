/**
 * Which gateway takes a new payment for a country. The country's gateway (its own, or its group's) comes
 * first, then the default gateway. A gateway qualifies only when it holds the whole account chain for that
 * kind of payment. When none qualifies, nothing is charged and the attempt is recorded for admin.
 * Money already collected never moves to another gateway: this is only asked when a new payment opens.
 */
import { prisma } from "@/lib/db";
import { chainMissing, PAYMENT_FLOW_LABELS, type GatewayFacts, type PaymentFlow } from "@/lib/payment-flows";

export type GatewayChoiceSource = "country" | "group" | "default";

export type GatewayCandidate = { code: string; source: GatewayChoiceSource };

export type GatewayChoice =
  | { ok: true; code: string; name: string; source: GatewayChoiceSource; skipped: { code: string; missing: string[] }[] }
  | { ok: false; error: string; skipped: { code: string; missing: string[] }[] };

/** The first candidate whose gateway holds the flow's full chain. */
export function pickGateway(input: {
  candidates: GatewayCandidate[];
  facts: Map<string, GatewayFacts>;
  flow: PaymentFlow;
  countryName: string;
  exclude?: string[];
}): GatewayChoice {
  const skipped: { code: string; missing: string[] }[] = [];
  const seen = new Set<string>(input.exclude ?? []);
  for (const candidate of input.candidates) {
    const code = candidate.code.trim().toLowerCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const facts = input.facts.get(code) ?? null;
    const missing = chainMissing(facts, input.flow);
    if (missing.length === 0 && facts) return { ok: true, code, name: facts.name, source: candidate.source, skipped };
    skipped.push({ code, missing });
  }
  const detail = skipped.length ? ` (${skipped.map((row) => `${row.code}: ${row.missing.join(", ")}`).join("; ")})` : "";
  return {
    ok: false,
    error: `No payment gateway can take ${PAYMENT_FLOW_LABELS[input.flow].toLowerCase()} in ${input.countryName} yet${detail}. Nothing was charged.`,
    skipped,
  };
}

let testDefault: string | null | undefined;

/** Tests only: answer defaultGatewayCode with this code (undefined goes back to the database). */
export function setDefaultGatewayForTests(code: string | null | undefined) {
  testDefault = code;
}

/** The default gateway admin chose on Country routes, or null. */
export async function defaultGatewayCode(): Promise<string | null> {
  if (testDefault !== undefined) return testDefault;
  const { getDefaultBackupGateway } = await import("@/lib/providers");
  const row = await getDefaultBackupGateway().catch(() => null);
  return row?.code ?? null;
}

/** A country group with this name keeps its members off the default gateway. */
export const BLOCKED_GROUP_NAME = "Blocked";

export function isBlockedGroupName(name: string | null | undefined) {
  return (name ?? "").trim().toLowerCase() === BLOCKED_GROUP_NAME.toLowerCase();
}

/** Countries in the Blocked group: the default gateway never serves them. */
export async function blockedCountryCodes(): Promise<Set<string>> {
  const groups = await prisma.corridorCountryGroup
    .findMany({ select: { name: true, members: { select: { countryCode: true } } } })
    .catch(() => []);
  return new Set(groups.filter((group) => isBlockedGroupName(group.name)).flatMap((group) => group.members.map((row) => row.countryCode)));
}

/** The country's gateway, then the default unless the country is in the Blocked group. */
export async function gatewayCandidates(countryCode: string | null | undefined): Promise<GatewayCandidate[]> {
  const code = (countryCode ?? "").trim().toUpperCase();
  const candidates: GatewayCandidate[] = [];
  if (/^[A-Z]{2}$/.test(code)) {
    const corridor = await prisma.countryActivationCorridor
      .findUnique({ where: { countryCode: code }, select: { collectionProviderCode: true, gatewaySource: true } })
      .catch(() => null);
    if (corridor?.collectionProviderCode) {
      candidates.push({ code: corridor.collectionProviderCode, source: corridor.gatewaySource === "group" ? "group" : "country" });
    }
  }
  if (code && (await blockedCountryCodes()).has(code)) return candidates;
  const fallback = await defaultGatewayCode();
  if (fallback) candidates.push({ code: fallback, source: "default" });
  return candidates;
}

/** The gateway for a new payment of this kind from this country. */
export async function resolveGatewayFor(input: {
  countryCode: string | null | undefined;
  flow: PaymentFlow;
  exclude?: string[];
}): Promise<GatewayChoice> {
  const { loadGatewayFacts } = await import("@/lib/payment-flow-facts");
  const { corridorCountryByCode } = await import("@/lib/corridor-countries");
  // Every payment goes through the gateway of the PAYER's country (person's rule, 19 Dec 2026). A profile may
  // hold a country name ("Nigeria"); it resolves to its code. With no country there is no gateway to use.
  const { resolveCountry } = await import("@/lib/countries");
  const raw = (input.countryCode ?? "").trim();
  const resolved = resolveCountry(raw)?.code ?? (/^[A-Za-z]{2}$/.test(raw) ? raw.toUpperCase() : null);
  if (!resolved) {
    return { ok: false, error: "Add your country to your profile before paying: payments go through your country's gateway. Nothing was charged.", skipped: [] };
  }
  input = { ...input, countryCode: resolved };
  const countryName = corridorCountryByCode(input.countryCode ?? "")?.name ?? (input.countryCode || "this country");
  // Money only moves in a Live launch country; the default gateway never serves the others by failover.
  const { moneyGateFor } = await import("@/lib/launch-countries");
  const gate = await moneyGateFor(input.countryCode, corridorCountryByCode(input.countryCode ?? "")?.name);
  if (!gate.ok) return { ok: false, error: gate.error, skipped: [] };
  const [candidates, facts] = await Promise.all([gatewayCandidates(input.countryCode), loadGatewayFacts()]);
  return pickGateway({ candidates, facts, flow: input.flow, countryName, exclude: input.exclude });
}

/** Record a payment that could not open, so admin sees it on Country routes. */
export async function recordBlockedPayment(input: { countryCode: string | null | undefined; flow: PaymentFlow; error: string; reference?: string }) {
  await prisma.auditLog
    .create({
      data: {
        actor: "system",
        action: "payment_route.blocked",
        objectType: "CountryRoute",
        objectId: (input.countryCode ?? "").toUpperCase() || "unknown",
        after: { flow: input.flow, error: input.error.slice(0, 500), reference: input.reference ?? "" },
      },
    })
    .catch(() => undefined);
}

/** The latest payments that could not open, newest first. */
export async function recentBlockedPayments(limit = 10) {
  return prisma.auditLog.findMany({
    where: { action: "payment_route.blocked" },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, objectId: true, after: true, createdAt: true },
  });
}

export type DealPayoutRoute = { providerCode: string | null; providerName: string | null; ready: boolean; reason: string };

/**
 * The gateway a deal in this jurisdiction is funded on, which is also the gateway every influencer on the
 * deal is paid from. Influencers need their payout account on this gateway, whatever their own country uses.
 */
export async function dealPayoutRoute(jurisdictionCode: string | null | undefined): Promise<DealPayoutRoute> {
  const code = (jurisdictionCode ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return { providerCode: null, providerName: null, ready: false, reason: "Choose the deal's country first." };
  const choice = await resolveGatewayFor({ countryCode: code, flow: "DEAL" });
  if (!choice.ok) return { providerCode: null, providerName: null, ready: false, reason: choice.error };
  return { providerCode: choice.code, providerName: choice.name, ready: true, reason: "ready" };
}
