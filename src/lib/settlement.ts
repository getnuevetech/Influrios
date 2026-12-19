import { prisma } from "@/lib/db";

export async function ensureSettlementDefaults() {
  await prisma.marketplaceSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default", reviewWindowHours: 72 },
  });
  const settings = await prisma.marketplaceSettings.findUnique({ where: { id: "default" } });
  if (!settings?.fxSeeded) {
    await prisma.$transaction(async (tx) => {
      const current = await tx.marketplaceSettings.findUnique({ where: { id: "default" } });
      if (current?.fxSeeded) return;
      if ((await tx.fxRate.count()) === 0) {
        await tx.fxRate.createMany({
          data: [
            { currency: "GBP", minorPerUsd: 75, active: true },
            { currency: "NGN", minorPerUsd: 160_000, active: true },
          ],
        });
      }
      await tx.marketplaceSettings.update({ where: { id: "default" }, data: { fxSeeded: true } });
    });
  }
}

export async function listFxRates() {
  await ensureSettlementDefaults();
  return prisma.fxRate.findMany({ orderBy: { currency: "asc" } });
}

export async function saveFxRates(rows: { currency: string; active: boolean }[]) {
  await ensureSettlementDefaults();
  const cleaned = rows
    .map((row) => ({
      currency: row.currency.trim().toUpperCase(),
      active: row.active,
    }))
    .filter((row) => row.currency && row.currency !== "USD");
  if (cleaned.length === 0) throw new Error("Keep at least one currency. USD does not need a row.");
  if (cleaned.some((row) => !/^[A-Z]{3}$/.test(row.currency))) {
    throw new Error("Each currency needs a three-letter code.");
  }
  const seen = new Set<string>();
  await prisma.$transaction(async (tx) => {
    for (const row of cleaned) {
      if (seen.has(row.currency)) continue;
      seen.add(row.currency);
      const existing = await tx.fxRate.findUnique({ where: { currency: row.currency } });
      if (existing) {
        await tx.fxRate.update({ where: { currency: row.currency }, data: { active: row.active } });
      } else {
        await tx.fxRate.create({ data: { currency: row.currency, minorPerUsd: 1, active: row.active } });
      }
    }
    await tx.fxRate.deleteMany({ where: { currency: { notIn: [...seen] } } });
  });
}
