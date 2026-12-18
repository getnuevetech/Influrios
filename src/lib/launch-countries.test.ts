import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { launchStatusFromRoute, launchStatusOf, liveCountryCodes, moneyGateFor, setLaunchStatusesForTests } from "./launch-countries";
import { resolveGatewayFor } from "./payment-gateway-resolver";
import { useReadyStripeDefault } from "./test-support/deal-gateway";

describe("launch countries", () => {
  const restore = useReadyStripeDefault();
  setLaunchStatusesForTests(new Map([["US", "live"]]));
  after(() => {
    setLaunchStatusesForTests(undefined);
    restore();
  });

  it("is Live only when the route is on with a gateway and not Blocked", () => {
    assert.equal(launchStatusFromRoute({ active: true, gatewayCode: "stripe" }), "live");
    assert.equal(launchStatusFromRoute({ active: false, gatewayCode: "stripe" }), "off");
    assert.equal(launchStatusFromRoute({ active: true, gatewayCode: "" }), "off");
    assert.equal(launchStatusFromRoute({ active: true, gatewayCode: null }), "off");
    assert.equal(launchStatusFromRoute({ active: true, gatewayCode: "airwallex", blocked: true }), "off");
    assert.equal(launchStatusFromRoute({ active: undefined, gatewayCode: undefined }), "off");
  });

  it("answers Coming soon for a country with no route, and nothing for an unknown code", async () => {
    assert.equal(await launchStatusOf("br"), "off");
    assert.equal(await launchStatusOf(""), null);
    assert.equal(await launchStatusOf("USA"), null);
  });

  it("lets money move only in a Live country", async () => {
    assert.deepEqual(await moneyGateFor("US"), { ok: true });
    assert.deepEqual(await moneyGateFor(null), { ok: true });
    const off = await moneyGateFor("NG", "Nigeria");
    assert.equal(off.ok, false);
    if (!off.ok) assert.match(off.error, /Payments are not open in Nigeria yet/);
  });

  it("keeps the default gateway from taking payments outside Live countries", async () => {
    const live = await resolveGatewayFor({ countryCode: "US", flow: "DEAL" });
    assert.equal(live.ok, true);
    const off = await resolveGatewayFor({ countryCode: "BR", flow: "SUBSCRIPTION" });
    assert.equal(off.ok, false);
    if (!off.ok) assert.match(off.error, /Nothing was charged/);
  });

  it("reads Country routes from the database", async () => {
    const { prisma } = await import("./db");
    setLaunchStatusesForTests(undefined);
    const prior = process.env.INFLURIOS_LAUNCH_GATE;
    delete process.env.INFLURIOS_LAUNCH_GATE;
    const code = "AQ";
    try {
      await prisma.countryActivationCorridor.upsert({
        where: { countryCode: code },
        create: { countryCode: code, active: true, collectionProviderCode: "stripe", gatewaySource: "country" },
        update: { active: true, collectionProviderCode: "stripe", gatewaySource: "country" },
      });
      assert.equal(await launchStatusOf(code), "live");
      await prisma.countryActivationCorridor.update({ where: { countryCode: code }, data: { active: false } });
      assert.equal(await launchStatusOf(code), "off");
      await prisma.countryActivationCorridor.update({ where: { countryCode: code }, data: { active: true, collectionProviderCode: null } });
      assert.equal(await launchStatusOf(code), "off");
      await prisma.countryActivationCorridor.update({ where: { countryCode: code }, data: { active: true, collectionProviderCode: "stripe" } });
      assert.ok((await liveCountryCodes()).has(code));
      const { removeCountryFromLive } = await import("./country-gateways");
      await removeCountryFromLive({ countryCode: code, actor: "test" });
      const after = await prisma.countryActivationCorridor.findUnique({ where: { countryCode: code } });
      assert.equal(after?.active, false);
      assert.equal(after?.collectionProviderCode, null);
      assert.equal(await launchStatusOf(code), "off");
      assert.ok(!(await liveCountryCodes()).has(code));
    } finally {
      await prisma.countryActivationCorridor.deleteMany({ where: { countryCode: code } });
      if (prior !== undefined) process.env.INFLURIOS_LAUNCH_GATE = prior;
      setLaunchStatusesForTests(new Map([["US", "live"]]));
    }
  });

  it("is off for the rest of the test suite", async () => {
    setLaunchStatusesForTests(null);
    assert.equal(await launchStatusOf("BR"), "live");
    setLaunchStatusesForTests(new Map([["US", "live"]]));
  });
});

describe("adding one country", () => {
  it("reopens a Coming soon country and refuses one already live", async () => {
    const { prisma } = await import("./db");
    const { addCountryToLive } = await import("./country-gateways");
    const code = "UY";
    await prisma.countryActivationCorridor.deleteMany({ where: { countryCode: code } });
    await prisma.integrationProvider.upsert({
      where: { kind_code: { kind: "payment", code: "stripe" } },
      update: {},
      create: { kind: "payment", code: "stripe", name: "Stripe", enabled: false },
    });
    try {
      await prisma.countryActivationCorridor.create({
        data: { countryCode: code, active: false, currency: "UYU", collectionProviderCode: null, payoutMethodsJson: ["local_bank"], notes: "" },
      });
      await addCountryToLive({ countryCode: code, gatewayCode: "stripe", payoutMethods: [], actor: "test" });
      const row = await prisma.countryActivationCorridor.findUnique({ where: { countryCode: code } });
      assert.equal(row?.active, true);
      assert.equal(row?.collectionProviderCode, "stripe");
      await assert.rejects(() => addCountryToLive({ countryCode: code, gatewayCode: "stripe", payoutMethods: [], actor: "test" }), /already live/);
    } finally {
      await prisma.paymentCountryRoute.deleteMany({ where: { countryCode: code } });
      await prisma.countryActivationCorridor.deleteMany({ where: { countryCode: code } });
    }
  });
});
