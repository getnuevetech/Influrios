import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { launchStatusOf, moneyGateFor, normalizeLaunchStatus, setLaunchStatusesForTests } from "./launch-countries";
import { resolveGatewayFor } from "./payment-gateway-resolver";
import { useReadyStripeDefault } from "./test-support/deal-gateway";

describe("launch countries", () => {
  const restore = useReadyStripeDefault();
  setLaunchStatusesForTests(new Map([["US", "live"], ["NG", "soon"]]));
  after(() => {
    setLaunchStatusesForTests(undefined);
    restore();
  });

  it("reads unknown values as Not available", () => {
    assert.equal(normalizeLaunchStatus("LIVE"), "live");
    assert.equal(normalizeLaunchStatus(""), "off");
    assert.equal(normalizeLaunchStatus("open"), "off");
  });

  it("answers Not available for a country with no status, and nothing for an unknown code", async () => {
    assert.equal(await launchStatusOf("br"), "off");
    assert.equal(await launchStatusOf(""), null);
    assert.equal(await launchStatusOf("USA"), null);
  });

  it("lets money move only in a Live country", async () => {
    assert.deepEqual(await moneyGateFor("US"), { ok: true });
    assert.deepEqual(await moneyGateFor(null), { ok: true });
    const soon = await moneyGateFor("NG", "Nigeria");
    assert.equal(soon.ok, false);
    if (!soon.ok) assert.match(soon.error, /Payments are not open in Nigeria yet/);
    const off = await moneyGateFor("BR", "Brazil");
    assert.equal(off.ok, false);
    if (!off.ok) assert.match(off.error, /not available in Brazil/);
  });

  it("keeps the default gateway from taking payments outside Live countries", async () => {
    const live = await resolveGatewayFor({ countryCode: "US", flow: "DEAL" });
    assert.equal(live.ok, true);
    const soon = await resolveGatewayFor({ countryCode: "NG", flow: "DEAL" });
    assert.equal(soon.ok, false);
    const off = await resolveGatewayFor({ countryCode: "BR", flow: "SUBSCRIPTION" });
    assert.equal(off.ok, false);
    if (!off.ok) assert.match(off.error, /Nothing was charged/);
  });

  it("is off for the rest of the test suite", async () => {
    setLaunchStatusesForTests(null);
    assert.equal(await launchStatusOf("BR"), "live");
    setLaunchStatusesForTests(new Map([["US", "live"], ["NG", "soon"]]));
  });
});
