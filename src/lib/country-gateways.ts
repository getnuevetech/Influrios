/**
 * One gateway per country. A country takes its gateway from its own setting, otherwise from its country
 * group. The chosen gateway is written into the collection and payout slots together, so every part of the
 * app reads the same gateway for a country. The holding slot names the Influrios ledger provider that
 * confirms a hold (for example "primary"), not a gateway, so it is left as it is. A deal keeps the route it
 * was funded on.
 */
import { prisma } from "@/lib/db";
import { corridorCountryByCode } from "@/lib/corridor-countries";

/** Where a country's gateway comes from. Blank: no gateway yet. */
export type GatewaySource = "country" | "group" | "";

/** The country's own gateway wins, then its group's. */
export function effectiveCountryGateway(input: {
  countryGateway?: string | null;
  countrySource?: string | null;
  groupGateway?: string | null;
}): { code: string | null; source: GatewaySource } {
  const own = (input.countryGateway ?? "").trim().toLowerCase();
  if (own && input.countrySource !== "group" && input.countrySource !== "") return { code: own, source: "country" };
  const group = (input.groupGateway ?? "").trim().toLowerCase();
  if (group) return { code: group, source: "group" };
  return { code: null, source: "" };
}

async function paymentGateway(code: string) {
  const gateway = await prisma.integrationProvider.findFirst({ where: { kind: "payment", code } });
  if (!gateway) throw new Error(`${code} is not a payment gateway on Providers.`);
  return gateway;
}

/** Create the country's records when it has none: currency from the catalog. */
export async function ensureCountryRecords(countryCode: string, actor: string) {
  const country = corridorCountryByCode(countryCode);
  if (!country) throw new Error(`${countryCode} is not in the country list.`);
  const existing = await prisma.countryActivationCorridor.findUnique({ where: { countryCode: country.code } });
  if (!existing) {
    await prisma.countryActivationCorridor.create({
      data: {
        countryCode: country.code,
        active: true,
        currency: country.currency,
        collectionProviderCode: null,
        payoutMethodsJson: ["local_bank"],
        notes: "",
      },
    });
    await prisma.auditLog.create({
      data: { actor: actor.slice(0, 120), action: "corridor.create", objectType: "CountryActivationCorridor", objectId: country.code },
    });
  }
  await prisma.collaborationJurisdiction.upsert({
    where: { code: country.code },
    update: {},
    create: { code: country.code, label: country.name, currency: country.currency, minorDigits: 2, providerCode: "primary" },
  });
  return country;
}

/**
 * Write one gateway (or none) into the collection and payout slots of a country. With no gateway the
 * country is left without a provider and its payout route is removed.
 */
export async function applyCountryGateway(input: { countryCode: string; gatewayCode: string | null; source: GatewaySource; actor: string }) {
  const countryCode = input.countryCode.trim().toUpperCase();
  const code = (input.gatewayCode ?? "").trim().toLowerCase() || null;
  const gateway = code ? await paymentGateway(code) : null;
  const before = await prisma.countryActivationCorridor.findUnique({ where: { countryCode } });
  if (!before) throw new Error(`${countryCode} has no country record.`);
  await prisma.$transaction([
    prisma.countryActivationCorridor.update({
      where: { countryCode },
      data: { collectionProviderCode: gateway?.code ?? null, gatewaySource: gateway ? input.source : "" },
    }),
    gateway
      ? prisma.paymentCountryRoute.upsert({
          where: { countryCode },
          update: { providerId: gateway.id, active: true },
          create: { countryCode, providerId: gateway.id, active: true },
        })
      : prisma.paymentCountryRoute.deleteMany({ where: { countryCode } }),
    prisma.auditLog.create({
      data: {
        actor: input.actor.slice(0, 120),
        action: "country.gateway",
        objectType: "CountryRoute",
        objectId: countryCode,
        before: { gateway: before.collectionProviderCode, source: before.gatewaySource },
        after: { gateway: gateway?.code ?? null, source: gateway ? input.source : "" },
      },
    }),
  ]);
}

/** The group a country belongs to, with its gateway. */
async function groupGatewayFor(countryCode: string) {
  const member = await prisma.corridorCountryGroupMember.findUnique({ where: { countryCode }, include: { group: true } });
  return member?.group.gatewayCode || null;
}

/**
 * Set a single country's gateway. A blank gateway means "use the group's", or none when the country has no
 * group gateway.
 */
export async function saveCountryGateway(input: { countryCode: string; gatewayCode: string; actor: string }) {
  const countryCode = input.countryCode.trim().toUpperCase();
  const own = input.gatewayCode.trim().toLowerCase();
  if (own) return applyCountryGateway({ countryCode, gatewayCode: own, source: "country", actor: input.actor });
  const group = await groupGatewayFor(countryCode);
  return applyCountryGateway({ countryCode, gatewayCode: group, source: group ? "group" : "", actor: input.actor });
}

/** Give every member that follows the group the group's gateway; members that left the group lose it. */
export async function syncGroupGateway(input: { groupGateway: string | null; members: string[]; leaving: string[]; actor: string }) {
  const corridors = await prisma.countryActivationCorridor.findMany({
    where: { countryCode: { in: [...input.members, ...input.leaving] } },
    select: { countryCode: true, gatewaySource: true },
  });
  const sourceBy = new Map(corridors.map((row) => [row.countryCode, row.gatewaySource]));
  for (const countryCode of input.members) {
    if (sourceBy.get(countryCode) === "country") continue;
    await applyCountryGateway({ countryCode, gatewayCode: input.groupGateway, source: input.groupGateway ? "group" : "", actor: input.actor });
  }
  for (const countryCode of input.leaving) {
    if (sourceBy.get(countryCode) !== "group") continue;
    await applyCountryGateway({ countryCode, gatewayCode: null, source: "", actor: input.actor });
  }
}

/**
 * Take a country off the live list: out of its group, no gateway, route off. Its currency, fee rules and history
 * stay, so adding it back later is one step. Deals already funded keep the route they were funded on.
 */
export async function removeCountryFromLive(input: { countryCode: string; actor: string }) {
  const countryCode = input.countryCode.trim().toUpperCase();
  const before = await prisma.countryActivationCorridor.findUnique({ where: { countryCode } });
  if (!before) throw new Error(`${countryCode} has no country record.`);
  await prisma.corridorCountryGroupMember.deleteMany({ where: { countryCode } });
  await applyCountryGateway({ countryCode, gatewayCode: null, source: "", actor: input.actor });
  await prisma.countryActivationCorridor.update({ where: { countryCode }, data: { active: false } });
  await prisma.auditLog.create({
    data: { actor: input.actor.slice(0, 120), action: "country.remove_from_live", objectType: "CountryRoute", objectId: countryCode },
  });
  return corridorCountryByCode(countryCode)?.name ?? countryCode;
}

/**
 * Add one country to Live: create its records if it has none, or turn an existing (Coming soon) route back on, then
 * give it the chosen gateway (blank = its group's). A country already Live is refused so nothing is overwritten.
 */
export async function addCountryToLive(input: { countryCode: string; gatewayCode: string; payoutMethods: string[]; actor: string }) {
  const countryCode = input.countryCode.trim().toUpperCase();
  const country = corridorCountryByCode(countryCode);
  if (!country) throw new Error("Choose a country from the list.");
  const existing = await prisma.countryActivationCorridor.findUnique({ where: { countryCode } });
  if (existing?.active && existing.collectionProviderCode) {
    throw new Error(`${country.name} is already live. Edit it in the list instead.`);
  }
  await ensureCountryRecords(countryCode, input.actor);
  const methods = input.payoutMethods.length > 0 ? input.payoutMethods : ["local_bank"];
  await prisma.countryActivationCorridor.update({ where: { countryCode }, data: { active: true, payoutMethodsJson: methods } });
  await saveCountryGateway({ countryCode, gatewayCode: input.gatewayCode, actor: input.actor });
  await prisma.auditLog.create({
    data: { actor: input.actor.slice(0, 120), action: "country.add_to_live", objectType: "CountryRoute", objectId: countryCode },
  });
  return country.name;
}
