/**
 * ID-check vendors used when a country's payment gateway cannot check identity there.
 * Each vendor sits behind this one shape, so Smile ID and Didit are interchangeable per country.
 */

export const KYC_VENDOR_CODES = ["smile_id"] as const;
export type KycVendorCode = (typeof KYC_VENDOR_CODES)[number];

export const KYC_VENDOR_NAMES: Record<KycVendorCode, string> = {
  smile_id: "Smile ID",
};

export function asKycVendorCode(value: string | null | undefined): KycVendorCode | null {
  const code = (value ?? "").trim().toLowerCase();
  return (KYC_VENDOR_CODES as readonly string[]).includes(code) ? (code as KycVendorCode) : null;
}

/** What the influencer's browser needs to open the vendor's own capture screen. */
export type KycVendorLaunch = {
  vendor: KycVendorCode;
  /** The vendor's job reference, stored on the submission so the result can find it. */
  jobId: string;
  /** Vendor-specific values for the browser (token, product, script address and so on). */
  browser: Record<string, unknown>;
};

/** One vendor result, in the same shape for every vendor. */
export type KycVendorResult = {
  jobId: string;
  /** passed: ID verified · failed: the check did not pass, the influencer can try again · pending: not finished (for example human review). */
  outcome: "passed" | "failed" | "pending";
  /** Plain words for the influencer when the check failed. */
  reason: string;
  /** Details the vendor read from the document, when it returns them. */
  fullName: string;
  dateOfBirth: string;
  documentExpiresAt: Date | null;
  raw: unknown;
};

export interface KycVendorAdapter {
  code: KycVendorCode;
  name: string;
  /** Start one check for an influencer and return what the browser needs. */
  start(input: { userId: string; countryCode: string; product: string; callbackUrl: string }): Promise<KycVendorLaunch>;
  /** Check that a result posted to the callback came from the vendor; return its job reference. */
  readCallback(body: string, headers: Headers): { ok: true; jobId: string; userId: string } | { ok: false; error: string };
  /** Ask the vendor for the authoritative result of a job. */
  fetchResult(input: { userId: string; jobId: string }): Promise<KycVendorResult>;
}
