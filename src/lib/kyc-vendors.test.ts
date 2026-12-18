import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseKycRoute } from "./kyc-routing";
import {
  createSmileIdAdapter,
  smileIdDate,
  smileIdResultFromStatus,
  smileIdSignature,
  smileIdSignatureValid,
} from "./kyc-vendors/smile-id";
import { asKycVendorCode } from "./kyc-vendors/types";

const settings = {
  partnerId: "1234",
  apiKey: "test-api-key",
  environment: "sandbox" as const,
  scriptUrl: "https://cdn.smileidentity.com/inline/v1/js/script.min.js",
  partnerName: "Influrios",
};

function signed(body: Record<string, unknown>) {
  const timestamp = new Date().toISOString();
  return { ...body, timestamp, signature: smileIdSignature(settings.partnerId, settings.apiKey, timestamp) };
}

describe("Smile ID signatures", () => {
  it("matches Smile ID's signature scheme (HMAC-SHA256 of timestamp + partner id + sid_request)", () => {
    assert.equal(
      smileIdSignature("1234", "test-api-key", "2026-12-18T09:00:00.000Z"),
      "0JhTFSYCcQ4Crg6KO5/iY14VV/ArM9m4DXQjK5IBz0Q=",
    );
  });

  it("accepts only a matching signature", () => {
    const timestamp = "2026-12-18T09:00:00.000Z";
    const good = smileIdSignature("1234", "test-api-key", timestamp);
    assert.equal(smileIdSignatureValid("1234", "test-api-key", timestamp, good), true);
    assert.equal(smileIdSignatureValid("1234", "other-key", timestamp, good), false);
    assert.equal(smileIdSignatureValid("1234", "test-api-key", "2026-12-18T09:00:01.000Z", good), false);
    assert.equal(smileIdSignatureValid("1234", "test-api-key", timestamp, ""), false);
    assert.equal(smileIdSignatureValid("1234", "test-api-key", "not a date", good), false);
  });
});

describe("Smile ID results", () => {
  it("reads dates and ignores Not Available", () => {
    assert.equal(smileIdDate("2030-05-01")?.toISOString().slice(0, 10), "2030-05-01");
    assert.equal(smileIdDate("Not Available"), null);
    assert.equal(smileIdDate(undefined), null);
  });

  it("passes only a complete, successful job with no failed action", () => {
    const passed = smileIdResultFromStatus("job-1", {
      job_complete: true,
      job_success: true,
      result: {
        ResultText: "Document Verified",
        FullName: "Ada  Obi",
        DOB: "1990-01-02",
        ExpirationDate: "2031-03-04",
        Actions: { Liveness_Check: "Passed", Selfie_To_ID_Card_Compare: "Completed", Verify_Document: "Passed" },
      },
    });
    assert.equal(passed.outcome, "passed");
    assert.equal(passed.fullName, "Ada  Obi");
    assert.equal(passed.dateOfBirth, "1990-01-02");
    assert.equal(passed.documentExpiresAt?.toISOString().slice(0, 10), "2031-03-04");
    assert.equal(passed.reason, "");

    const failedAction = smileIdResultFromStatus("job-2", {
      job_complete: true,
      job_success: true,
      result: { Actions: { Liveness_Check: "Failed" } },
    });
    assert.equal(failedAction.outcome, "failed");
    assert.match(failedAction.reason, /try again/);

    const failed = smileIdResultFromStatus("job-3", { job_complete: true, job_success: false, result: { ResultText: "Document not verified" } });
    assert.equal(failed.outcome, "failed");
    assert.match(failed.reason, /Document not verified/);

    assert.equal(smileIdResultFromStatus("job-4", { job_complete: false }).outcome, "pending");
  });
});

describe("Smile ID adapter", () => {
  it("starts a job with a signed token request and returns the browser values", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ token: "tok-1" }), { status: 200 });
    }) as unknown as typeof fetch;
    const adapter = createSmileIdAdapter(settings, fake);
    const launch = await adapter.start({ userId: "ada", countryCode: "CM", product: "doc_verification", callbackUrl: "https://influrios.com/api/kyc/smile-id/callback" });
    assert.equal(calls[0].url, "https://testapi.smileidentity.com/v1/token");
    assert.equal(calls[0].body.user_id, "ada");
    assert.equal(calls[0].body.product, "doc_verification");
    assert.equal(
      smileIdSignatureValid("1234", "test-api-key", calls[0].body.timestamp, calls[0].body.signature),
      true,
    );
    assert.match(launch.jobId, /^influrios-/);
    assert.equal(calls[0].body.job_id, launch.jobId);
    assert.equal(launch.browser.token, "tok-1");
    assert.equal(launch.browser.countryCode, "CM");
  });

  it("accepts a callback only with Smile ID's signature", () => {
    const adapter = createSmileIdAdapter(settings);
    const good = adapter.readCallback(JSON.stringify(signed({ PartnerParams: { job_id: "job-9", user_id: "ada" } })), new Headers());
    assert.deepEqual(good, { ok: true, jobId: "job-9", userId: "ada" });
    const forged = adapter.readCallback(
      JSON.stringify({ timestamp: new Date().toISOString(), signature: "AAAA", PartnerParams: { job_id: "job-9", user_id: "ada" } }),
      new Headers(),
    );
    assert.equal(forged.ok, false);
    assert.equal(adapter.readCallback("not json", new Headers()).ok, false);
  });

  it("refuses a job status whose signature does not match", async () => {
    const unsigned = (async () =>
      new Response(JSON.stringify({ job_complete: true, job_success: true, timestamp: new Date().toISOString(), signature: "AAAA" }), {
        status: 200,
      })) as unknown as typeof fetch;
    await assert.rejects(createSmileIdAdapter(settings, unsigned).fetchResult({ userId: "ada", jobId: "job-9" }), /bad signature/);

    const good = (async () =>
      new Response(JSON.stringify(signed({ job_complete: true, job_success: true, result: { Actions: {} } })), { status: 200 })) as unknown as typeof fetch;
    const result = await createSmileIdAdapter(settings, good).fetchResult({ userId: "ada", jobId: "job-9" });
    assert.equal(result.outcome, "passed");
  });
});

describe("KYC falls back to the country's ID-check vendor", () => {
  const vendor = { vendor: "smile_id" as const, vendorName: "Smile ID", product: "doc_verification" };

  it("uses the vendor where the gateway cannot check identity", () => {
    const route = chooseKycRoute({ countryCode: "CM", gatewayCode: "airwallex", fallbackVendor: vendor });
    assert.equal(route.type, "vendor");
    assert.equal(route.vendor?.vendor, "smile_id");
    assert.match(route.reason, /Smile ID checks your ID/);
  });

  it("keeps the gateway where the gateway checks identity", () => {
    const route = chooseKycRoute({ countryCode: "US", gatewayCode: "stripe", fallbackVendor: vendor });
    assert.equal(route.type, "gateway");
  });

  it("keeps document upload with no vendor or no country", () => {
    assert.equal(chooseKycRoute({ countryCode: "CM", gatewayCode: "airwallex" }).type, "government_id");
    assert.equal(chooseKycRoute({ countryCode: null, gatewayCode: "airwallex", fallbackVendor: vendor }).type, "government_id");
  });

  it("knows only real vendor codes", () => {
    assert.equal(asKycVendorCode("SMILE_ID"), "smile_id");
    assert.equal(asKycVendorCode("didit"), null);
  });
});
