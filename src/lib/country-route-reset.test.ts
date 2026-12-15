import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { prisma } from "./db";
import { previewNonUsReset, RESET_KEEPS, resetNonUsCountryProviders } from "./country-route-reset";

// LI stands in for the US so this test never touches the US rows other tests use.
const KEEP = ["LI"];
const SCOPE = ["LI", "CY", "SI", "SK"];

async function gateway(code: string) {
  return prisma.integrationProvider.upsert({
    where: { kind_code: { kind: "payment", code } },
    update: {},
    create: { kind: "payment", code, name: code.toUpperCase(), enabled: false },
  });
}

async function corridor(countryCode: string, collectionProviderCode: string | null, gatewaySource: string) {
  await prisma.countryActivationCorridor.upsert({
    where: { countryCode },
    update: { collectionProviderCode, gatewaySource },
    create: { countryCode, active: true, currency: "EUR", collectionProviderCode, gatewaySource, payoutMethodsJson: ["local_bank"], notes: "" },
  });
}

describe("start over for every country except the US", () => {
  const saved: { corridors: unknown[]; routes: unknown[]; jurisdictions: unknown[] } = { corridors: [], routes: [], jurisdictions: [] };

  after(async () => {
    await prisma.auditLog.deleteMany({ where: { action: "country_routes.reset", actor: "reset-test" } });
    await prisma.paymentCountryRoute.deleteMany({ where: { countryCode: { in: SCOPE } } });
    await prisma.countryActivationCorridor.deleteMany({ where: { countryCode: { in: SCOPE } } });
    for (const row of saved.corridors as Parameters<typeof prisma.countryActivationCorridor.create>[0]["data"][]) {
      await prisma.countryActivationCorridor.create({ data: row });
    }
    for (const row of saved.routes as Parameters<typeof prisma.paymentCountryRoute.create>[0]["data"][]) {
      await prisma.paymentCountryRoute.create({ data: row });
    }
    for (const row of saved.jurisdictions as { code: string; providerCode: string }[]) {
      await prisma.collaborationJurisdiction.update({ where: { code: row.code }, data: { providerCode: row.providerCode } });
    }
    await prisma.integrationProvider.deleteMany({ where: { kind: "payment", code: "zzreseta" } });
  });

  it("keeps the US", () => {
    assert.deepEqual([...RESET_KEEPS], ["US"]);
  });

  it("clears only non-US countries' own gateways, keeps group gateways, and saves a copy first", async () => {
    saved.corridors = await prisma.countryActivationCorridor.findMany({ where: { countryCode: { in: SCOPE } } });
    saved.routes = (await prisma.paymentCountryRoute.findMany({ where: { countryCode: { in: SCOPE } } })).map(
      ({ countryCode, providerId, active }) => ({ countryCode, providerId, active }),
    );
    saved.jurisdictions = await prisma.collaborationJurisdiction.findMany({
      where: { code: { in: SCOPE } },
      select: { code: true, providerCode: true },
    });
    const a = await gateway("zzreseta");
    await corridor("LI", "zzreseta", "country");
    await corridor("CY", "zzreseta", "country");
    await corridor("SI", "zzreseta", "group");
    await corridor("SK", null, "");
    for (const code of ["LI", "CY", "SI"]) {
      await prisma.paymentCountryRoute.upsert({
        where: { countryCode: code },
        update: { providerId: a.id },
        create: { countryCode: code, providerId: a.id },
      });
    }

    const preview = await previewNonUsReset(SCOPE, KEEP);
    assert.deepEqual(
      preview.rows.map((row) => row.countryCode),
      ["CY"],
    );
    assert.deepEqual(preview.keptByGroup, ["SI"]);

    await assert.rejects(
      resetNonUsCountryProviders({ actor: "reset-test", confirm: "reset please", reason: "Testing the reset", only: SCOPE, keep: KEEP }),
      /Type RESET/,
    );
    const result = await resetNonUsCountryProviders({ actor: "reset-test", confirm: "RESET", reason: "Testing the reset", only: SCOPE, keep: KEEP });
    assert.equal(result.cleared, 1);

    const after = await prisma.countryActivationCorridor.findMany({ where: { countryCode: { in: SCOPE } }, orderBy: { countryCode: "asc" } });
    const by = new Map(after.map((row) => [row.countryCode, row]));
    assert.equal(by.get("LI")?.collectionProviderCode, "zzreseta");
    assert.equal(by.get("SI")?.collectionProviderCode, "zzreseta");
    assert.equal(by.get("CY")?.collectionProviderCode, null);
    assert.equal(by.get("CY")?.gatewaySource, "");
    assert.equal(by.get("CY")?.currency, "EUR");
    const routes = await prisma.paymentCountryRoute.findMany({ where: { countryCode: { in: SCOPE } } });
    assert.deepEqual(routes.map((row) => row.countryCode).sort(), ["LI", "SI"]);
    const log = await prisma.auditLog.findFirst({ where: { action: "country_routes.reset", actor: "reset-test" } });
    assert.ok(log);
    assert.match(JSON.stringify(log?.before), /zzreseta/);
  });
});
