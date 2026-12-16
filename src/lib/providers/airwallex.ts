import { createHmac, timingSafeEqual } from "crypto";
import { splitMilestoneRelease } from "@/lib/account-purpose";
import { shareLines } from "@/lib/fx-share";

export type AirwallexSplit = { milestoneId: string; amountCents: number; connectedAccountId: string };

export type AirwallexFundingRequest = {
  fundingId: string;
  amountCents: number;
  currency: string;
  holdingAccountId: string;
  splits: AirwallexSplit[];
};

/** Airwallex API version every request is pinned to, so a dashboard upgrade never changes behaviour. */
export const AIRWALLEX_API_VERSION = "2026-08-21";
export const AIRWALLEX_SANDBOX_URL = "https://api.sandbox.airwallex.com";
export const AIRWALLEX_PRODUCTION_URL = "https://api.airwallex.com";

/** The retired demo host becomes the sandbox host; anything else is kept as saved. */
export function normalizeAirwallexBaseUrl(baseUrl: string) {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return /^https:\/\/api-demo\.airwallex\.com$/i.test(trimmed) ? AIRWALLEX_SANDBOX_URL : trimmed;
}

/** Digits after the decimal point for a currency (USD 2, JPY 0, KWD 3). */
export function currencyMinorDigits(currency: string) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.trim().toUpperCase() }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** Airwallex amounts are in major units (250.00 USD), Influrios stores minor units (25000). */
export function toAirwallexAmount(minorUnits: number, currency: string) {
  if (!Number.isInteger(minorUnits)) throw new Error("Amounts are stored in whole minor units.");
  const digits = currencyMinorDigits(currency);
  return Number((minorUnits / 10 ** digits).toFixed(digits));
}

export function fromAirwallexAmount(amount: unknown, currency: string) {
  const value = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(value)) return NaN;
  return Math.round(value * 10 ** currencyMinorDigits(currency));
}

/** Airwallex native webhooks: HMAC-SHA256 of `x-timestamp` + raw body, header `x-signature`. */
export const AIRWALLEX_SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000;

export function verifyAirwallexWebhook(input: {
  body: string;
  signature: string | null;
  timestamp: string | null;
  secret: string;
  now?: number;
}): { ok: true } | { ok: false; reason: "missing" | "timestamp" | "stale" | "mismatch" } {
  const timestamp = (input.timestamp ?? "").trim();
  const signature = (input.signature ?? "").trim();
  if (!signature || !input.secret || !timestamp) return { ok: false, reason: "missing" };
  if (!/^\d+$/.test(timestamp)) return { ok: false, reason: "timestamp" };
  const numeric = Number(timestamp);
  const millis = numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  const now = input.now ?? Date.now();
  if (Math.abs(now - millis) > AIRWALLEX_SIGNATURE_TOLERANCE_MS) return { ok: false, reason: "stale" };
  const digest = createHmac("sha256", input.secret).update(`${timestamp}${input.body}`).digest("hex");
  const presented = Buffer.from(signature);
  const expected = Buffer.from(digest);
  if (presented.length !== expected.length) return { ok: false, reason: "mismatch" };
  return timingSafeEqual(presented, expected) ? { ok: true } : { ok: false, reason: "mismatch" };
}

/**
 * Maps an Airwallex payment event onto the marketplace ledger event vocabulary.
 * Domain code never sees Airwallex types; the webhook route calls this then applyMarketplaceEvent.
 */
export function parseAirwallexWebhook(body: string):
  | {
      ok: true;
      eventId: string;
      eventType: "funding.held" | "payout.released" | "payout.refunded" | "payout.returned" | "split.settled" | "split.returned";
      fundingId: string;
      amountCents: number;
      currency?: string;
      milestoneId?: string;
    }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, error: "Invalid JSON." };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, error: "Invalid payload." };
  const record = parsed as {
    id?: unknown;
    name?: unknown;
    data?: {
      object?: {
        id?: unknown;
        amount?: unknown;
        currency?: unknown;
        metadata?: { fundingId?: unknown; milestoneId?: unknown };
      };
    };
  };
  const name = String(record.name ?? "");
  const eventType =
    name === "payment_intent.succeeded"
      ? "funding.held"
      : name === "funds_split.released"
        ? "split.settled"
        : name === "payment_intent.refunded"
          ? "payout.refunded"
          : name === "funds_split.returned"
            ? "split.returned"
            : null;
  // Checkout Session payments carry the funding id as the merchant order id.
  const fundingId = record.data?.object?.metadata?.fundingId ?? (record.data?.object as { merchant_order_id?: unknown } | undefined)?.merchant_order_id;
  const amount = record.data?.object?.amount;
  if (!eventType || typeof fundingId !== "string" || typeof record.id !== "string") {
    return { ok: false, error: "Airwallex event is missing a funding id." };
  }
  const currencyRaw = record.data?.object?.currency;
  const currency = typeof currencyRaw === "string" ? currencyRaw.trim().toUpperCase() : "";
  // Airwallex sends major units; the ledger keeps minor units.
  const amountCents = fromAirwallexAmount(amount, /^[A-Z]{3}$/.test(currency) ? currency : "USD");
  if (!Number.isInteger(amountCents) || amountCents < 0) return { ok: false, error: "Amount is invalid." };
  const milestoneId = record.data?.object?.metadata?.milestoneId;
  return {
    ok: true,
    eventId: record.id,
    eventType,
    fundingId,
    amountCents,
    currency: /^[A-Z]{3}$/.test(currency) ? currency : undefined,
    milestoneId: typeof milestoneId === "string" ? milestoneId : undefined,
  };
}

/** One-time mentorship intent. No holding account and no milestone splits. */
export function airwallexMentorshipIntentBody(input: { requestId: string; amountCents: number; currency: string }) {
  return {
    request_id: `mentorship_${input.requestId}`,
    amount: toAirwallexAmount(input.amountCents, input.currency),
    currency: input.currency,
    merchant_order_id: `mentorship_${input.requestId}`,
    metadata: { purpose: "mentorship", requestId: input.requestId },
  };
}

export async function createAirwallexMentorshipIntent(input: {
  baseUrl: string;
  token: string;
  requestId: string;
  amountCents: number;
  currency: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; paymentId: string } | { ok: false; error: string }> {
  const created = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: "/api/v1/pa/payment_intents/create",
    method: "POST",
    body: airwallexMentorshipIntentBody(input),
    fetchImpl: input.fetchImpl,
  });
  if (!created.ok) return created;
  const paymentId = typeof created.payload.id === "string" ? created.payload.id : "";
  if (!paymentId) return { ok: false, error: "Airwallex did not return a payment id." };
  return { ok: true, paymentId };
}

export function parseAirwallexMentorshipWebhook(body: string):
  | { ok: true; eventId: string; requestId: string; paymentId: string; paid: boolean }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, error: "Invalid JSON." };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, error: "Invalid payload." };
  const record = parsed as {
    id?: unknown;
    name?: unknown;
    data?: { object?: { id?: unknown; metadata?: { purpose?: unknown; requestId?: unknown } } };
  };
  const purpose = record.data?.object?.metadata?.purpose;
  const requestId = record.data?.object?.metadata?.requestId;
  if (purpose !== "mentorship") return { ok: false, error: "not_mentorship" };
  if (typeof record.id !== "string" || typeof requestId !== "string" || !requestId) {
    return { ok: false, error: "Airwallex mentorship event is missing a request id." };
  }
  const paymentId = typeof record.data?.object?.id === "string" ? record.data.object.id : record.id;
  return {
    ok: true,
    eventId: record.id,
    requestId,
    paymentId,
    paid: record.name === "payment_intent.succeeded",
  };
}

/** Airwallex account ids look like acct_Ez8rpItcMMmRr0CBPPCC8w. */
export function isAirwallexAccountId(value: string) {
  return /^acct_[A-Za-z0-9_-]{6,}$/.test(value.trim());
}

export async function loginAirwallex(input: {
  baseUrl: string;
  clientId: string;
  apiKey: string;
  /** Another account in the same Airwallex organisation to act as (x-login-as). */
  loginAs?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ ok: true; token: string; expiresAt: number } | { ok: false; error: string }> {
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    path: "/api/v1/authentication/login",
    method: "POST",
    body: {},
    headers: { "x-client-id": input.clientId, "x-api-key": input.apiKey, ...(input.loginAs ? { "x-login-as": input.loginAs } : {}) },
    fetchImpl: input.fetchImpl,
    sleep: input.sleep,
  });
  if (!read.ok) {
    if (input.loginAs && /invalid account id format/i.test(read.error)) {
      return {
        ok: false,
        error: `"${input.loginAs}" is not an Airwallex account id. Account ids start with acct_ (Airwallex: Settings → Account details). Fix the account on Account roles. Nothing was charged.`,
      };
    }
    if (input.loginAs && /login_as_unauthorized|permission to login as/i.test(read.error)) {
      return {
        ok: false,
        error: `The Airwallex API key cannot act for ${input.loginAs}. In Airwallex, give the API key access to every account in the Influrios organisation (Developer → API keys), then try again.`,
      };
    }
    return { ok: false, error: read.error.replace("Nothing was opened.", "Nothing was charged.") };
  }
  const token = typeof read.payload.token === "string" ? read.payload.token : "";
  if (!token) return { ok: false, error: "Airwallex did not return a token. Nothing was charged." };
  const expires = Date.parse(String(read.payload.expires_at ?? ""));
  // Tokens last 30 minutes; reuse for 25 so a request never starts with one about to lapse.
  const expiresAt = Math.min(Number.isFinite(expires) ? expires - 5 * 60_000 : Infinity, Date.now() + 25 * 60_000);
  return { ok: true, token, expiresAt };
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

/** A cached access token per account and key; a new login only when it is near expiry or the key changed. */
export async function airwallexToken(input: { baseUrl: string; clientId: string; apiKey: string; loginAs?: string; fetchImpl?: typeof fetch; now?: number }) {
  const key = `${normalizeAirwallexBaseUrl(input.baseUrl)}|${input.clientId}|${createHmac("sha256", "influrios").update(input.apiKey).digest("hex")}|${input.loginAs ?? ""}`;
  const now = input.now ?? Date.now();
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt > now) return { ok: true as const, token: cached.token };
  const login = await loginAirwallex({ ...input, baseUrl: normalizeAirwallexBaseUrl(input.baseUrl) });
  if (!login.ok) return login;
  tokenCache.set(key, { token: login.token, expiresAt: login.expiresAt });
  return { ok: true as const, token: login.token };
}

/** Tests and a 401: drop cached tokens so the next call logs in again. */
export function clearAirwallexTokenCache() {
  tokenCache.clear();
}

export async function createAirwallexFunding(input: {
  baseUrl: string;
  token: string;
  request: AirwallexFundingRequest;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; paymentId: string; splitIds: string[]; url?: string } | { ok: false; error: string }> {
  if (!input.request.holdingAccountId) return { ok: false, error: "Collaboration account id is required." };
  if (input.request.splits.length < 1) return { ok: false, error: "Each milestone needs a FundsSplit." };
  const created = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: "/api/v1/pa/payment_intents/create",
    method: "POST",
    body: {
      request_id: input.request.fundingId,
      amount: toAirwallexAmount(input.request.amountCents, input.request.currency),
      currency: input.request.currency,
      merchant_order_id: input.request.fundingId,
      metadata: { fundingId: input.request.fundingId, holdingAccountId: input.request.holdingAccountId },
      funds_split: input.request.splits.map((split) => ({
        destination: split.connectedAccountId,
        amount: toAirwallexAmount(split.amountCents, input.request.currency),
        auto_release: false,
        metadata: { fundingId: input.request.fundingId, milestoneId: split.milestoneId },
      })),
    },
    fetchImpl: input.fetchImpl,
  });
  if (!created.ok) return created;
  const payload = created.payload as { id?: string; funds_split?: { id?: string }[]; next_action?: { url?: string } };
  if (!payload.id) return { ok: false, error: "Airwallex did not return a payment id." };
  return {
    ok: true,
    paymentId: payload.id,
    url: typeof payload.next_action?.url === "string" ? payload.next_action.url : undefined,
    splitIds: (payload.funds_split ?? []).map((split) => split.id).filter((id): id is string => Boolean(id)),
  };
}

/** Creator splits only. The platform fee stays in holding until the release webhook. */
export function fundingSplitPlan(input: {
  milestones: { id: string; amountCents: number; title?: string }[];
  grossCents: number;
  feeCents: number;
  financialPlan?: unknown;
  connectedAccountId: string;
  parties?: { label: string; shareBps: number; connectedAccountId: string }[] | null;
}): { ok: true; splits: AirwallexSplit[]; holdingFeeCents: number } | { ok: false; error: string } {
  const parties = input.parties && input.parties.length >= 2 ? input.parties : null;
  if (!parties && !input.connectedAccountId.trim()) {
    return { ok: false, error: "A connected account is required. Nothing was charged." };
  }
  if (input.milestones.length < 1) return { ok: false, error: "Each milestone needs a FundsSplit." };
  const splits: AirwallexSplit[] = [];
  let holdingFeeCents = 0;
  for (let index = 0; index < input.milestones.length; index += 1) {
    const milestone = input.milestones[index];
    const legs = splitMilestoneRelease({
      releasableCents: milestone.amountCents,
      fundingGrossCents: input.grossCents,
      fundingFeeCents: input.feeCents,
      financialPlanJson: input.financialPlan,
      milestoneTitle: milestone.title,
      milestoneIndex: index,
    });
    holdingFeeCents += legs.feeCents;
    if (legs.creatorCents <= 0) continue;
    if (!parties) {
      splits.push({
        milestoneId: milestone.id,
        amountCents: legs.creatorCents,
        connectedAccountId: input.connectedAccountId,
      });
      continue;
    }
    const lines = shareLines(legs.creatorCents, parties);
    if (!lines) return { ok: false, error: "Creator shares must add up to 100%. Nothing was charged." };
    for (const line of lines) {
      const party = parties.find((row) => row.label === line.label);
      if (!party || line.amountCents <= 0) continue;
      splits.push({
        milestoneId: milestone.id,
        amountCents: line.amountCents,
        connectedAccountId: party.connectedAccountId,
      });
    }
  }
  if (splits.length < 1) return { ok: false, error: "Each milestone needs a FundsSplit." };
  return { ok: true, splits, holdingFeeCents };
}

/** Fee stays in holding through intent, hold, and approval. It moves on the release webhook. */
export function feeHoldingSnapshot(input: {
  grossCents: number;
  feeCents: number;
  stage: "intent" | "held" | "approved" | "released";
}): { holdingCents: number; operationsFeeCents: number } {
  if (input.stage === "released") {
    return { holdingCents: 0, operationsFeeCents: input.feeCents };
  }
  return { holdingCents: input.grossCents, operationsFeeCents: 0 };
}

/** An Airwallex intent exists only when the jurisdiction list includes this rail. An empty list does not. */
export function jurisdictionAllowsAirwallexIntent(approvedProviderIds: readonly string[]): { ok: true } | { ok: false; error: string } {
  const allowed = approvedProviderIds.map((id) => id.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes("airwallex")) {
    return { ok: false, error: "This jurisdiction does not list Airwallex. Nothing was charged." };
  }
  return { ok: true };
}

export function splitIdsForMilestone(value: unknown, milestoneId: string, columnId?: string | null): string[] {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const raw = (value as Record<string, unknown>)[milestoneId];
    if (typeof raw === "string" && raw.trim()) return [raw.trim()];
    if (Array.isArray(raw)) {
      return raw.filter((id): id is string => typeof id === "string" && Boolean(id.trim())).map((id) => id.trim());
    }
  }
  return columnId?.trim() ? [columnId.trim()] : [];
}

export function airwallexIntroFeeIntentBody(input: { intentRef: string; introId: string; amountCents: number; currency: string }) {
  return {
    request_id: input.intentRef,
    amount: toAirwallexAmount(input.amountCents, input.currency),
    currency: input.currency,
    merchant_order_id: input.intentRef,
    metadata: { purpose: "intro_fee", intentRef: input.intentRef, introId: input.introId },
  };
}

export function parseAirwallexIntroFeeWebhook(body: string):
  | { ok: true; eventId: string; intentRef: string; paymentId: string; paid: boolean }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, error: "Invalid JSON." };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, error: "Invalid payload." };
  const record = parsed as {
    id?: unknown;
    name?: unknown;
    data?: { object?: { id?: unknown; metadata?: { purpose?: unknown; intentRef?: unknown } } };
  };
  if (record.data?.object?.metadata?.purpose !== "intro_fee") return { ok: false, error: "not_intro_fee" };
  const intentRef = record.data?.object?.metadata?.intentRef;
  if (typeof record.id !== "string" || typeof intentRef !== "string" || !intentRef) {
    return { ok: false, error: "Airwallex intro fee event is missing an intent reference." };
  }
  const paymentId = typeof record.data?.object?.id === "string" ? record.data.object.id : record.id;
  return { ok: true, eventId: record.id, intentRef, paymentId, paid: record.name === "payment_intent.succeeded" };
}

export type CorridorCapabilityPatch = {
  accountType?: string;
  currencies?: string[];
  payoutMethod?: string;
};

function firstText(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function currencyList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === "string") return item.trim().toUpperCase();
      if (item && typeof item === "object" && "currency" in item && typeof item.currency === "string") {
        return item.currency.trim().toUpperCase();
      }
      return "";
    })
    .filter((code) => /^[A-Z]{3}$/.test(code));
}

/** Copies account type, currencies, and payout method only when the payload includes them. */
export function capabilityPatchFromAirwallex(payload: unknown): CorridorCapabilityPatch {
  if (!payload || typeof payload !== "object") return {};
  const row = payload as Record<string, unknown>;
  const nested = row.data && typeof row.data === "object" ? (row.data as Record<string, unknown>) : null;
  const source = firstText(row.account_type, row.accountType, row.payout_method, row.payoutMethod) || currencyList(row.currencies ?? row.supported_currencies).length
    ? row
    : nested ?? row;
  const patch: CorridorCapabilityPatch = {};
  const accountType = firstText(source.account_type, source.accountType);
  if (accountType) patch.accountType = accountType.slice(0, 80);
  const currencies = currencyList(source.currencies ?? source.supported_currencies);
  if (currencies.length > 0) patch.currencies = currencies;
  const payoutMethod = firstText(source.payout_method, source.payoutMethod);
  if (payoutMethod) patch.payoutMethod = payoutMethod.slice(0, 80);
  return patch;
}

export function capabilityRowData(patch: CorridorCapabilityPatch): {
  accountType?: string;
  currenciesJson?: string[];
  payoutMethod?: string;
} {
  const data: { accountType?: string; currenciesJson?: string[]; payoutMethod?: string } = {};
  if (patch.accountType) data.accountType = patch.accountType;
  if (patch.currencies && patch.currencies.length > 0) data.currenciesJson = patch.currencies;
  if (patch.payoutMethod) data.payoutMethod = patch.payoutMethod;
  return data;
}

type AirwallexFetch = {
  baseUrl: string;
  /** Bearer token; omitted only for the login call. */
  token?: string;
  path: string;
  method: "GET" | "POST";
  body?: unknown;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

/** Never surface HTML/nginx bodies to members — those used to appear as `?error=<!DOCTYPE…`. */
export function humanizeAirwallexHttpError(status: number, body: string): string {
  const trimmed = (body ?? "").trim();
  if (!trimmed) {
    return `Airwallex returned HTTP ${status}. Check the base URL and API credentials on Payment gateways. Nothing was opened.`;
  }
  if (/^</.test(trimmed) || /<!DOCTYPE/i.test(trimmed) || /<html[\s>]/i.test(trimmed)) {
    return `Airwallex returned HTTP ${status} (HTML instead of JSON). Check the base URL and API credentials on Payment gateways. Nothing was opened.`;
  }
  try {
    const parsed = JSON.parse(trimmed) as { message?: unknown; error?: unknown; code?: unknown; details?: unknown };
    const code = typeof parsed.code === "string" ? parsed.code.trim() : "";
    const msg = typeof parsed.message === "string" ? parsed.message.trim() : "";
    if (/credentials_invalid/i.test(code) || /UNAUTHORIZED/i.test(msg) || /Access Denied/i.test(trimmed)) {
      return (
        "Airwallex rejected the client id / API key (UNAUTHORIZED). On Payment gateways use matching sandbox or live pair: " +
        "sandbox keys with https://api.sandbox.airwallex.com, live keys with https://api.airwallex.com. Re-save the secret and enable the gateway. Nothing was opened."
      );
    }
    if (/insufficient permission/i.test(msg) || /insufficient_permission/i.test(code)) {
      return (
        "Airwallex: the API key is missing a permission for this (Developer → API keys). Influrios needs: account details and balances (read); " +
        "payment acceptance, billing, payouts and beneficiaries, and connected accounts and transfers (read and write). If the key is linked to several accounts, also save the main account id as the Collaboration account on Account roles. Nothing was opened."
      );
    }
    const detail =
      msg ||
      (typeof parsed.error === "string" && parsed.error.trim()) ||
      code ||
      "";
    const details = parsed.details && typeof parsed.details === "object" ? (parsed.details as { errors?: unknown }) : {};
    const fields = Array.isArray(details.errors)
      ? [...new Set(details.errors.map((row) => (row && typeof row === "object" ? String((row as { source?: unknown }).source ?? "") : "")).filter(Boolean))]
      : [];
    const where = fields.length ? ` (fields: ${fields.join(", ").slice(0, 200)})` : "";
    if (detail) return `Airwallex: ${detail.slice(0, 200)}${where}. Nothing was opened.`;
  } catch {
    /* not JSON */
  }
  const oneLine = trimmed.replace(/\s+/g, " ").slice(0, 200);
  return `Airwallex returned HTTP ${status}: ${oneLine}. Nothing was opened.`;
}

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Wait before retry n (1-based): Retry-After when Airwallex sends it, else 0.5s, 1s, 2s with jitter. */
export function airwallexRetryDelay(attempt: number, retryAfter: string | null) {
  const seconds = Number(retryAfter);
  if (retryAfter && Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 10_000);
  return Math.min(500 * 2 ** (attempt - 1), 4_000) + Math.floor(Math.random() * 200);
}

/**
 * One Airwallex API call: pinned API version, 15 second timeout, and up to three attempts on 429 and
 * 5xx answers or a dropped connection. Every POST carries a request_id, so Airwallex treats a retry as
 * the same request and never acts twice.
 */
export async function airwallexRequest(
  input: AirwallexFetch,
): Promise<{ ok: true; payload: Record<string, unknown> } | { ok: false; error: string; status?: number }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const sleep = input.sleep ?? defaultSleep;
  const url = `${normalizeAirwallexBaseUrl(input.baseUrl)}${input.path}`;
  const headers: Record<string, string> = { "content-type": "application/json", "x-api-version": AIRWALLEX_API_VERSION, ...(input.headers ?? {}) };
  if (input.token) headers.authorization = `Bearer ${input.token}`;
  let lastError = "Airwallex could not be reached. Nothing was opened.";
  let lastStatus: number | undefined;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: input.method,
        headers,
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      if (attempt < 3) {
        await sleep(airwallexRetryDelay(attempt, null));
        continue;
      }
      return { ok: false, error: lastError };
    }
    const text = await response.text();
    if (!response.ok) {
      lastStatus = response.status;
      lastError = humanizeAirwallexHttpError(response.status, text);
      if (RETRY_STATUSES.has(response.status) && attempt < 3) {
        await sleep(airwallexRetryDelay(attempt, response.headers.get("retry-after")));
        continue;
      }
      return { ok: false, error: lastError, status: lastStatus };
    }
    if (!text.trim()) return { ok: true, payload: {} };
    try {
      const payload = JSON.parse(text) as unknown;
      if (!payload || typeof payload !== "object") return { ok: false, error: "Airwallex returned an unreadable response." };
      return { ok: true, payload: payload as Record<string, unknown> };
    } catch {
      return { ok: false, error: "Airwallex returned an unreadable response." };
    }
  }
  return { ok: false, error: lastError, status: lastStatus };
}

export async function getAirwallexFundingStatus(input: {
  baseUrl: string;
  token: string;
  paymentId: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; status: string; attemptStatus: string } | { ok: false; error: string }> {
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: `/api/v1/pa/payment_intents/${encodeURIComponent(input.paymentId)}`,
    method: "GET",
    fetchImpl: input.fetchImpl,
  });
  if (!read.ok) return read;
  const status = typeof read.payload.status === "string" ? read.payload.status : "";
  if (!status) return { ok: false, error: "Airwallex did not return a payment status." };
  const attempt = (read.payload.latest_payment_attempt ?? {}) as Record<string, unknown>;
  return { ok: true, status, attemptStatus: typeof attempt.status === "string" ? attempt.status : "" };
}

/**
 * The card money of a payment has been settled by Airwallex (it then reaches the wallet in the daily
 * settlement batch). Before this, the payment is only captured and its money is not the platform's to pay out.
 */
export function airwallexPaymentSettled(attemptStatus: string) {
  return attemptStatus === "SETTLED" || attemptStatus === "PAID";
}

export async function cancelAirwallexFunding(input: {
  baseUrl: string;
  token: string;
  paymentId: string;
  requestId: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; paymentId: string; booked: false } | { ok: false; error: string }> {
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: `/api/v1/pa/payment_intents/${encodeURIComponent(input.paymentId)}/cancel`,
    method: "POST",
    body: { request_id: input.requestId, cancellation_reason: "requested_by_customer" },
    fetchImpl: input.fetchImpl,
  });
  if (!read.ok) return read;
  return { ok: true, paymentId: input.paymentId, booked: false };
}

export async function releaseAirwallexSplit(input: {
  baseUrl: string;
  token: string;
  splitId: string;
  requestId: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; splitId: string; booked: false } | { ok: false; error: string }> {
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: `/api/v1/pa/funds_splits/${encodeURIComponent(input.splitId)}/release`,
    method: "POST",
    body: { request_id: input.requestId },
    fetchImpl: input.fetchImpl,
  });
  if (!read.ok) return read;
  return { ok: true, splitId: input.splitId, booked: false };
}

export async function refundAirwallexPayment(input: {
  baseUrl: string;
  token: string;
  paymentId: string;
  requestId: string;
  amountCents?: number;
  currency?: string;
  metadata?: Record<string, string>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; refundId: string; booked: false; status: string } | { ok: false; error: string }> {
  const body: { request_id: string; payment_intent_id: string; reason: string; amount?: number; metadata?: Record<string, string> } = {
    request_id: input.requestId.slice(0, 64),
    payment_intent_id: input.paymentId,
    reason: "requested_by_customer",
    ...(input.metadata ? { metadata: input.metadata } : {}),
  };
  if (input.amountCents != null) body.amount = toAirwallexAmount(input.amountCents, input.currency ?? "USD");
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: "/api/v1/pa/refunds/create",
    method: "POST",
    body,
    fetchImpl: input.fetchImpl,
  });
  if (!read.ok) return read;
  const refundId = typeof read.payload.id === "string" ? read.payload.id : input.requestId;
  return { ok: true, refundId, booked: false, status: String(read.payload.status ?? "").toUpperCase() };
}

export async function getAirwallexPayoutStatus(input: {
  baseUrl: string;
  token: string;
  splitId: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: `/api/v1/pa/funds_splits/${encodeURIComponent(input.splitId)}`,
    method: "GET",
    fetchImpl: input.fetchImpl,
  });
  if (!read.ok) return read;
  const status = typeof read.payload.status === "string" ? read.payload.status : "";
  if (!status) return { ok: false, error: "Airwallex did not return a payout status." };
  return { ok: true, status };
}

export async function reconcileAirwallexTransaction(input: {
  baseUrl: string;
  token: string;
  paymentId: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; status: string; booked: false } | { ok: false; error: string }> {
  const status = await getAirwallexFundingStatus(input);
  if (!status.ok) return status;
  return { ok: true, status: status.status, booked: false };
}

export async function createAirwallexIntroFeeIntent(input: {
  baseUrl: string;
  token: string;
  intentRef: string;
  introId: string;
  amountCents: number;
  currency: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; paymentId: string; url?: string } | { ok: false; error: string }> {
  const created = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: "/api/v1/pa/payment_intents/create",
    method: "POST",
    body: airwallexIntroFeeIntentBody(input),
    fetchImpl: input.fetchImpl,
  });
  if (!created.ok) return created;
  const payload = created.payload as { id?: string; next_action?: { url?: string } };
  if (!payload.id) return { ok: false, error: "Airwallex did not return a payment id." };
  return { ok: true, paymentId: payload.id, url: typeof payload.next_action?.url === "string" ? payload.next_action.url : undefined };
}

/** A full connected account; the influencer's own acceptance of Airwallex's full service terms is passed on. */
export async function createAirwallexConnectedAccount(input: {
  baseUrl: string;
  token: string;
  email: string;
  requestId: string;
  terms: RecipientTerms;
  /** The influencer's name: their verified legal name, else their profile name. */
  name: string;
  countryCode: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; accountId: string; url?: string } | { ok: false; error: string }> {
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: "/api/v1/accounts/create",
    method: "POST",
    body: connectedAccountBody(input),
    fetchImpl: input.fetchImpl,
  });
  if (!read.ok) return read;
  const accountId = typeof read.payload.id === "string" ? read.payload.id.trim() : "";
  if (!accountId) return { ok: false, error: "Airwallex did not return a connected account id. Nothing was stored." };
  const nextAction = read.payload.next_action as { url?: string } | undefined;
  const url = typeof nextAction?.url === "string" ? nextAction.url : typeof read.payload.url === "string" ? read.payload.url : undefined;
  return { ok: true, accountId, url };
}

/**
 * Body for a full connected account that finishes in Airwallex's hosted onboarding. Airwallex requires
 * account_details, and its hosted flow supports business accounts only, so the account starts as a
 * business named after the influencer in their country; Airwallex's form collects the rest (structure,
 * address, identity). Source: Airwallex hosted onboarding guide, read December 2026.
 */
export function connectedAccountBody(input: { email: string; requestId: string; terms: RecipientTerms; name: string; countryCode: string }) {
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 100);
  return {
    request_id: input.requestId,
    ...(name ? { nickname: name } : {}),
    account_details: {
      legal_entity_type: "BUSINESS",
      business_details: {
        ...(name ? { business_name: name } : {}),
        registration_address: { country_code: input.countryCode.toUpperCase() },
      },
    },
    primary_contact: { email: input.email },
    customer_agreements: {
      agreed_to_data_usage: true,
      agreed_to_terms_and_conditions: true,
      terms_and_conditions: {
        agreed_at: input.terms.agreedAt,
        service_agreement_type: "FULL",
        device_data: { ip_address: input.terms.ipAddress, user_agent: input.terms.userAgent.slice(0, 500) },
      },
    },
  };
}

/** Hosted KYC/onboarding: create flow then authorize to get a short-lived redirect URL. */
export async function createAirwallexHostedOnboarding(input: {
  baseUrl: string;
  token: string;
  accountId: string;
  template: string;
  returnUrl: string;
  errorUrl: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; url: string; flowId: string } | { ok: false; error: string }> {
  const template = input.template.trim();
  if (!template) {
    return { ok: false, error: "Save the Airwallex hosted flow template id on Payment gateways. Nothing was opened." };
  }
  const created = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: "/api/v1/hosted_flows/create",
    method: "POST",
    body: {
      account_id: input.accountId,
      template,
      return_url: input.returnUrl,
      error_url: input.errorUrl,
    },
    fetchImpl: input.fetchImpl,
  });
  if (!created.ok) return created;
  const flowId = typeof created.payload.id === "string" ? created.payload.id.trim() : "";
  if (!flowId) return { ok: false, error: "Airwallex did not return a hosted flow id. Nothing was opened." };
  const authorized = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: `/api/v1/hosted_flows/${encodeURIComponent(flowId)}/authorize`,
    method: "POST",
    body: {},
    fetchImpl: input.fetchImpl,
  });
  if (!authorized.ok) return authorized;
  const url = typeof authorized.payload.url === "string" ? authorized.payload.url.trim() : "";
  if (!url.startsWith("https://")) {
    return { ok: false, error: "Airwallex did not return a hosted onboarding URL. Nothing was opened." };
  }
  return { ok: true, url, flowId };
}

export async function fetchAirwallexCountryCapability(input: {
  baseUrl: string;
  token: string;
  countryCode: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; payload: unknown } | { ok: false; error: string }> {
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: `/api/v1/reference/country_capabilities?country_code=${encodeURIComponent(input.countryCode)}`,
    method: "GET",
    fetchImpl: input.fetchImpl,
  });
  if (!read.ok) return read;
  return { ok: true, payload: read.payload };
}

/**
 * Countries where Airwallex opens a full connected account, which runs Airwallex's full identity check.
 * Elsewhere Airwallex offers only ledger accounts (light screening), which is not KYC.
 * Source: Airwallex connected accounts regional availability, read December 2026.
 */
export const AIRWALLEX_IDENTITY_COUNTRIES = [
  "AU", "AT", "BE", "BG", "CA", "KY", "CN", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "GF", "DE", "GI", "GR", "GP", "HK",
  "HU", "IS", "IE", "IM", "IL", "IT", "LV", "LI", "LT", "LU", "MO", "MY", "MT", "MQ", "YT", "NL", "NZ", "NO", "PL", "PT",
  "PR", "RE", "RO", "MF", "SG", "SK", "SI", "ES", "SE", "CH", "GB", "US", "VN", "VG", "VI",
] as const;

// ---------- accounts, balances and beneficiaries ----------

type AuthInput = { baseUrl: string; token: string; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> };

/** Airwallex's Global Recipient agreement, which an influencer accepts before a ledger account is opened. */
export const AIRWALLEX_RECIPIENT_TERMS_URL = "https://www.airwallex.com/terms/recipient-agreement-global";

export type RecipientTerms = { agreedAt: string; ipAddress: string; userAgent: string };

/**
 * Body for a ledger (recipient) account for one influencer: a non-registered sole proprietor with the
 * verified name and date of birth, and the influencer's own acceptance of the Global Recipient terms.
 */
export function ledgerAccountBody(input: {
  identifier: string;
  email: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  countryCode: string;
  industryCategoryCode: string;
  profileUrl: string;
  terms: RecipientTerms;
}) {
  return {
    request_id: `ledger_${input.identifier}`,
    identifier: input.identifier,
    nickname: `${input.firstName} ${input.lastName}`.slice(0, 100),
    account_details: {
      business_person_details: [
        {
          first_name: input.firstName,
          last_name: input.lastName,
          date_of_birth: input.dateOfBirth,
          roles: ["CONTROLLING_PERSON"],
        },
      ],
      business_details: {
        business_structure: "NON_REGISTERED_SOLE_PROPRIETOR",
        industry_category_code: input.industryCategoryCode,
        business_address: { country_code: input.countryCode },
        url: input.profileUrl,
      },
    },
    customer_agreements: {
      agreed_to_terms_and_conditions: true,
      agreed_to_data_usage: true,
      opt_in_for_marketing: false,
      terms_and_conditions: {
        agreed_at: input.terms.agreedAt,
        service_agreement_type: "RECIPIENT",
        device_data: { ip_address: input.terms.ipAddress, user_agent: input.terms.userAgent.slice(0, 500) },
      },
    },
    primary_contact: { email: input.email },
    metadata: { influrios_creator: input.identifier.slice(0, 150) },
  };
}

export async function createAirwallexLedgerAccount(input: AuthInput & { body: ReturnType<typeof ledgerAccountBody> }) {
  const read = await airwallexRequest({ ...input, path: "/api/v1/accounts/create", method: "POST", body: input.body });
  if (!read.ok) return read;
  const accountId = typeof read.payload.id === "string" ? read.payload.id : "";
  if (!accountId) return { ok: false as const, error: "Airwallex did not return an account id. Nothing was stored." };
  return { ok: true as const, accountId, status: String(read.payload.status ?? "") };
}

/** A further account (own wallet) under an existing legal entity, for Subscription, Tax or Operations. */
export async function createAirwallexEntityAccount(
  input: AuthInput & { legalEntityId: string; nickname: string; email: string; requestId: string },
) {
  const read = await airwallexRequest({
    ...input,
    path: "/api/v1/accounts/create",
    method: "POST",
    body: {
      request_id: input.requestId,
      nickname: input.nickname,
      account_details: { legal_entity_id: input.legalEntityId },
      primary_contact: { email: input.email },
    },
  });
  if (!read.ok) return read;
  const accountId = typeof read.payload.id === "string" ? read.payload.id : "";
  if (!accountId) return { ok: false as const, error: "Airwallex did not return an account id. Nothing was stored." };
  return { ok: true as const, accountId, status: String(read.payload.status ?? "") };
}

export async function getAirwallexAccount(input: AuthInput & { accountId: string }) {
  const read = await airwallexRequest({ ...input, path: `/api/v1/accounts/${encodeURIComponent(input.accountId)}`, method: "GET" });
  if (!read.ok) return read;
  return { ok: true as const, status: String(read.payload.status ?? ""), payload: read.payload };
}

/** Airwallex account status to the gateway account status Influrios stores. */
export function gatewayStatusFromAirwallex(status: string) {
  const value = status.toUpperCase();
  if (value === "ACTIVE") return "VERIFIED" as const;
  if (value === "SUSPENDED" || value === "CLOSED") return "RESTRICTED" as const;
  if (value === "SUBMITTED" || value === "ACTION_REQUIRED" || value === "CREATED") return "PENDING" as const;
  return "UNVERIFIED" as const;
}

export type AirwallexBalance = { currency: string; availableCents: number; pendingCents: number; reservedCents: number; totalCents: number };

/** Current balances of the platform wallet, or of another account with x-on-behalf-of. */
export async function getAirwallexBalances(input: AuthInput & { onBehalfOf?: string }) {
  const read = await airwallexRequest({
    ...input,
    path: "/api/v1/balances/current",
    method: "GET",
    headers: input.onBehalfOf ? { "x-on-behalf-of": input.onBehalfOf } : undefined,
  });
  if (!read.ok) return read;
  const rows = Array.isArray(read.payload) ? read.payload : Array.isArray((read.payload as { items?: unknown }).items) ? ((read.payload as { items: unknown[] }).items) : Object.values(read.payload);
  const balances: AirwallexBalance[] = (rows as Record<string, unknown>[])
    .filter((row) => row && typeof row === "object" && typeof row.currency === "string")
    .map((row) => {
      const currency = String(row.currency).toUpperCase();
      return {
        currency,
        availableCents: fromAirwallexAmount(row.available_amount ?? 0, currency),
        pendingCents: fromAirwallexAmount(row.pending_amount ?? 0, currency),
        reservedCents: fromAirwallexAmount(row.reserved_amount ?? 0, currency),
        totalCents: fromAirwallexAmount(row.total_amount ?? 0, currency),
      };
    });
  return { ok: true as const, balances };
}

export type BankFormField = {
  path: string;
  key: string;
  label: string;
  required: boolean;
  kind: "input" | "select";
  options: { label: string; value: string }[];
  pattern: string;
  placeholder: string;
  description: string;
  defaultValue: string;
};

/** Fields Influrios fills itself: the person, their country and currency, and the same-name account name. */
const FIXED_PATHS = new Set([
  "beneficiary.entity_type",
  "beneficiary.bank_details.bank_country_code",
  "beneficiary.bank_details.account_currency",
  "beneficiary.bank_details.account_name",
  "beneficiary.first_name",
  "beneficiary.last_name",
  "beneficiary.date_of_birth",
  "transfer_method",
  "transfer_methods",
]);

/** Airwallex's form schema to the fields the influencer fills in. Dynamic selects become text inputs. */
export function bankFormFields(payload: unknown): BankFormField[] {
  const fields = Array.isArray((payload as { fields?: unknown } | null)?.fields) ? ((payload as { fields: unknown[] }).fields) : [];
  const out: BankFormField[] = [];
  for (const raw of fields as Record<string, unknown>[]) {
    if (!raw || raw.enabled === false) continue;
    const field = (raw.field ?? {}) as Record<string, unknown>;
    const path = String(raw.path ?? "");
    if (!path || FIXED_PATHS.has(path)) continue;
    const type = String(field.type ?? "INPUT").toUpperCase();
    const options = Array.isArray(field.options)
      ? (field.options as Record<string, unknown>[]).map((option) => ({ label: String(option.label ?? option.value ?? ""), value: String(option.value ?? "") })).filter((option) => option.value)
      : [];
    const rule = (raw.rule ?? {}) as Record<string, unknown>;
    out.push({
      path,
      key: String(field.key ?? path.split(".").pop() ?? path),
      label: String(field.label ?? field.key ?? path),
      required: raw.required === true,
      kind: (type === "SELECT" || type === "RADIO") && options.length > 0 ? "select" : "input",
      options,
      pattern: typeof rule.pattern === "string" ? rule.pattern : "",
      placeholder: String(field.placeholder ?? field.example ?? ""),
      description: String(field.description ?? field.tip ?? ""),
      defaultValue: typeof field.default === "string" ? field.default : "",
    });
  }
  return out;
}

/** Check each value against the schema: required fields present, and the pattern when Airwallex gives one. */
export function bankFormErrors(fields: BankFormField[], values: Record<string, string>) {
  const errors: string[] = [];
  for (const field of fields) {
    const value = (values[field.path] ?? "").trim();
    if (!value) {
      if (field.required) errors.push(`Enter ${field.label}.`);
      continue;
    }
    if (field.kind === "select" && !field.options.some((option) => option.value === value)) errors.push(`Choose ${field.label}.`);
    else if (field.pattern) {
      try {
        if (!new RegExp(`^(?:${field.pattern})$`).test(value)) errors.push(`Check ${field.label}.`);
      } catch {
        /* a pattern JavaScript cannot read is left to Airwallex */
      }
    }
  }
  return errors;
}

/** Nested request body from "beneficiary.bank_details.account_number" style paths. */
export function setPath(target: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) {
    if (!node[part] || typeof node[part] !== "object") node[part] = {};
    node = node[part] as Record<string, unknown>;
  }
  node[parts.at(-1)!] = value;
}

/** The beneficiary for an influencer's own bank account, paid from the Collaboration account through their ledger account. */
export function influencerBeneficiary(input: {
  fields: BankFormField[];
  values: Record<string, string>;
  legalName: string;
  firstName: string;
  lastName: string;
  countryCode: string;
  currency: string;
  ledgerAccountId: string;
}) {
  const body: Record<string, unknown> = {};
  for (const field of input.fields) {
    const value = (input.values[field.path] ?? "").trim();
    if (value) setPath(body, field.path, value);
  }
  setPath(body, "beneficiary.entity_type", "PERSONAL");
  setPath(body, "beneficiary.first_name", input.firstName);
  setPath(body, "beneficiary.last_name", input.lastName);
  setPath(body, "beneficiary.bank_details.bank_country_code", input.countryCode);
  setPath(body, "beneficiary.bank_details.account_currency", input.currency);
  // Airwallex pays a ledger account's bank only when the account name is the person's own name.
  setPath(body, "beneficiary.bank_details.account_name", input.legalName);
  setPath(body, "beneficiary.additional_info.recipient_account_id", input.ledgerAccountId);
  return body as { beneficiary: Record<string, unknown> };
}

export async function getAirwallexBankForm(input: AuthInput & { countryCode: string; currency: string }) {
  const read = await airwallexRequest({
    ...input,
    path: "/api/v1/beneficiary_form_schemas/generate",
    method: "POST",
    body: { bank_country_code: input.countryCode, account_currency: input.currency, entity_type: "PERSONAL", transfer_method: "LOCAL" },
  });
  if (!read.ok) return read;
  return { ok: true as const, fields: bankFormFields(read.payload) };
}

export type BankCheck = { code: string; nameMatch: string; resolvedName: string };

/** What Airwallex's account check means for the name check Influrios stores. */
export function nameCheckFromVerification(check: BankCheck) {
  if (check.code === "INVALID") return "invalid" as const;
  if (check.code === "VERIFIED") return check.nameMatch === "FULL_MATCH" ? ("match" as const) : check.nameMatch ? ("mismatch" as const) : ("cannot_verify" as const);
  return "cannot_verify" as const;
}

export async function verifyAirwallexBankAccount(input: AuthInput & { beneficiary: Record<string, unknown> }) {
  const read = await airwallexRequest({
    ...input,
    path: "/api/v1/beneficiaries/verify_account",
    method: "POST",
    body: { transfer_method: "LOCAL", entity_type: "PERSONAL", bank_details: (input.beneficiary as { bank_details?: unknown }).bank_details ?? {} },
  });
  if (!read.ok) return read;
  const details = (read.payload.details ?? {}) as Record<string, unknown>;
  return {
    ok: true as const,
    check: {
      code: String(read.payload.code ?? ""),
      nameMatch: String(details.account_name_match_result ?? ""),
      resolvedName: String(details.resolved_account_name ?? ""),
    } satisfies BankCheck,
  };
}

/** Creates the beneficiary. The caller stores its id and never creates a second one for the same person. */
export async function createAirwallexBeneficiary(input: AuthInput & { beneficiary: Record<string, unknown>; nickname: string }) {
  const read = await airwallexRequest({
    ...input,
    path: "/api/v1/beneficiaries/create",
    method: "POST",
    body: { beneficiary: input.beneficiary, transfer_methods: ["LOCAL"], nickname: input.nickname.slice(0, 100) },
  });
  if (!read.ok) return read;
  const beneficiaryId = typeof read.payload.beneficiary_id === "string" ? read.payload.beneficiary_id : typeof read.payload.id === "string" ? read.payload.id : "";
  if (!beneficiaryId) return { ok: false as const, error: "Airwallex did not return a beneficiary id. Nothing was stored." };
  return { ok: true as const, beneficiaryId };
}

// ---------- payments in, money moved between wallets, payouts out ----------

/** Request amounts are strings in major units ("250.00"). */
function amountString(minorUnits: number, currency: string) {
  return toAirwallexAmount(minorUnits, currency).toFixed(currencyMinorDigits(currency));
}

/**
 * Hosted checkout for one contract payment into the Collaboration account: a one-off inline price, so no
 * catalog product is needed and no Airwallex script runs on Influrios pages.
 */
export function checkoutSessionBody(input: {
  /** The account the payment lands in: the main Influrios account (the Collaboration account). Airwallex requires it. */
  holdingAccountId: string;
  requestId: string;
  fundingId: string;
  amountMinor: number;
  currency: string;
  title: string;
  successUrl: string;
  backUrl: string;
}) {
  return {
    account_id: input.holdingAccountId,
    mode: "PAYMENT",
    request_id: input.requestId,
    currency: input.currency,
    success_url: input.successUrl,
    back_url: input.backUrl,
    line_items: [
      {
        quantity: 1,
        price: {
          currency: input.currency,
          pricing_model: "FLAT",
          flat_amount: toAirwallexAmount(input.amountMinor, input.currency),
          product: { name: input.title.slice(0, 200) || "Collaboration payment" },
        },
      },
    ],
    metadata: { fundingId: input.fundingId },
    payment_intent_data: { merchant_order_id: input.fundingId, descriptor: "INFLURIOS" },
    // No customer is attached: with one, Airwallex offers "Save my card for future payments", and
    // Influrios one-off and pay-link payments never keep a card.
  };
}

export async function createAirwallexCheckoutSession(input: AuthInput & { body: ReturnType<typeof checkoutSessionBody> }) {
  const read = await airwallexRequest({ ...input, path: "/api/v1/checkout/checkout_sessions/create", method: "POST", body: input.body });
  if (!read.ok) return read;
  const id = typeof read.payload.id === "string" ? read.payload.id : "";
  const url = typeof read.payload.url === "string" ? read.payload.url : "";
  if (!id || !url.startsWith("https://")) return { ok: false as const, error: "Airwallex did not open a payment page. Nothing was charged." };
  return { ok: true as const, sessionId: id, url, expiresAt: String(read.payload.expires_at ?? "") };
}

export async function getAirwallexCheckoutSession(input: AuthInput & { sessionId: string }) {
  const read = await airwallexRequest({ ...input, path: `/api/v1/checkout/checkout_sessions/${encodeURIComponent(input.sessionId)}`, method: "GET" });
  if (!read.ok) return read;
  return {
    ok: true as const,
    status: String(read.payload.status ?? ""),
    url: typeof read.payload.url === "string" ? read.payload.url : "",
    paymentIntentId: typeof read.payload.payment_intent_id === "string" ? read.payload.payment_intent_id : "",
    subscriptionId: typeof read.payload.subscription_id === "string" ? read.payload.subscription_id : "",
  };
}

/** One payment intent: its status and the amount in minor units. */
export async function getAirwallexPaymentIntent(input: AuthInput & { paymentIntentId: string }) {
  const read = await airwallexRequest({ ...input, path: `/api/v1/pa/payment_intents/${encodeURIComponent(input.paymentIntentId)}`, method: "GET" });
  if (!read.ok) return read;
  const currency = String(read.payload.currency ?? "").toUpperCase();
  return {
    ok: true as const,
    id: String(read.payload.id ?? input.paymentIntentId),
    status: String(read.payload.status ?? "").toUpperCase(),
    currency,
    amountCents: fromAirwallexAmount(read.payload.amount, currency),
    capturedCents: fromAirwallexAmount(read.payload.captured_amount ?? 0, currency),
    merchantOrderId: String(read.payload.merchant_order_id ?? ""),
  };
}

/** Capture an authorised payment in full. Safe to repeat with the same request id. */
export async function captureAirwallexPaymentIntent(input: AuthInput & { paymentIntentId: string; amountCents: number; currency: string; requestId: string }) {
  const read = await airwallexRequest({
    ...input,
    path: `/api/v1/pa/payment_intents/${encodeURIComponent(input.paymentIntentId)}/capture`,
    method: "POST",
    body: { request_id: input.requestId.slice(0, 64), amount: toAirwallexAmount(input.amountCents, input.currency) },
  });
  if (!read.ok) return read;
  return { ok: true as const, status: String(read.payload.status ?? "").toUpperCase() };
}

/** The only reasons Airwallex accepts on transfers and payouts (anything else is a 400, nothing sent). */
export const AIRWALLEX_TRANSFER_REASONS = [
  "wages_salary", "donation_charitable_contribution", "personal_remittance", "transfer_to_own_account", "pension",
  "family_support", "living_expenses", "education_training", "travel", "investment_proceeds", "investment_capital",
  "loan_credit_repayment", "taxes", "goods_purchased", "business_expenses", "medical_services",
  "professional_business_services", "technical_services", "other_services", "construction", "freight", "real_estate",
  "settlement", "commission",
] as const;
export type AirwallexTransferReason = (typeof AIRWALLEX_TRANSFER_REASONS)[number];

/** Wallet to wallet: from the Collaboration account to another account, e.g. Tax, Operations or an influencer's full account. */
export async function createAirwallexWalletTransfer(
  input: AuthInput & { requestId: string; destination: string; amountMinor: number; currency: string; reason: AirwallexTransferReason; reference: string; onBehalfOf?: string },
) {
  const read = await airwallexRequest({
    ...input,
    path: "/api/v1/connected_account_transfers/create",
    method: "POST",
    headers: input.onBehalfOf ? { "x-on-behalf-of": input.onBehalfOf } : undefined,
    body: {
      request_id: input.requestId.slice(0, 50),
      destination: input.destination,
      amount: amountString(input.amountMinor, input.currency),
      currency: input.currency,
      reason: input.reason,
      reference: input.reference.slice(0, 140),
    },
  });
  if (!read.ok) return read;
  const id = typeof read.payload.id === "string" ? read.payload.id : "";
  if (!id) return { ok: false as const, error: "Airwallex did not return a transfer id." };
  return { ok: true as const, transferId: id, status: String(read.payload.status ?? "") };
}

/** A payout to a saved beneficiary; with onBehalfOf it is paid from that account's own wallet. */
export async function createAirwallexPayout(
  input: AuthInput & {
    requestId: string;
    beneficiaryId: string;
    amountMinor: number;
    currency: string;
    reference: string;
    reason: AirwallexTransferReason;
    onBehalfOf?: string;
    metadata?: Record<string, string>;
  },
) {
  const read = await airwallexRequest({
    ...input,
    path: "/api/v1/transfers/create",
    method: "POST",
    headers: input.onBehalfOf ? { "x-on-behalf-of": input.onBehalfOf } : undefined,
    body: {
      request_id: input.requestId,
      beneficiary_id: input.beneficiaryId,
      transfer_currency: input.currency,
      transfer_amount: amountString(input.amountMinor, input.currency),
      source_currency: input.currency,
      transfer_method: "LOCAL",
      reason: input.reason,
      reference: input.reference.slice(0, 140),
      metadata: input.metadata ?? {},
    },
  });
  if (!read.ok) return read;
  const id = typeof read.payload.id === "string" ? read.payload.id : "";
  if (!id) return { ok: false as const, error: "Airwallex did not return a payout id." };
  return { ok: true as const, transferId: id, status: String(read.payload.status ?? "") };
}

export type AirwallexMovementEvent = {
  eventId: string;
  kind: "payout" | "wallet_transfer";
  objectId: string;
  requestId: string;
  outcome: "settled" | "failed" | "in_progress";
  reason: string;
};

/** Payout (payout.transfer.*) and wallet transfer (connected_account_transfer.*) status events. */
export function parseAirwallexMovementEvent(body: string): AirwallexMovementEvent | null {
  let parsed: { id?: unknown; name?: unknown; data?: Record<string, unknown> & { object?: Record<string, unknown> } };
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const name = String(parsed.name ?? "");
  const object = (parsed.data?.object ?? parsed.data ?? {}) as Record<string, unknown>;
  const base = {
    eventId: String(parsed.id ?? ""),
    objectId: String(object.id ?? ""),
    requestId: String(object.request_id ?? ""),
    reason: String(object.failure_reason ?? object.reason_for_failure ?? object.status_reason ?? ""),
  };
  if (!base.eventId || (!base.objectId && !base.requestId)) return null;
  if (name.startsWith("payout.transfer.") && !name.startsWith("payout.transfer.funding.") && !name.includes("approval")) {
    const status = name.slice("payout.transfer.".length);
    const outcome = status === "paid" ? "settled" : status === "failed" || status === "cancelled" ? "failed" : "in_progress";
    return { ...base, kind: "payout", outcome };
  }
  if (name.startsWith("connected_account_transfer.")) {
    const status = name.slice("connected_account_transfer.".length);
    const outcome = status === "settled" ? "settled" : status === "failed" || status === "suspended" ? "failed" : "in_progress";
    return { ...base, kind: "wallet_transfer", outcome };
  }
  return null;
}

// ---------- Billing (subscriptions) ----------

const text = (value: unknown) => (typeof value === "string" ? value : "");
const when = (value: unknown) => {
  const date = typeof value === "string" && value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

/** A subscriber's billing customer: name, email and country only (no card details). */
export async function createAirwallexBillingCustomer(
  input: AuthInput & { requestId: string; email: string; name: string; countryCode?: string; business?: boolean; userId: string },
) {
  const read = await airwallexRequest({
    ...input,
    path: "/api/v1/billing/billing_customers/create",
    method: "POST",
    body: {
      request_id: input.requestId,
      email: input.email,
      name: input.name || input.email,
      type: input.business ? "BUSINESS" : "INDIVIDUAL",
      ...(input.countryCode ? { address: { country_code: input.countryCode } } : {}),
      metadata: { userId: input.userId },
    },
  });
  if (!read.ok) return read;
  const id = text(read.payload.id);
  if (!id) return { ok: false as const, error: "Airwallex did not return a billing customer id." };
  return { ok: true as const, customerId: id };
}

export async function createAirwallexProduct(input: AuthInput & { requestId: string; name: string; planCode: string }) {
  const read = await airwallexRequest({
    ...input,
    path: "/api/v1/billing/products/create",
    method: "POST",
    body: { request_id: input.requestId, name: input.name.slice(0, 200) || input.planCode, metadata: { planCode: input.planCode } },
  });
  if (!read.ok) return read;
  const id = text(read.payload.id);
  if (!id) return { ok: false as const, error: "Airwallex did not return a product id." };
  return { ok: true as const, productId: id };
}

/** A fixed recurring price, billed at the start of each month or year. */
export function recurringPriceBody(input: { requestId: string; productId: string; currency: string; amountMinor: number; interval: "month" | "year"; planCode: string }) {
  return {
    request_id: input.requestId,
    product_id: input.productId,
    currency: input.currency,
    pricing_model: "FLAT",
    flat_amount: toAirwallexAmount(input.amountMinor, input.currency),
    billing_type: "IN_ADVANCE",
    recurring: { period: 1, period_unit: input.interval === "year" ? "YEAR" : "MONTH" },
    metadata: { planCode: input.planCode, interval: input.interval },
  };
}

export async function createAirwallexRecurringPrice(input: AuthInput & { body: ReturnType<typeof recurringPriceBody> }) {
  const read = await airwallexRequest({ ...input, path: "/api/v1/billing/prices/create", method: "POST", body: input.body });
  if (!read.ok) return read;
  const id = text(read.payload.id);
  if (!id) return { ok: false as const, error: "Airwallex did not return a price id." };
  return { ok: true as const, priceId: id };
}

/** Hosted page that starts an Airwallex subscription; Airwallex keeps the payment method, Influrios does not. */
export function subscriptionCheckoutBody(input: {
  /** The main Influrios account the subscription is collected into. Airwallex requires it. */
  accountId: string;
  requestId: string;
  billingCustomerId: string;
  priceId: string;
  taxPercent: number;
  successUrl: string;
  backUrl: string;
  metadata: Record<string, string>;
}) {
  return {
    account_id: input.accountId,
    mode: "SUBSCRIPTION",
    request_id: input.requestId,
    billing_customer_id: input.billingCustomerId,
    success_url: input.successUrl,
    back_url: input.backUrl,
    line_items: [{ price_id: input.priceId, quantity: 1, ...(input.taxPercent > 0 ? { tax_percent: input.taxPercent } : {}) }],
    subscription_data: { metadata: input.metadata, ...(input.taxPercent > 0 ? { default_tax_percent: input.taxPercent } : {}) },
    metadata: input.metadata,
  };
}

export type AirwallexSubscription = {
  id: string;
  status: string;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  latestInvoiceId: string;
  metadata: Record<string, string>;
};

export function readAirwallexSubscription(payload: Record<string, unknown>): AirwallexSubscription {
  const metadata = payload.metadata && typeof payload.metadata === "object" ? (payload.metadata as Record<string, unknown>) : {};
  return {
    id: text(payload.id),
    status: text(payload.status).toUpperCase(),
    currentPeriodStart: when(payload.current_period_starts_at),
    currentPeriodEnd: when(payload.current_period_ends_at),
    cancelAtPeriodEnd: payload.cancel_at_period_end === true,
    latestInvoiceId: text(payload.latest_invoice_id),
    metadata: Object.fromEntries(Object.entries(metadata).map(([key, value]) => [key, String(value ?? "")])),
  };
}

export async function getAirwallexSubscription(input: AuthInput & { subscriptionId: string }) {
  const read = await airwallexRequest({ ...input, path: `/api/v1/billing/subscriptions/${encodeURIComponent(input.subscriptionId)}`, method: "GET" });
  if (!read.ok) return read;
  return { ok: true as const, subscription: readAirwallexSubscription(read.payload) };
}

/** Turn renewal off (ends at the period end) or back on. */
export async function setAirwallexSubscriptionRenewal(input: AuthInput & { subscriptionId: string; renew: boolean; requestId: string }) {
  const read = await airwallexRequest({
    ...input,
    path: `/api/v1/billing/subscriptions/${encodeURIComponent(input.subscriptionId)}/update`,
    method: "POST",
    body: { request_id: input.requestId, cancel_at_period_end: !input.renew },
  });
  if (!read.ok) return read;
  return { ok: true as const, subscription: readAirwallexSubscription(read.payload) };
}

export type AirwallexInvoice = {
  id: string;
  subscriptionId: string;
  currency: string;
  totalCents: number;
  taxCents: number;
  paid: boolean;
  paidAt: Date | null;
  taxPercent: number | null;
};

export function readAirwallexInvoice(payload: Record<string, unknown>): AirwallexInvoice {
  const currency = text(payload.currency).toUpperCase() || "USD";
  return {
    id: text(payload.id),
    subscriptionId: text(payload.subscription_id),
    currency,
    totalCents: fromAirwallexAmount(payload.total_amount ?? 0, currency),
    taxCents: fromAirwallexAmount(payload.total_tax_amount ?? 0, currency),
    paid: text(payload.payment_status).toUpperCase() === "PAID",
    paidAt: when(payload.paid_at),
    taxPercent: typeof payload.default_tax_percent === "number" ? payload.default_tax_percent : null,
  };
}

export async function getAirwallexInvoice(input: AuthInput & { invoiceId: string }) {
  const read = await airwallexRequest({ ...input, path: `/api/v1/billing/invoices/${encodeURIComponent(input.invoiceId)}`, method: "GET" });
  if (!read.ok) return read;
  return { ok: true as const, invoice: readAirwallexInvoice(read.payload) };
}

/** Recent paid invoices, for the hourly catch-up when a webhook was missed. */
export async function listPaidAirwallexInvoices(input: AuthInput & { fromCreatedAt: Date }) {
  const query = new URLSearchParams({ payment_status: "PAID", from_created_at: input.fromCreatedAt.toISOString(), page_size: "50" });
  const read = await airwallexRequest({ ...input, path: `/api/v1/billing/invoices?${query.toString()}`, method: "GET" });
  if (!read.ok) return read;
  const items = Array.isArray(read.payload.items) ? (read.payload.items as Record<string, unknown>[]) : [];
  return { ok: true as const, invoices: items.map(readAirwallexInvoice).filter((row) => row.id && row.subscriptionId) };
}

export type AirwallexBillingEvent =
  | { eventId: string; kind: "subscription"; name: string; subscription: AirwallexSubscription }
  | { eventId: string; kind: "invoice_paid"; invoice: AirwallexInvoice }
  | { eventId: string; kind: "checkout_completed"; sessionId: string; subscriptionId: string; metadata: Record<string, string> };

/** Billing webhooks: subscription.*, invoice.payment.paid and checkout_session.completed. */
export function parseAirwallexBillingEvent(body: string): AirwallexBillingEvent | null {
  let parsed: { id?: unknown; name?: unknown; data?: { object?: Record<string, unknown> } };
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const eventId = text(parsed.id);
  const name = text(parsed.name);
  const object = parsed.data?.object ?? {};
  if (!eventId || !object || typeof object !== "object") return null;
  if (name.startsWith("subscription.")) return { eventId, kind: "subscription", name, subscription: readAirwallexSubscription(object) };
  if (name === "invoice.payment.paid") return { eventId, kind: "invoice_paid", invoice: readAirwallexInvoice(object) };
  if (name === "checkout_session.completed" && text(object.subscription_id)) {
    const metadata = object.metadata && typeof object.metadata === "object" ? (object.metadata as Record<string, unknown>) : {};
    return {
      eventId,
      kind: "checkout_completed",
      sessionId: text(object.id),
      subscriptionId: text(object.subscription_id),
      metadata: Object.fromEntries(Object.entries(metadata).map(([key, value]) => [key, String(value ?? "")])),
    };
  }
  return null;
}

// ---------- refunds, account, balance history ----------

export type AirwallexRefundEvent = {
  eventId: string;
  outcome: "done" | "failed" | "in_progress";
  refundId: string;
  requestId: string;
  paymentIntentId: string;
  amountCents: number;
  currency: string;
  metadata: Record<string, string>;
  reason: string;
};

/**
 * refund.received / accepted / settled / failed. ACCEPTED is complete for the payer (the money is on
 * its way back), so the ledger moves then; SETTLED only confirms it.
 */
export function parseAirwallexRefundEvent(body: string): AirwallexRefundEvent | null {
  let parsed: { id?: unknown; name?: unknown; data?: { object?: Record<string, unknown> } };
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const name = text(parsed.name);
  if (!name.startsWith("refund.")) return null;
  const object = parsed.data?.object ?? {};
  const currency = text(object.currency).toUpperCase();
  const metadata = object.metadata && typeof object.metadata === "object" ? (object.metadata as Record<string, unknown>) : {};
  const failure = object.failure_details && typeof object.failure_details === "object" ? (object.failure_details as Record<string, unknown>) : {};
  const status = name.slice("refund.".length);
  return {
    eventId: text(parsed.id),
    outcome: status === "accepted" || status === "settled" ? "done" : status === "failed" ? "failed" : "in_progress",
    refundId: text(object.id),
    requestId: text(object.request_id),
    paymentIntentId: text(object.payment_intent_id),
    amountCents: currency ? fromAirwallexAmount(object.amount ?? 0, currency) : 0,
    currency,
    metadata: Object.fromEntries(Object.entries(metadata).map(([key, value]) => [key, String(value ?? "")])),
    reason: text(failure.message) || text(failure.details) || text(failure.code),
  };
}

const mainAccountCache = new Map<string, string>();

/** The main Influrios account's own id (the Collaboration account). Read once per base URL. */
export async function getAirwallexMainAccountId(input: AuthInput) {
  const cached = mainAccountCache.get(input.baseUrl);
  if (cached) return { ok: true as const, accountId: cached };
  const read = await airwallexRequest({ ...input, path: "/api/v1/account", method: "GET" });
  if (!read.ok) return read;
  const id = text(read.payload.id);
  if (!id) return { ok: false as const, error: "Airwallex did not return the account id." };
  mainAccountCache.set(input.baseUrl, id);
  return { ok: true as const, accountId: id };
}

/** Tests only. */
export function clearAirwallexMainAccountCache() {
  mainAccountCache.clear();
}

/**
 * The Influrios legal entity, read from the main account (account_details.legal_entity_id). One per
 * Influrios Airwallex account: Subscription, Tax and Operations are all opened under it.
 */
export async function getAirwallexLegalEntityId(input: AuthInput) {
  const read = await airwallexRequest({ ...input, path: "/api/v1/account", method: "GET" });
  if (!read.ok) return read;
  const details = (read.payload.account_details ?? {}) as Record<string, unknown>;
  const id = text(details.legal_entity_id);
  if (!id) return { ok: false as const, error: "Airwallex did not return the legal entity id." };
  return { ok: true as const, legalEntityId: id };
}

export type AirwallexBalanceEntry = {
  id: string;
  amountCents: number;
  feeCents: number;
  balanceCents: number;
  currency: string;
  source: string;
  sourceType: string;
  transactionType: string;
  description: string;
  postedAt: Date | null;
};

/** Every change to one wallet's balance in [from, to). Pages through Airwallex's bookmarks. */
export async function listAirwallexBalanceHistory(input: AuthInput & { from: Date; to: Date; onBehalfOf?: string; maxPages?: number }) {
  const entries: AirwallexBalanceEntry[] = [];
  let page = "";
  for (let index = 0; index < (input.maxPages ?? 20); index += 1) {
    const query = new URLSearchParams({ from_post_at: input.from.toISOString(), to_post_at: input.to.toISOString(), page_size: "500" });
    if (page) query.set("page", page);
    const read = await airwallexRequest({
      ...input,
      path: `/api/v1/balances/history?${query.toString()}`,
      method: "GET",
      headers: input.onBehalfOf ? { "x-on-behalf-of": input.onBehalfOf } : undefined,
    });
    if (!read.ok) return read;
    const items = Array.isArray(read.payload.items) ? (read.payload.items as Record<string, unknown>[]) : [];
    for (const item of items) {
      const currency = text(item.currency).toUpperCase();
      if (!currency) continue;
      entries.push({
        id: text(item.id),
        amountCents: fromAirwallexAmount(item.amount ?? 0, currency),
        feeCents: fromAirwallexAmount(item.fee ?? 0, currency),
        balanceCents: fromAirwallexAmount(item.balance ?? 0, currency),
        currency,
        source: text(item.source),
        sourceType: text(item.source_type).toUpperCase(),
        transactionType: text(item.transaction_type).toUpperCase(),
        description: text(item.description),
        postedAt: when(item.posted_at),
      });
    }
    page = read.payload.has_more === true ? text(read.payload.page_after) : "";
    if (!page) break;
  }
  return { ok: true as const, entries };
}
