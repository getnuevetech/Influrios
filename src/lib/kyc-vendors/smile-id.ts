/**
 * Smile ID as a fallback ID check. The influencer uses Smile ID's own capture screen (ID photo and live
 * selfie). Smile ID posts the result to our callback; we check its signature, then ask Smile ID for the
 * job status directly, so only Smile ID's own answer can verify anyone.
 *
 * API as in Smile ID's official Node package (smile-identity-core 3.2.1): signatures are
 * base64(HMAC-SHA256(api_key, timestamp + partner_id + "sid_request")); POST {base}/token issues the
 * browser token; POST {base}/job_status returns the result, signed the same way.
 */
import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import type { KycVendorAdapter, KycVendorResult } from "@/lib/kyc-vendors/types";

export const SMILE_ID_SANDBOX_URL = "https://testapi.smileidentity.com/v1";
export const SMILE_ID_LIVE_URL = "https://api.smileidentity.com/v1";
/** Smile ID's embed script. Admin can change it in Smile ID settings if Smile ID moves it. */
export const SMILE_ID_DEFAULT_SCRIPT_URL = "https://cdn.smileidentity.com/inline/v1/js/script.min.js";

/** Smile ID checks Influrios can run through the embed. */
export const SMILE_ID_PRODUCTS = [
  { code: "doc_verification", label: "Document check plus selfie (any country)" },
  { code: "biometric_kyc", label: "ID number lookup in the national register plus selfie" },
  { code: "enhanced_document_verification", label: "Document check, register lookup and selfie" },
] as const;
export type SmileIdProduct = (typeof SMILE_ID_PRODUCTS)[number]["code"];
export const SMILE_ID_DEFAULT_PRODUCT: SmileIdProduct = "doc_verification";

export function asSmileIdProduct(value: string | null | undefined): SmileIdProduct | null {
  const code = (value ?? "").trim();
  return SMILE_ID_PRODUCTS.some((product) => product.code === code) ? (code as SmileIdProduct) : null;
}

export type SmileIdSettings = {
  partnerId: string;
  apiKey: string;
  environment: "sandbox" | "live";
  scriptUrl: string;
  /** Shown on Smile ID's screen. */
  partnerName: string;
};

export function smileIdBaseUrl(environment: SmileIdSettings["environment"]) {
  return environment === "live" ? SMILE_ID_LIVE_URL : SMILE_ID_SANDBOX_URL;
}

export function smileIdSignature(partnerId: string, apiKey: string, timestamp: string) {
  if (Number.isNaN(new Date(timestamp).getTime())) throw new Error("Invalid timestamp.");
  return createHmac("sha256", apiKey).update(timestamp, "utf8").update(partnerId, "utf8").update("sid_request", "utf8").digest("base64");
}

export function smileIdSignatureValid(partnerId: string, apiKey: string, timestamp: unknown, signature: unknown) {
  if (typeof timestamp !== "string" || typeof signature !== "string" || !timestamp || !signature) return false;
  if (Number.isNaN(new Date(timestamp).getTime())) return false;
  const expected = Buffer.from(smileIdSignature(partnerId, apiKey, timestamp), "base64");
  const actual = Buffer.from(signature, "base64");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/** A date Smile ID returned (YYYY-MM-DD), or null for "Not Available" and other non-dates. */
export function smileIdDate(value: unknown): Date | null {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Smile ID's job status, in the shape every vendor uses. */
export function smileIdResultFromStatus(jobId: string, status: unknown): KycVendorResult {
  const data = record(status);
  const result = record(data.result);
  const actions = record(result.Actions);
  const failedAction = Object.entries(actions).find(([, value]) => /fail|not verified|rejected/i.test(text(value)));
  const complete = data.job_complete === true;
  const success = data.job_success === true;
  const outcome: KycVendorResult["outcome"] = !complete ? "pending" : success && !failedAction ? "passed" : "failed";
  const resultText = text(result.ResultText);
  const reason =
    outcome === "failed"
      ? `The ID check did not pass${resultText ? ` (${resultText})` : ""}. Check that the photos are clear and the ID is yours and still valid, then try again.`
      : "";
  return {
    jobId,
    outcome,
    reason,
    fullName: text(result.FullName),
    dateOfBirth: smileIdDate(result.DOB)?.toISOString().slice(0, 10) ?? "",
    documentExpiresAt: smileIdDate(result.ExpirationDate),
    raw: { job_complete: data.job_complete, job_success: data.job_success, ResultCode: result.ResultCode, ResultText: result.ResultText, Actions: actions, SmileJobID: result.SmileJobID },
  };
}

async function post(url: string, body: Record<string, unknown>, fetchImpl: typeof fetch) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const message = text(record(data).error) || `Smile ID answered ${response.status}.`;
    throw new Error(message.slice(0, 300));
  }
  return data;
}

export function createSmileIdAdapter(settings: SmileIdSettings, fetchImpl: typeof fetch = fetch): KycVendorAdapter {
  const base = smileIdBaseUrl(settings.environment);
  const signed = () => {
    const timestamp = new Date().toISOString();
    return { timestamp, signature: smileIdSignature(settings.partnerId, settings.apiKey, timestamp) };
  };
  return {
    code: "smile_id",
    name: "Smile ID",
    async start(input) {
      const product = asSmileIdProduct(input.product) ?? SMILE_ID_DEFAULT_PRODUCT;
      const jobId = `influrios-${randomUUID()}`;
      const data = record(
        await post(
          `${base}/token`,
          { user_id: input.userId, job_id: jobId, product, callback_url: input.callbackUrl, partner_id: settings.partnerId, ...signed() },
          fetchImpl,
        ),
      );
      const token = text(data.token);
      if (!token) throw new Error("Smile ID did not return a token.");
      return {
        vendor: "smile_id",
        jobId,
        browser: {
          token,
          product,
          callbackUrl: input.callbackUrl,
          environment: settings.environment,
          partnerId: settings.partnerId,
          partnerName: settings.partnerName,
          scriptUrl: settings.scriptUrl,
          countryCode: input.countryCode,
        },
      };
    },
    readCallback(body) {
      let parsed: Record<string, unknown>;
      try {
        parsed = record(JSON.parse(body));
      } catch {
        return { ok: false, error: "Invalid JSON." };
      }
      if (!smileIdSignatureValid(settings.partnerId, settings.apiKey, parsed.timestamp, parsed.signature)) {
        return { ok: false, error: "Bad signature." };
      }
      const params = record(parsed.PartnerParams);
      const jobId = text(params.job_id);
      const userId = text(params.user_id);
      if (!jobId || !userId) return { ok: false, error: "No job reference." };
      return { ok: true, jobId, userId };
    },
    async fetchResult(input) {
      const data = record(
        await post(
          `${base}/job_status`,
          { user_id: input.userId, job_id: input.jobId, partner_id: settings.partnerId, history: false, image_links: false, ...signed() },
          fetchImpl,
        ),
      );
      if (!smileIdSignatureValid(settings.partnerId, settings.apiKey, data.timestamp, data.signature)) {
        throw new Error("Smile ID's job status could not be confirmed (bad signature).");
      }
      return smileIdResultFromStatus(input.jobId, data);
    },
  };
}
