import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { chooseKycRoute } from "./kyc-routing";
import { gatewayKycCoverage } from "./providers";

describe("KYC follows the country's payment gateway", () => {
  it("uses the gateway where it verifies identity and Influrios is connected", () => {
    const route = chooseKycRoute({ countryCode: "US", gatewayCode: "stripe" });
    assert.equal(route.type, "gateway");
    assert.equal(route.gateway, "stripe");
    assert.equal(route.gatewayName, "Stripe");
    assert.match(route.reason, /Stripe verifies identity in United States/);
  });

  it("falls back to document upload where the gateway has no KYC there", () => {
    const outside = chooseKycRoute({ countryCode: "NG", gatewayCode: "stripe" });
    assert.equal(outside.type, "government_id");
    assert.equal(outside.gateway, null);
    assert.equal(outside.countryGateway, "stripe");
    assert.match(outside.reason, /Stripe does not verify identity in Nigeria/);

    const noKycGateway = chooseKycRoute({ countryCode: "KE", gatewayCode: "flutterwave", gatewayName: "Flutterwave" });
    assert.equal(noKycGateway.type, "government_id");
    assert.match(noKycGateway.reason, /Flutterwave does not verify identity/);
  });

  it("falls back to document upload where the gateway offers KYC but is not connected yet", () => {
    const route = chooseKycRoute({ countryCode: "GB", gatewayCode: "airwallex" });
    assert.equal(route.type, "government_id");
    assert.match(route.reason, /not connected to that check yet/);
    assert.equal(gatewayKycCoverage("airwallex")?.countries.includes("GB"), true);
    // Airwallex ledger-only countries never count as KYC.
    assert.equal(gatewayKycCoverage("airwallex")?.countries.includes("NG"), false);
  });

  it("uses document upload with no country or no gateway", () => {
    assert.equal(chooseKycRoute({ countryCode: null, gatewayCode: "stripe" }).type, "government_id");
    const noGateway = chooseKycRoute({ countryCode: "US", gatewayCode: null });
    assert.equal(noGateway.type, "government_id");
    assert.match(noGateway.reason, /no payment gateway/);
  });

  it("has no manual KYC type left on countries or groups", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const corridor = schema.slice(schema.indexOf("model CountryActivationCorridor {"), schema.indexOf("model CorridorCountryGroupMember {"));
    assert.equal(corridor.includes("kycModel"), false);
    assert.equal(schema.includes("model KycSettings"), false);
    const panel = readFileSync("src/app/admin/payment-settings/country-routes-panel.tsx", "utf8");
    assert.equal(panel.includes('name="kycModel"'), false);
  });
});
