import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { deleteCorridorGroup, saveCorridorGroup } from "@/lib/collab-control-plane";
import { effectiveCountryGateway, saveCountryGateway } from "@/lib/country-gateways";
import { prisma } from "@/lib/db";

const hasDbUrl = Boolean(process.env.DATABASE_URL);

async function requireDb(t: { skip: (msg?: string) => void }) {
  if (!hasDbUrl) {
    t.skip("DATABASE_URL not set");
    return false;
  }
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    t.skip("Postgres not reachable");
    return false;
  }
}

const GATEWAYS = ["zzgwa", "zzgwb"];
const COUNTRIES = ["IS", "MT", "LU"];

async function cleanup() {
  await prisma.corridorCountryGroup.deleteMany({ where: { name: { startsWith: "zz test" } } });
  await prisma.paymentCountryRoute.deleteMany({ where: { countryCode: { in: COUNTRIES } } });
  await prisma.countryActivationCorridor.deleteMany({ where: { countryCode: { in: COUNTRIES } } });
  await prisma.collaborationJurisdiction.deleteMany({ where: { code: { in: COUNTRIES } } });
  await prisma.integrationProvider.deleteMany({ where: { code: { in: GATEWAYS } } });
}

after(async () => {
  if (hasDbUrl) await cleanup().catch(() => undefined);
});

describe("effectiveCountryGateway", () => {
  it("prefers the country's own gateway, then its group's", () => {
    assert.deepEqual(effectiveCountryGateway({ countryGateway: "stripe", countrySource: "country", groupGateway: "airwallex" }), { code: "stripe", source: "country" });
    assert.deepEqual(effectiveCountryGateway({ countryGateway: "airwallex", countrySource: "group", groupGateway: "airwallex" }), { code: "airwallex", source: "group" });
    assert.deepEqual(effectiveCountryGateway({ countryGateway: null, groupGateway: "" }), { code: null, source: "" });
  });
});

describe("country groups write one gateway into the collection and payout slots", () => {
  it("applies the group gateway, keeps a country's own, and clears countries that leave", async (t) => {
    if (!(await requireDb(t))) return;
    await cleanup();
    await prisma.integrationProvider.create({ data: { kind: "payment", code: "zzgwa", name: "Gateway A", enabled: true } });
    await prisma.integrationProvider.create({ data: { kind: "payment", code: "zzgwb", name: "Gateway B", enabled: true } });

    const group = await saveCorridorGroup({ name: "zz test group", countryCodes: ["IS", "MT"], gatewayCode: "zzgwa", actor: "test" });
    const slots = async (code: string) => {
      const [corridor, jurisdiction, route] = await Promise.all([
        prisma.countryActivationCorridor.findUnique({ where: { countryCode: code } }),
        prisma.collaborationJurisdiction.findUnique({ where: { code } }),
        prisma.paymentCountryRoute.findUnique({ where: { countryCode: code }, include: { provider: true } }),
      ]);
      return { collection: corridor?.collectionProviderCode ?? null, source: corridor?.gatewaySource, holding: jurisdiction?.providerCode, payout: route?.provider.code ?? null, currency: corridor?.currency };
    };
    assert.deepEqual(await slots("IS"), { collection: "zzgwa", source: "group", holding: "primary", payout: "zzgwa", currency: "ISK" });

    // MT gets its own gateway; a later group change leaves it alone.
    await saveCountryGateway({ countryCode: "MT", gatewayCode: "zzgwb", actor: "test" });
    await saveCorridorGroup({ id: group.id, name: "zz test group", countryCodes: ["IS", "MT", "LU"], gatewayCode: "zzgwb", actor: "test" });
    assert.equal((await slots("MT")).source, "country");
    assert.deepEqual(await slots("LU"), { collection: "zzgwb", source: "group", holding: "primary", payout: "zzgwb", currency: "EUR" });
    assert.equal((await slots("IS")).payout, "zzgwb");

    // IS leaves the group: it has no gateway now. Blank on MT goes back to the group's.
    await saveCorridorGroup({ id: group.id, name: "zz test group", countryCodes: ["MT", "LU"], actor: "test" });
    assert.deepEqual(await slots("IS"), { collection: null, source: "", holding: "primary", payout: null, currency: "ISK" });
    await saveCountryGateway({ countryCode: "MT", gatewayCode: "", actor: "test" });
    assert.equal((await slots("MT")).source, "group");

    await deleteCorridorGroup({ id: group.id, actor: "test" });
    assert.equal((await slots("LU")).collection, null);
    assert.equal((await slots("MT")).payout, null);
  });
});
