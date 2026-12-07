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
  const fundingId = record.data?.object?.metadata?.fundingId;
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

export async function loginAirwallex(input: {
  baseUrl: string;
  clientId: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ ok: true; token: string; expiresAt: number } | { ok: false; error: string }> {
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    path: "/api/v1/authentication/login",
    method: "POST",
    body: {},
    headers: { "x-client-id": input.clientId, "x-api-key": input.apiKey },
    fetchImpl: input.fetchImpl,
    sleep: input.sleep,
  });
  if (!read.ok) return { ok: false, error: read.error.replace("Nothing was opened.", "Nothing was charged.") };
  const token = typeof read.payload.token === "string" ? read.payload.token : "";
  if (!token) return { ok: false, error: "Airwallex did not return a token. Nothing was charged." };
  const expires = Date.parse(String(read.payload.expires_at ?? ""));
  // Tokens last 30 minutes; reuse for 25 so a request never starts with one about to lapse.
  const expiresAt = Math.min(Number.isFinite(expires) ? expires - 5 * 60_000 : Infinity, Date.now() + 25 * 60_000);
  return { ok: true, token, expiresAt };
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

/** A cached access token per account and key; a new login only when it is near expiry or the key changed. */
export async function airwallexToken(input: { baseUrl: string; clientId: string; apiKey: string; fetchImpl?: typeof fetch; now?: number }) {
  const key = `${normalizeAirwallexBaseUrl(input.baseUrl)}|${input.clientId}|${createHmac("sha256", "influrios").update(input.apiKey).digest("hex")}`;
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
  if (!input.request.holdingAccountId) return { ok: false, error: "Holding account id is required." };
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
    const detail =
      msg ||
      (typeof parsed.error === "string" && parsed.error.trim()) ||
      code ||
      "";
    if (detail) return `Airwallex: ${detail.slice(0, 200)}. Nothing was opened.`;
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
}): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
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
  return { ok: true, status };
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
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; refundId: string; booked: false } | { ok: false; error: string }> {
  const body: { request_id: string; payment_intent_id: string; reason: string; amount?: number } = {
    request_id: input.requestId,
    payment_intent_id: input.paymentId,
    reason: "requested_by_customer",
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
  return { ok: true, refundId, booked: false };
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

export async function createAirwallexConnectedAccount(input: {
  baseUrl: string;
  token: string;
  email: string;
  requestId: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; accountId: string; url?: string } | { ok: false; error: string }> {
  const read = await airwallexRequest({
    baseUrl: input.baseUrl,
    token: input.token,
    path: "/api/v1/accounts/create",
    method: "POST",
    body: {
      request_id: input.requestId,
      primary_contact: { email: input.email },
      customer_agreements: { agreed_to_data_usage: true, agreed_to_terms_and_conditions: true },
    },
    fetchImpl: input.fetchImpl,
  });
  if (!read.ok) return read;
  const accountId = typeof read.payload.id === "string" ? read.payload.id.trim() : "";
  if (!accountId) return { ok: false, error: "Airwallex did not return a connected account id. Nothing was stored." };
  const nextAction = read.payload.next_action as { url?: string } | undefined;
  const url = typeof nextAction?.url === "string" ? nextAction.url : typeof read.payload.url === "string" ? read.payload.url : undefined;
  return { ok: true, accountId, url };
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
