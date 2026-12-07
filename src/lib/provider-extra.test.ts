import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { collectionPayoutReady, gatewayCredentialLabels, mergeProviderExtra } from "./providers";
import { collectionCheckoutFields, collectionProviderCode } from "./provider-collection";

describe("admin integration fields", () => {
  it("keeps Airwallex account ids when a later save only changes the model", () => {
    const saved = mergeProviderExtra(
      { holdingAccountId: "hold", operationsAccountId: "ops", lastWebhookAt: "2026-10-06T00:00:00.000Z" },
      { model: "" },
    );
    assert.equal(saved?.holdingAccountId, "hold");
    assert.equal(saved?.operationsAccountId, "ops");
    assert.equal(saved?.lastWebhookAt, "2026-10-06T00:00:00.000Z");
  });

  it("clears a holding account id when the admin field is blank", () => {
    const saved = mergeProviderExtra({ holdingAccountId: "hold", integrationKey: "ik" }, { holdingAccountId: "" });
    assert.equal(saved?.holdingAccountId, undefined);
    assert.equal(saved?.integrationKey, "ik");
  });

  it("labels the gateway fields an admin has to fill", () => {
    assert.equal(gatewayCredentialLabels("mpesa").publicKey, "Business short code");
    assert.equal(gatewayCredentialLabels("airwallex").secret, "API key");
    assert.equal(collectionProviderCode("flutterwave"), "flutterwave");
    assert.equal(collectionProviderCode("stripe"), null);
    const stripe = collectionCheckoutFields("stripe");
    assert.equal(stripe.email, false);
    assert.equal(stripe.phone, false);
    assert.equal(stripe.canOpen, false);
    assert.equal(stripe.note, "");
    assert.equal(collectionCheckoutFields("flutterwave").email, true);
    assert.equal(collectionCheckoutFields("flutterwave").phone, false);
    assert.equal(collectionCheckoutFields("mpesa").phone, true);
    assert.equal(collectionCheckoutFields("mpesa").email, false);
    assert.equal(collectionCheckoutFields("airwallex").canOpen, true);
    const page = readFileSync("src/app/payments/page.tsx", "utf8");
    assert.equal(page.includes("Flutterwave needs the email. M-Pesa needs the phone"), false);
    assert.equal(page.includes("Checkout does not use Flutterwave or M-Pesa"), false);
    assert.equal(page.includes("collectionCheckoutFields"), true);
  });

  it("requires a connected account only for the collaboration payout rail", () => {
    assert.equal(
      collectionPayoutReady({ providerCode: "airwallex", routeReady: true, accounts: [] }),
      false,
    );
    assert.equal(
      collectionPayoutReady({ providerCode: "airwallex", routeReady: true, accounts: [{ gateway: "airwallex", externalAccountId: "acct_creator", status: "PENDING" }] }),
      true,
    );
    assert.equal(
      collectionPayoutReady({ providerCode: "flutterwave", routeReady: true, accounts: [] }),
      true,
    );
  });

  it("never accepts one gateway's account for another gateway's route", () => {
    const stripeOnly = [{ gateway: "stripe", externalAccountId: "acct_stripe1", status: "VERIFIED" }];
    assert.equal(collectionPayoutReady({ providerCode: "airwallex", routeReady: true, accounts: stripeOnly }), false);
    assert.equal(collectionPayoutReady({ providerCode: "stripe", routeReady: true, accounts: stripeOnly }), true);
  });

  it("names a missing Airwallex connected account instead of blaming the country route", async () => {
    const { collectionPayoutBlocker } = await import("./providers");
    assert.match(
      collectionPayoutBlocker({
        providerCode: "airwallex",
        providerName: "Airwallex",
        routeReady: true,
        accounts: [],
      }) ?? "",
      /connected their Airwallex/i,
    );
    assert.equal(
      collectionPayoutBlocker({
        providerCode: "airwallex",
        providerName: "Airwallex",
        routeReady: true,
        accounts: [{ gateway: "airwallex", externalAccountId: "acct_creator", status: "PENDING" }],
      }),
      null,
    );
    assert.match(
      collectionPayoutBlocker({
        providerCode: "airwallex",
        routeReady: false,
        accounts: [],
      }) ?? "",
      /No ready payment route/i,
    );
  });
});
