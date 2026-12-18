/**
 * Kora (Korapay) gateway: the HTTP client, key checks and webhook signature.
 *
 * Kora is the full gateway for Nigeria, Ghana, Kenya and South Africa: collections, the ID check, the
 * bank account check, payouts, refunds and splits. Kora keeps one balance per currency and has no
 * sub-accounts, so the Collaboration, Operations, Tax and Subscription purposes are kept apart in the
 * Influrios ledger (see LEDGER_GATEWAYS in payment-flows).
 *
 * Test and live use the same API host; the key decides the environment (sk_test_… or sk_live_…).
 * Webhooks carry x-korapay-signature: HMAC SHA256 (hex) of the JSON `data` object only, signed with
 * the secret key.
 */
import { createHmac, timingSafeEqual } from "crypto";

export const KORA_API_BASE = "https://api.korapay.com/merchant/api/v1";

/** Countries where Kora is the full gateway. */
export const KORA_COUNTRIES = ["NG", "GH", "KE", "ZA"] as const;

/** Local currency Kora collects and pays out in, per country. */
/** Countries where Influrios runs Kora's identity check (endpoints confirmed in Kora's docs). */
export const KORA_IDENTITY_COUNTRIES: readonly string[] = ["NG", "KE"];

export const KORA_CURRENCY_BY_COUNTRY: Record<(typeof KORA_COUNTRIES)[number], string> = {
  NG: "NGN",
  GH: "GHS",
  KE: "KES",
  ZA: "ZAR",
};

export type KoraEnvironment = "sandbox" | "production";

/** sk_test_… / pk_test_… is sandbox, sk_live_… / pk_live_… is production, anything else is not a Kora key. */
export function koraKeyEnvironment(key: string | null | undefined): KoraEnvironment | null {
  const value = (key ?? "").trim();
  if (/^(sk|pk)_test_[A-Za-z0-9_]+$/.test(value)) return "sandbox";
  if (/^(sk|pk)_live_[A-Za-z0-9_]+$/.test(value)) return "production";
  return null;
}

/** What is wrong with a pair of Kora keys before they are saved. Empty means nothing. */
export function koraKeyProblems(input: { secret?: string | null; publicKey?: string | null }): string[] {
  const secret = (input.secret ?? "").trim();
  const publicKey = (input.publicKey ?? "").trim();
  const problems: string[] = [];
  if (secret && !/^sk_(test|live)_/.test(secret)) problems.push("The Kora secret key starts with sk_test_ or sk_live_.");
  if (publicKey && !/^pk_(test|live)_/.test(publicKey)) problems.push("The Kora public key starts with pk_test_ or pk_live_.");
  const secretEnv = koraKeyEnvironment(secret);
  const publicEnv = koraKeyEnvironment(publicKey);
  if (secretEnv && publicEnv && secretEnv !== publicEnv) {
    problems.push("The Kora secret key and public key are from different environments (one test, one live).");
  }
  return problems;
}

export function normalizeKoraBaseUrl(baseUrl: string | null | undefined) {
  const value = (baseUrl ?? "").trim().replace(/\/+$/, "");
  return value || KORA_API_BASE;
}

/** Kora's JSON `data` object, signed exactly as Kora serialises it. */
function signedPart(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { data?: unknown };
    if (!parsed || typeof parsed !== "object" || parsed.data === undefined) return null;
    return JSON.stringify(parsed.data);
  } catch {
    return null;
  }
}

export function koraSignature(data: unknown, secret: string) {
  return createHmac("sha256", secret).update(JSON.stringify(data)).digest("hex");
}

/** True only when x-korapay-signature matches the HMAC of the event's data object. */
export function verifyKoraWebhook(input: { body: string; signature: string | null | undefined; secret: string }): boolean {
  const signature = (input.signature ?? "").trim().toLowerCase();
  if (!signature || !input.secret) return false;
  const data = signedPart(input.body);
  if (data == null) return false;
  const expected = createHmac("sha256", input.secret).update(data).digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type KoraEvent = {
  /** For example charge.success, charge.failed, transfer.success, transfer.failed, refund.success. */
  event: string;
  /** Kora's reference for the charge, transfer or refund. */
  reference: string;
  /** Influrios's own reference when one was sent (merchant_reference / payment_reference). */
  merchantReference: string;
  status: string;
  /** Kora sends major units (for example 1500.50 NGN). */
  amount: number;
  currency: string;
  data: Record<string, unknown>;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

export function parseKoraEvent(body: string): { ok: true; event: KoraEvent } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, error: "Invalid JSON." };
  }
  const root = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  const data =
    root?.data && typeof root.data === "object" && !Array.isArray(root.data) ? (root.data as Record<string, unknown>) : null;
  const event = text(root?.event).toLowerCase();
  if (!root || !data || !event) return { ok: false, error: "Kora event is missing its type or data." };
  const reference = text(data.reference) || text(data.transaction_reference);
  if (!reference) return { ok: false, error: "Kora event is missing a reference." };
  const amount = typeof data.amount === "number" ? data.amount : Number(data.amount);
  return {
    ok: true,
    event: {
      event,
      reference,
      merchantReference: text(data.merchant_reference) || text(data.payment_reference),
      status: text(data.status).toLowerCase(),
      amount: Number.isFinite(amount) ? amount : 0,
      currency: text(data.currency).toUpperCase(),
      data,
    },
  };
}

export type KoraResult<T> = { ok: true; data: T } | { ok: false; error: string; status?: number };

/** One call to Kora. Kora answers { status: boolean, message, data }. Never throws. */
export async function koraRequest<T = unknown>(input: {
  baseUrl?: string | null;
  /** Secret key for most calls; some lookups take the public key. */
  key: string;
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<KoraResult<T>> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const url = `${normalizeKoraBaseUrl(input.baseUrl)}/${input.path.replace(/^\/+/, "")}`;
  try {
    const response = await fetchImpl(url, {
      method: input.method,
      headers: {
        Authorization: `Bearer ${input.key}`,
        accept: "application/json",
        ...(input.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: input.body !== undefined ? JSON.stringify(input.body) : undefined,
      signal: AbortSignal.timeout(input.timeoutMs ?? 15_000),
    });
    const json = (await response.json().catch(() => null)) as { status?: boolean; message?: string; data?: T } | null;
    if (!response.ok || !json || json.status !== true) {
      const message = json?.message?.trim() || `Kora answered ${response.status}.`;
      return { ok: false, error: message, status: response.status };
    }
    return { ok: true, data: json.data as T };
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return { ok: false, error: timedOut ? "Kora did not answer in time." : "Kora could not be reached." };
  }
}

export type KoraBalance = { currency: string; available: number; pending: number };

/** Reads the merchant's balances, which proves the secret key works. Moves no money. */
export async function readKoraBalances(input: {
  baseUrl?: string | null;
  secret: string;
  fetchImpl?: typeof fetch;
}): Promise<KoraResult<KoraBalance[]>> {
  const result = await koraRequest<unknown>({ ...input, key: input.secret, method: "GET", path: "balances" });
  if (!result.ok) return result;
  return { ok: true, data: koraBalancesFrom(result.data) };
}

/** Kora returns balances as { NGN: { available_balance, pending_balance }, … } or as a list. */
export function koraBalancesFrom(data: unknown): KoraBalance[] {
  const rows: KoraBalance[] = [];
  const push = (currency: string, row: Record<string, unknown>) => {
    const available = Number(row.available_balance ?? row.available ?? 0);
    const pending = Number(row.pending_balance ?? row.pending ?? 0);
    rows.push({
      currency: currency.toUpperCase(),
      available: Number.isFinite(available) ? available : 0,
      pending: Number.isFinite(pending) ? pending : 0,
    });
  };
  if (Array.isArray(data)) {
    for (const item of data) {
      if (item && typeof item === "object") {
        const row = item as Record<string, unknown>;
        if (typeof row.currency === "string") push(row.currency, row);
      }
    }
  } else if (data && typeof data === "object") {
    for (const [currency, value] of Object.entries(data as Record<string, unknown>)) {
      if (value && typeof value === "object" && /^[A-Za-z]{3}$/.test(currency)) push(currency, value as Record<string, unknown>);
    }
  }
  return rows.sort((a, b) => a.currency.localeCompare(b.currency));
}
