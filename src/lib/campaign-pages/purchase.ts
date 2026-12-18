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

/**
 * Extra pages are paid on Stripe. Stripe must hold the one-off account chain (main, Operations, Tax) as
 * the default gateway or the owner's country gateway; otherwise nothing opens.
 */
async function stripeOpener(): Promise<Opener | { error: string } | null> {
  const { recordBlockedPayment, resolveGatewayFor } = await import("@/lib/payment-gateway-resolver");
  const { gatewayFamily } = await import("@/lib/payment-flows");
  const choice = await resolveGatewayFor({ countryCode: null, flow: "ONE_OFF" });
  if (!choice.ok) {
    await recordBlockedPayment({ countryCode: null, flow: "ONE_OFF", error: choice.error, reference: "campaign_page_credit" });
    return { error: choice.error };
  }
  if (gatewayFamily(choice.code) !== "stripe") return { error: "Extra campaign pages are paid on Stripe only for now. Nothing was charged." };
  const { stripeCredentials, openStripeOneTimeCheckout } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials().catch(() => null);
  if (!creds?.ok) return null;
  return (input) => openStripeOneTimeCheckout({ secret: creds.secret, mode: creds.mode, ...input });
}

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
 * Open Stripe Checkout for one extra page. Nothing is created here: the credit appears only when Stripe
 * confirms the payment, once per Checkout session.
 */
export async function startExtraPagePurchase(input: {
  owner: CampaignOwner;
  actorUserId: string;
  email?: string;
  returnUrl: string;
  open?: Opener;
  /** Tests set the buyer's country; otherwise it comes from their profile. */
  countryCode?: string | null;
}): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const offer = await extraPageOffer(input.owner);
  if (!offer) return { ok: false, error: "Extra campaign pages aren't available on this plan." };
  const open = input.open ?? (await stripeOpener());
  if (!open) return { ok: false, error: "Payments aren't set up yet. Nothing was charged." };
  if (typeof open !== "function") return { ok: false, error: open.error };
  // The full price by the buyer's country, from the Pricing table: base, named extras, tax (the Extra campaign
  // page rate, else that country's Others rate, else none) and the passed-on fee of the country's gateway.
  const { buyerTaxCountry } = await import("@/lib/tax-settings");
  const { oneOffPrice, priceLinesText } = await import("@/lib/one-off-payments");
  const country = input.countryCode !== undefined ? input.countryCode : await buyerTaxCountry(input.actorUserId).catch(() => "");
  const price = await oneOffPrice({ kind: "campaign_credit", countryCode: country, productPriceCents: offer.priceCents });
  if (!price.ok) return { ok: false, error: price.error };
  const opened = await open({
    amountCents: price.totalCents,
    name: `Influrios extra campaign page (${priceLinesText(price.lines)})`.slice(0, 250),
    successUrl: `${input.returnUrl}?notice=bought`,
    cancelUrl: `${input.returnUrl}?error=${encodeURIComponent("Payment was cancelled. Nothing was charged.")}`,
    customerEmail: input.email || undefined,
    metadata: {
      purpose: CREDIT_PURPOSE,
      ownerKey: input.owner.key,
      userId: input.actorUserId,
      priceCents: String(price.baseCents),
      extraCents: String(price.extraCents),
      feeCents: String(price.feeCents),
      taxCents: String(price.taxCents),
      taxCountry: price.countryCode,
    },
  });
  if (!opened.ok) return { ok: false, error: opened.error };
  await campaignAudit(prisma, {
    actor: input.actorUserId,
    action: "purchase_started",
    objectType: "CampaignPageCredit",
    after: { ownerKey: input.owner.key, checkoutSessionId: opened.id, amountCents: price.baseCents, extraCents: price.extraCents, feeCents: price.feeCents, taxCents: price.taxCents, taxCountry: price.countryCode, lines: price.lines },
  });
  return { ok: true, url: opened.url };
}

/**
 * Stripe confirmed a payment: add exactly one credit for this Checkout session. A repeated or concurrent
 * event finds the same session id and adds nothing.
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
}): Promise<{ ok: true; creditId: string; duplicate: boolean } | { ok: false; pending?: boolean; error: string }> {
  if (!input.paid) return { ok: false, pending: true, error: "Payment not finished yet." };
  const owner = parseOwnerKey(input.ownerKey);
  if (!owner || !input.checkoutSessionId) return { ok: false, error: "Unknown campaign page owner." };
  const existing = await prisma.campaignPageCredit.findUnique({ where: { checkoutSessionId: input.checkoutSessionId } });
  if (existing) return { ok: true, creditId: existing.id, duplicate: true };
  const settings = await getCampaignPageSettings();
  const parts = splitPaidAmount({ amountCents: input.amountCents, taxCents: input.taxCents, extraCents: input.extraCents, feeCents: input.feeCents });
  const { taxCents, extraCents } = parts;
  const feeCents = parts.baseCents;
  try {
    const credit = await prisma.campaignPageCredit.create({
      data: {
        ownerKey: input.ownerKey,
        creatorUserId: owner.type === "creator" ? owner.id : null,
        workspaceId: owner.type === "business" ? owner.id : null,
        checkoutSessionId: input.checkoutSessionId,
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
    await campaignAudit(prisma, {
      actor: input.userId || "stripe",
      action: "credit_bought",
      objectType: "CampaignPageCredit",
      pageId: credit.id,
      after: { ownerKey: input.ownerKey, checkoutSessionId: input.checkoutSessionId, amountCents: feeCents, extraCents, gatewayFeeCents: parts.feeCents, taxCents },
    });
    // The fee moves to Operations and the tax to Tax; if they can't yet, they stay listed as owing on Payment settings.
    const { moveOneOffFee } = await import("@/lib/one-off-payments");
    await moveOneOffFee({ gateway: "stripe", kind: "campaign_credit", id: credit.id, amountCents: credit.amountCents + credit.extraCents, taxCents: credit.taxCents, currency: credit.currency }).catch(
      () => undefined,
    );
    return { ok: true, creditId: credit.id, duplicate: false };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const again = await prisma.campaignPageCredit.findUnique({ where: { checkoutSessionId: input.checkoutSessionId } });
      if (again) return { ok: true, creditId: again.id, duplicate: true };
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      return { ok: false, error: "The account for this payment no longer exists." };
    }
    throw error;
  }
}

/** Recent purchases for the admin page. */
export async function recentCampaignCredits(take = 20) {
  return prisma.campaignPageCredit.findMany({
    where: { checkoutSessionId: { not: null } },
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
