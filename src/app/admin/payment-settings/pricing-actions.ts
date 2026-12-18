"use server";

import { revalidatePath } from "next/cache";
import { getAdminSession, hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { loadPricingCatalog } from "@/lib/pricing/store";
import { parseFeeRate, planCountryPrices, type PriceEntry } from "@/lib/pricing/table";

type Result = { ok: true; message: string } | { ok: false; error: string };

const NO_ACCESS = "You do not have access to pricing. It needs the “Edit tax” feature.";

function revalidate() {
  revalidatePath("/admin/payment-settings");
}

/** The two admin-named extra charges. An extra is used only when it is ticked and named. */
export async function actionSavePriceExtras(formData: FormData): Promise<Result> {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "tax.edit")) return { ok: false, error: NO_ACCESS };
  const read = (n: 1 | 2) => {
    const enabled = formData.get(`extra${n}Enabled`) === "on" || formData.get(`extra${n}Enabled`) === "true";
    const name = String(formData.get(`extra${n}Name`) ?? "").trim().slice(0, 40);
    const account = String(formData.get(`extra${n}Account`) ?? "OPERATIONS").toUpperCase() === "SUBSCRIPTION" ? "SUBSCRIPTION" : "OPERATIONS";
    return { enabled, name, account };
  };
  const one = read(1);
  const two = read(2);
  for (const [n, extra] of [[1, one], [2, two]] as const) {
    if (extra.enabled && !extra.name) return { ok: false, error: `Name extra charge ${n} before turning it on, like “Insurance”.` };
  }
  const data = {
    extra1Enabled: one.enabled,
    extra1Name: one.name,
    extra1Account: one.account,
    extra2Enabled: two.enabled,
    extra2Name: two.name,
    extra2Account: two.account,
    updatedBy: session.email,
  };
  const before = await prisma.priceElementSettings.findUnique({ where: { id: "default" } });
  await prisma.priceElementSettings.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });
  await prisma.auditLog.create({ data: { actor: session.email, action: "pricing.extras_saved", objectType: "PriceElementSettings", objectId: "default", before: before ?? undefined, after: data } }).catch(() => null);
  revalidate();
  return { ok: true, message: "Extra charges saved." };
}

/** Save one country's prices. An empty entry list removes the country (the default row keeps nothing). */
export async function actionSaveCountryPrices(formData: FormData): Promise<Result> {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "tax.edit")) return { ok: false, error: NO_ACCESS };
  let entries: PriceEntry[] = [];
  try {
    const raw = JSON.parse(String(formData.get("entries") ?? "[]"));
    if (!Array.isArray(raw)) return { ok: false, error: "The prices could not be read." };
    entries = raw.map((item) => ({
      column: String(item?.column ?? ""),
      base: String(item?.base ?? ""),
      extra1Method: String(item?.extra1Method ?? "off"),
      extra1Value: String(item?.extra1Value ?? ""),
      extra2Method: String(item?.extra2Method ?? "off"),
      extra2Value: String(item?.extra2Value ?? ""),
      showFee: item?.showFee === true,
      showExtra1: item?.showExtra1 !== false,
      showExtra2: item?.showExtra2 !== false,
    }));
  } catch {
    return { ok: false, error: "The prices could not be read." };
  }
  const catalog = await loadPricingCatalog();
  const planned = planCountryPrices({ countryCode: String(formData.get("countryCode") ?? ""), entries, products: catalog.products, labels: {} });
  if (!planned.ok) return planned;
  const { countryCode } = planned;
  const existing = catalog.rows.filter((row) => row.countryCode === countryCode);
  let saved = 0;
  let removed = 0;
  await prisma.$transaction(async (tx) => {
    for (const save of planned.saves) {
      const prior = existing.find((row) => row.productKey === save.productKey && row.period === save.period);
      const data = { ...save, updatedBy: session.email };
      const same = prior && prior.basePriceCents === save.basePriceCents && prior.extra1Method === save.extra1Method && prior.extra1Value === save.extra1Value
        && prior.extra2Method === save.extra2Method && prior.extra2Value === save.extra2Value && prior.showFee === save.showFee && prior.showExtra1 === save.showExtra1 && prior.showExtra2 === save.showExtra2;
      if (same) continue;
      await tx.countryPrice.upsert({
        where: { countryCode_productKey_period: { countryCode, productKey: save.productKey, period: save.period } },
        create: { countryCode, ...data },
        update: { ...data, version: { increment: 1 } },
      });
      saved += 1;
    }
    for (const remove of planned.removes) {
      if (!existing.some((row) => row.productKey === remove.productKey && row.period === remove.period)) continue;
      await tx.countryPrice.deleteMany({ where: { countryCode, productKey: remove.productKey, period: remove.period } });
      removed += 1;
    }
  });
  await prisma.auditLog.create({
    data: { actor: session.email, action: "pricing.country_saved", objectType: "CountryPrice", objectId: countryCode, before: existing.map((row) => ({ ...row, createdAt: undefined, updatedAt: undefined })), after: { saves: planned.saves, removed } },
  }).catch(() => null);
  revalidate();
  const parts = [saved ? `${saved} saved` : "", removed ? `${removed} removed` : ""].filter(Boolean);
  return { ok: true, message: parts.length ? `${parts.join(", ")}. New checkouts use these prices; existing subscriptions keep theirs.` : "Nothing changed." };
}

/** A gateway's transaction fee rate, stored once per gateway. */
export async function actionSaveGatewayFeeRate(formData: FormData): Promise<Result> {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "gateways.edit")) return { ok: false, error: "You do not have access to gateway settings." };
  const gateway = String(formData.get("gateway") ?? "").trim().toLowerCase();
  if (!/^[a-z0-9]+$/.test(gateway)) return { ok: false, error: "Choose a gateway." };
  const parsed = parseFeeRate({ percent: String(formData.get("percent") ?? ""), fixed: String(formData.get("fixed") ?? "") });
  if (!parsed.ok) return parsed;
  const before = await prisma.gatewayFeeRate.findUnique({ where: { gateway } });
  const data = { percentBps: parsed.percentBps, fixedCents: parsed.fixedCents, updatedBy: session.email };
  await prisma.gatewayFeeRate.upsert({ where: { gateway }, create: { gateway, ...data }, update: { ...data, version: { increment: 1 } } });
  await prisma.auditLog.create({ data: { actor: session.email, action: "pricing.fee_rate_saved", objectType: "GatewayFeeRate", objectId: gateway, before: before ?? undefined, after: data } }).catch(() => null);
  revalidate();
  return { ok: true, message: "Fee rate saved. New prices use it; payments already open keep their fee." };
}

/** Move one country's current subscribers to the Pricing table price from their next renewal. */
export async function actionApplyPricesToExisting(formData: FormData): Promise<Result> {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "tax.edit")) return { ok: false, error: NO_ACCESS };
  const countryCode = String(formData.get("countryCode") ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) return { ok: false, error: "Choose a country." };
  const { applyPricesToExisting } = await import("@/lib/pricing/subscription");
  const result = await applyPricesToExisting({ countryCode, actor: session.email });
  revalidate();
  const parts = [
    `${result.moved} ${result.moved === 1 ? "subscriber renews" : "subscribers renew"} at the new price from their next renewal`,
    result.unchanged ? `${result.unchanged} already on it` : "",
    result.gatewayKept ? `${result.gatewayKept} renewed by the gateway's own subscription service keep their price until they change plan` : "",
  ].filter(Boolean);
  return { ok: true, message: `${parts.join(". ")}.` };
}
