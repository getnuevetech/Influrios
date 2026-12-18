import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decideKoraIdentity,
  koraIdNumberProblem,
  koraIdType,
  koraIdTypesFor,
  lookupKoraIdentity,
  readKoraIdentity,
  KORA_IDENTITY_COUNTRIES,
} from "./kora-identity";

describe("Kora identity types", () => {
  it("wires Nigeria and Kenya; Ghana and South Africa use the fallback check", () => {
    assert.deepEqual([...KORA_IDENTITY_COUNTRIES].sort(), ["KE", "NG"]);
    // Every country in the coverage list has at least one ID type wired in.
    for (const country of KORA_IDENTITY_COUNTRIES) assert.ok(koraIdTypesFor(country).length > 0, country);
    assert.equal(koraIdTypesFor("ng").length, 2);
    assert.equal(koraIdTypesFor("GH").length, 0);
  });

  it("checks the number shape before sending", () => {
    assert.equal(koraIdNumberProblem(koraIdType("ng_nin"), "1234 5678 901"), null);
    assert.match(koraIdNumberProblem(koraIdType("ng_nin"), "123")!, /does not look like/);
    assert.match(koraIdNumberProblem(null, "123")!, /Choose an ID type/);
  });
});

describe("Kora identity decision", () => {
  const found = readKoraIdentity({
    first_name: "Adaeze",
    middle_name: "Ngozi",
    last_name: "Okafor",
    date_of_birth: "1994-03-07",
    validation: { selfie: { match: true, confidence_rating: 92 } },
  });

  it("reads the register record", () => {
    assert.equal(found.lastName, "Okafor");
    assert.equal(found.selfieMatch, true);
    assert.equal(found.selfieConfidence, 92);
  });

  it("passes when name, birth date and selfie match", () => {
    const decision = decideKoraIdentity({ record: found, legalName: "Adaeze Okafor", dateOfBirth: "07/03/1994", selfieSent: true });
    assert.equal(decision.pass, true, decision.reasons.join(" "));
  });

  it("sends a name or birth date difference to review", () => {
    const decision = decideKoraIdentity({ record: found, legalName: "Chinedu Eze", dateOfBirth: "1990-01-01", selfieSent: false });
    assert.equal(decision.pass, false);
    assert.equal(decision.reasons.length, 2);
  });

  it("needs a selfie match when a selfie was sent", () => {
    const noMatch = readKoraIdentity({ first_name: "Adaeze", last_name: "Okafor", validation: { selfie: { match: false } } });
    assert.equal(decideKoraIdentity({ record: noMatch, legalName: "Adaeze Okafor", selfieSent: true }).pass, false);
  });

  it("posts the ID with consent to Kora's identity path", async () => {
    let seen: { url: string; body: Record<string, unknown> } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ status: true, data: { first_name: "Wanjiru", last_name: "Kamau" } }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await lookupKoraIdentity({ secretKey: "sk_test_x", type: koraIdType("ke_national_id")!, idNumber: "12345678", legalName: "Wanjiru Kamau", fetchImpl });
    assert.equal(result.ok, true);
    assert.match(seen!.url, /identities\/ke\/national-id$/);
    assert.equal(seen!.body.verification_consent, true);
    assert.equal(seen!.body.id, "12345678");
  });
});
