import { splitPaidAmount } from "@/lib/one-off-split";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { campaignRoleAllows, parseOwnerKey, priceLabel } from "@/lib/campaign-pages/capacity";
import { getCampaignPageSettings } from "@/lib/campaign-pages/settings";
import { campaignAudit, campaignPlanFor, type CampaignOwner } from "@/lib/campaign-pages/store";

export const CREDIT_PURPOSE = "campaign_page_credit";

type Opener = (input: {
  amountCents: number;
  name: string;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
  metadata: Record<string, string>;
}) => Promise<{ ok: true; id: string; url: string } | { ok: false; error: string }>;

/** What one extra page costs and includes, for the buy card. Null when this owner can't buy one. */
export async function extraPageOffer(owner: CampaignOwner) {
  const [settings, plan] = await Promise.all([getCampaignPageSettings(), campaignPlanFor(owner)]);
  if (!settings.enabled || !plan.available || plan.extraPriceCents <= 0) return null;
  if (!campaignRoleAllows(owner.role, "buy")) return null;
  return {
    priceCents: plan.extraPriceCents,
    priceLabel: priceLabel(plan.extraPriceCents) ?? "",
    maxRunDays: settings.extraMaxRunDays,
    aiCopy: settings.extraAiCopy,
    aiImages: settings.extraAiImages,
  };
}

/** The extra page price this buyer pays (Pricing table: extras, tax and fees for their country) and a local estimate. */
export async function extraPageBuyerPrice(priceCents: number, buyerUserId: string) {
  const { buyerTaxCountry } = await import("@/lib/tax-settings");
  const { oneOffPrice } = await import("@/lib/one-off-payments");
  const { localEstimate } = await import("@/lib/pricing/fx");
  const country = await buyerTaxCountry(buyerUserId).catch(() => "");
  const priced = await oneOffPrice({ kind: "campaign_credit", countryCode: country, productPriceCents: priceCents }).catch(() => null);
  const totalCents = priced && priced.ok ? priced.totalCents : priceCents;
  return { totalCents, priceLabel: priceLabel(totalCents) ?? "", estimate: await localEstimate(totalCents, country).catch(() => null) };
}

/**
 * Open a payment page for one extra page on the gateway of the buyer's country. A pending credit holds the
 * quote; it becomes usable only when that gateway confirms the payment, once per payment.
 */
export async function startExtraPagePurchase(input: {
  owner: CampaignOwner;
  actorUserId: string;
  email?: string;
  returnUrl: string;
  /** Tests open the payment page themselves; the credit then appears only on confirmCampaignCreditPayment. */
  open?: Opener;
  /** Tests set the buyer's country; otherwise it comes from their profile. */
  countryCode?: string | null;
}): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const offer = await extraPageOffer(input.owner);
  if (!offer) return { ok: false, error: "Extra campaign pages aren't available on this plan." };
  // The full price by the buyer's country, from the Pricing table: base, named extras, tax (the Extra campaign
  // page rate, else that country's Others rate, else none) and the passed-on fee of the country's gateway.
  const { userPayerCountry } = await import("@/lib/payer-country");
  const { oneOffPrice, priceLinesText } = await import("@/lib/one-off-payments");
  const country = input.countryCode !== undefined ? input.countryCode ?? "" : await userPayerCountry(input.actorUserId).catch(() => "");
  const price = await oneOffPrice({ kind: "campaign_credit", countryCode: country, productPriceCents: offer.priceCents });
  if (!price.ok) return { ok: false, error: price.error };
  const name = `Influrios extra campaign page (${priceLinesText(price.lines)})`.slice(0, 250);
  const successUrl = `${input.returnUrl}?notice=bought`;
  const cancelUrl = `${input.returnUrl}?error=${encodeURIComponent("Payment was cancelled. Nothing was charged.")}`;
  const metadata = {
    purpose: CREDIT_PURPOSE,
    ownerKey: input.owner.key,
    userId: input.actorUserId,
    priceCents: String(price.baseCents),
    extraCents: String(price.extraCents),
    feeCents: String(price.feeCents),
    taxCents: String(price.taxCents),
    taxCountry: price.countryCode,
  };
  const auditStart = (ref: string, gateway: string) =>
    campaignAudit(prisma, {
      actor: input.actorUserId,
      action: "purchase_started",
      objectType: "CampaignPageCredit",
      after: { ownerKey: input.owner.key, checkoutSessionId: ref, gateway, amountCents: price.baseCents, extraCents: price.extraCents, feeCents: price.feeCents, taxCents: price.taxCents, taxCountry: price.countryCode, lines: price.lines },
    });

  if (input.open) {
    const opened = await input.open({ amountCents: price.totalCents, name, successUrl, cancelUrl, customerEmail: input.email || undefined, metadata });
    if (!opened.ok) return { ok: false, error: opened.error };
    await auditStart(opened.id, "stripe");
    return { ok: true, url: opened.url };
  }

  // Every payment goes through the gateway attached to the payer's country (Country routes).
  const { recordBlockedPayment, resolveGatewayFor } = await import("@/lib/payment-gateway-resolver");
  const choice = await resolveGatewayFor({ countryCode: country || null, flow: "ONE_OFF" });
  if (!choice.ok) {
    await recordBlockedPayment({ countryCode: country || null, flow: "ONE_OFF", error: choice.error, reference: CREDIT_PURPOSE });
    return { ok: false, error: choice.error };
  }
  const { gatewayFamily } = await import("@/lib/payment-flows");
  const gateway = gatewayFamily(choice.code) || choice.code;
  const owner = input.owner;
  const settings = await getCampaignPageSettings();
  // Only the checkout opened last can be paid; older unpaid ones for this owner are closed.
  await prisma.campaignPageCredit.deleteMany({ where: { ownerKey: owner.key, purchasedByUserId: input.actorUserId, status: "pending" } });
  const pending = await prisma.campaignPageCredit.create({
    data: {
      ownerKey: owner.key,
      creatorUserId: owner.creatorUserId,
      workspaceId: owner.workspaceId,
      status: "pending",
      gateway,
      amountCents: price.baseCents,
      taxCents: price.taxCents,
      extraCents: price.extraCents,
      feeCents: price.feeCents,
      priceQuote: JSON.parse(JSON.stringify({ lines: price.lines, elements: price.quote.elements })) as Prisma.InputJsonValue,
      currency: "usd",
      aiCopy: settings.extraAiCopy,
      aiImages: settings.extraAiImages,
      maxRunDays: settings.extraMaxRunDays,
      purchasedByUserId: input.actorUserId,
    },
  });
  const { openOrderCheckout } = await import("@/lib/providers");
  const opened = await openOrderCheckout(choice.code, {
    orderRef: `${ORDER_PREFIX}${pending.id}`,
    metadata: { ...metadata, creditId: pending.id },
    amountCents: price.totalCents,
    currency: "USD",
    title: name,
    email: input.email ?? "",
    successUrl,
    backUrl: cancelUrl,
    countryCode: country || null,
  });
  if (!opened.ok) {
    await prisma.campaignPageCredit.deleteMany({ where: { id: pending.id, status: "pending" } });
    return { ok: false, error: opened.error };
  }
  await prisma.campaignPageCredit.update({ where: { id: pending.id }, data: { checkoutSessionId: opened.ref, gateway: opened.gateway } });
  await auditStart(opened.ref, opened.gateway);
  return { ok: true, url: opened.url };
}

/** Merchant order prefix for extra page checkouts (camp_<credit id>). */
export const ORDER_PREFIX = "camp_";

/**
 * The gateway confirmed a payment for an extra page: make exactly one credit usable for it. A pending credit
 * (opened on the buyer's country gateway) turns available; a Stripe payment with no pending credit adds one.
 * A repeated or concurrent event finds the same payment reference and adds nothing.
 */
export async function confirmCampaignCreditPayment(input: {
  checkoutSessionId: string;
  ownerKey: string;
  userId: string;
  /** What the buyer paid, tax included. */
  amountCents: number;
  /** The tax part of amountCents, as quoted when the checkout opened. */
  taxCents?: number;
  /** Named extras and the passed-on gateway fee in amountCents, as quoted when the checkout opened. */
  extraCents?: number;
  feeCents?: number;
  currency: string;
  paid: boolean;
  /** The gateway that took the payment; Stripe when it is the Stripe webhook. */
  gateway?: string;
}): Promise<{ ok: true; creditId: string; duplicate: boolean } | { ok: false; pending?: boolean; error: string }> {
  if (!input.paid) return { ok: false, pending: true, error: "Payment not finished yet." };
  const owner = parseOwnerKey(input.ownerKey);
  if (!owner || !input.checkoutSessionId) return { ok: false, error: "Unknown campaign page owner." };
  const existing = await prisma.campaignPageCredit.findUnique({ where: { checkoutSessionId: input.checkoutSessionId } });
  if (existing?.status === "pending") {
    if (existing.ownerKey !== input.ownerKey) return { ok: false, error: "This payment is for another campaign page owner." };
    return confirmPendingCampaignCredit({ creditId: existing.id, paymentRef: input.checkoutSessionId, amountCents: input.amountCents, currency: input.currency });
  }
  if (existing) return { ok: true, creditId: existing.id, duplicate: true };
  const settings = await getCampaignPageSettings();
  const parts = splitPaidAmount({ amountCents: input.amountCents, taxCents: input.taxCents, extraCents: input.extraCents, feeCents: input.feeCents });
  const { taxCents, extraCents } = parts;
  const feeCents = parts.baseCents;
  const gateway = (input.gateway || "stripe").toLowerCase();
  try {
    const credit = await prisma.campaignPageCredit.create({
      data: {
        ownerKey: input.ownerKey,
        creatorUserId: owner.type === "creator" ? owner.id : null,
        workspaceId: owner.type === "business" ? owner.id : null,
        checkoutSessionId: input.checkoutSessionId,
        gateway,
        amountCents: feeCents,
        taxCents,
        extraCents,
        feeCents: parts.feeCents,
        currency: (input.currency || "usd").toLowerCase(),
        aiCopy: settings.extraAiCopy,
        aiImages: settings.extraAiImages,
        maxRunDays: settings.extraMaxRunDays,
        purchasedByUserId: input.userId,
      },
    });
    await creditBought(credit, input.userId || gateway);
    return { ok: true, creditId: credit.id, duplicate: false };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const again = await prisma.campaignPageCredit.findUnique({ where: { checkoutSessionId: input.checkoutSessionId } });
      if (again?.status === "pending") return confirmPendingCampaignCredit({ creditId: again.id, paymentRef: input.checkoutSessionId, amountCents: input.amountCents, currency: input.currency });
      if (again) return { ok: true, creditId: again.id, duplicate: true };
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      return { ok: false, error: "The account for this payment no longer exists." };
    }
    throw error;
  }
}

type CreditRow = { id: string; ownerKey: string; checkoutSessionId: string | null; gateway: string; amountCents: number; extraCents: number; feeCents: number; taxCents: number; currency: string };

async function creditBought(credit: CreditRow, actor: string) {
  await campaignAudit(prisma, {
    actor,
    action: "credit_bought",
    objectType: "CampaignPageCredit",
    pageId: credit.id,
    after: { ownerKey: credit.ownerKey, checkoutSessionId: credit.checkoutSessionId, gateway: credit.gateway, amountCents: credit.amountCents, extraCents: credit.extraCents, gatewayFeeCents: credit.feeCents, taxCents: credit.taxCents },
  });
  // The fee moves to Operations and the tax to Tax on the gateway that took the payment; if they can't yet,
  // they stay listed as owing on Payment settings.
  const { moveOneOffFee } = await import("@/lib/one-off-payments");
  await moveOneOffFee({ gateway: credit.gateway, kind: "campaign_credit", id: credit.id, amountCents: credit.amountCents + credit.extraCents, taxCents: credit.taxCents, currency: credit.currency }).catch(
    () => undefined,
  );
}

/**
 * A pending extra page was paid on its gateway: it becomes usable once. A payment below the quoted total
 * turns nothing on and is kept in the audit log for a refund.
 */
export async function confirmPendingCampaignCredit(input: {
  creditId: string;
  paymentRef: string;
  /** What the gateway holds for this payment, in US cents. */
  amountCents: number;
  currency: string;
}): Promise<{ ok: true; creditId: string; duplicate: boolean } | { ok: false; error: string }> {
  const credit = await prisma.campaignPageCredit.findUnique({ where: { id: input.creditId } });
  if (!credit) return { ok: false, error: "Extra page not found." };
  if (credit.status !== "pending") return { ok: true, creditId: credit.id, duplicate: true };
  if (credit.checkoutSessionId && input.paymentRef && credit.checkoutSessionId !== input.paymentRef) return { ok: false, error: "This payment is for an older checkout." };
  const total = credit.amountCents + credit.extraCents + credit.feeCents + credit.taxCents;
  if (input.amountCents < total || (input.currency || "usd").toLowerCase() !== credit.currency.toLowerCase()) {
    await campaignAudit(prisma, {
      actor: credit.gateway,
      action: "credit_payment_mismatch",
      objectType: "CampaignPageCredit",
      pageId: credit.id,
      after: { paidCents: input.amountCents, paidCurrency: input.currency, quotedCents: total, paymentRef: input.paymentRef },
    });
    return { ok: false, error: "The payment is less than the price. Nothing was added; refund it from the gateway." };
  }
  const flipped = await prisma.campaignPageCredit.updateMany({ where: { id: credit.id, status: "pending" }, data: { status: "available", checkoutSessionId: credit.checkoutSessionId ?? (input.paymentRef || null) } });
  if (flipped.count === 0) return { ok: true, creditId: credit.id, duplicate: true };
  await creditBought(credit, credit.purchasedByUserId || credit.gateway);
  return { ok: true, creditId: credit.id, duplicate: false };
}

/** Read a pending extra page back from its gateway and turn it on if paid. */
export async function confirmCampaignCreditCheckout(creditId: string) {
  const credit = await prisma.campaignPageCredit.findUnique({ where: { id: creditId } });
  if (!credit || credit.status !== "pending" || !credit.checkoutSessionId) return { ok: true as const, result: credit?.status ?? "unknown" };
  const { readOrderCheckout } = await import("@/lib/providers");
  const read = await readOrderCheckout(credit.gateway, {
    ref: credit.checkoutSessionId,
    amountCents: credit.amountCents + credit.extraCents + credit.feeCents + credit.taxCents,
    currency: credit.currency.toUpperCase(),
    captureKey: `campcap_${credit.id}`,
    orderKey: "creditId",
    orderId: credit.id,
  });
  if (!read.ok) return { ok: false as const, result: read.result };
  if (!read.paid) return { ok: true as const, result: "unpaid" };
  const done = await confirmPendingCampaignCredit({ creditId: credit.id, paymentRef: credit.checkoutSessionId, amountCents: read.amountCents, currency: read.currency });
  return { ok: done.ok, result: done.ok ? "paid" : "refused" };
}

/** The buyer came back from the payment page: confirm this owner's pending extra pages. */
export async function confirmCampaignCreditCheckoutsFor(ownerKey: string) {
  const open = await prisma.campaignPageCredit.findMany({ where: { ownerKey, status: "pending", checkoutSessionId: { not: null } }, select: { id: true }, take: 3, orderBy: { createdAt: "desc" } });
  for (const row of open) await confirmCampaignCreditCheckout(row.id).catch(() => undefined);
}

/** Hourly: confirm pending extra pages the webhook missed, and drop ones left unpaid for a day. */
export async function sweepCampaignCreditPayments(now = new Date()) {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const open = await prisma.campaignPageCredit.findMany({ where: { status: "pending", checkoutSessionId: { not: null } }, select: { id: true, createdAt: true }, take: 50 });
  for (const row of open) {
    const checked = await confirmCampaignCreditCheckout(row.id).catch(() => ({ ok: false, result: "error" }));
    if (checked.result === "unpaid" && row.createdAt < cutoff) await prisma.campaignPageCredit.deleteMany({ where: { id: row.id, status: "pending" } });
  }
  await prisma.campaignPageCredit.deleteMany({ where: { status: "pending", checkoutSessionId: null, createdAt: { lt: cutoff } } });
}

/** Marketplace webhook: a payment event for an extra page checkout (merchant order camp_<id>). */
export async function applyGatewayCampaignCreditEvent(body: string) {
  const { orderFromGatewayEvent } = await import("@/lib/providers");
  const event = await orderFromGatewayEvent(body, { prefix: ORDER_PREFIX, metadataKey: "creditId" });
  if (!event) return { handled: false as const };
  if (!event.succeeded) return { handled: true as const, result: "ignored" };
  // The amount is read back from the gateway, not taken from the event body.
  const checked = await confirmCampaignCreditCheckout(event.id).catch(() => ({ ok: false, result: "error" }));
  return { handled: true as const, result: checked.result };
}

/** Recent purchases for the admin page. */
export async function recentCampaignCredits(take = 20) {
  return prisma.campaignPageCredit.findMany({
    where: { checkoutSessionId: { not: null }, status: { not: "pending" } },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, ownerKey: true, status: true, amountCents: true, currency: true, createdAt: true, creatorUser: { select: { email: true, name: true } }, workspace: { select: { name: true } } },
  });
}

/**
 * After a refund in Stripe, an admin takes the unused extra page back. A page already using it keeps
 * running; end that page first.
 */
export async function markCreditRefunded(input: { creditId: string; actor: string }) {
  return prisma.$transaction(async (tx) => {
    const credit = await tx.campaignPageCredit.findUnique({ where: { id: input.creditId } });
    if (!credit) return { ok: false as const, error: "Extra page not found." };
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${credit.ownerKey}))`;
    const fresh = await tx.campaignPageCredit.findUnique({ where: { id: credit.id } });
    if (fresh?.status === "refunded") return { ok: true as const };
    if (fresh?.status !== "available") return { ok: false as const, error: "A page is using this extra page. End that page first, then mark it refunded." };
    await tx.campaignPageCredit.update({ where: { id: credit.id }, data: { status: "refunded" } });
    await campaignAudit(tx, {
      actor: input.actor,
      action: "credit_refunded",
      objectType: "CampaignPageCredit",
      pageId: credit.id,
      before: { status: "available" },
      after: { status: "refunded", checkoutSessionId: credit.checkoutSessionId },
    });
    return { ok: true as const };
  });
}
