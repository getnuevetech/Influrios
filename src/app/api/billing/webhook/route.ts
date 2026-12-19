import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { webhookAttachesToDeal } from "@/lib/payment-account-routing";
import { readRouteAccounts } from "@/lib/payment-route";
import { recordProviderEvent } from "@/lib/payment-standard-store";
import {
  completeCheckout,
  ensureStripeAttemptFromMetadata,
  markWebhookReceived,
} from "@/lib/billing";
import { completeGatewayKyc } from "@/lib/kyc-document";
import { confirmGatewayDeposit, failGatewayDeposit, fundingDepositEventDecision } from "@/lib/funding-checkout";
import { confirmMentorshipPayment } from "@/lib/mentorship";
import { rememberStripeCustomer, stripeCredentials, stripeWebhookSecret } from "@/lib/stripe-admin";
import { applyPlanOnce, noteWebhook, webhookDisposition } from "@/lib/webhook-idempotency";

type StripeObject = {
  id?: string;
  customer?: string | { id?: string } | null;
  metadata?: {
    localSessionId?: string;
    creatorSlug?: string;
    creator_slug?: string;
    sku?: string;
    userId?: string;
    billingInterval?: string;
    purpose?: string;
    requestId?: string;
    memberId?: string;
    peerId?: string;
    depositId?: string;
    fundingId?: string;
    ownerKey?: string;
    placementId?: string;
    taxCents?: string;
    extraCents?: string;
    feeCents?: string;
    introId?: string;
    intentRef?: string;
  } | null;
  subscription?: string | { id?: string } | null;
  status?: string | null;
  payment_status?: string | null;
  amount_total?: number | null;
  currency?: string | null;
  current_period_start?: number | null;
  current_period_end?: number | null;
  cancel_at_period_end?: boolean | null;
  items?: { data?: { price?: { id?: string; recurring?: { interval?: string }; metadata?: { planCode?: string } | null } }[] } | null;
  amount_paid?: number | null;
  number?: string | null;
  period_start?: number | null;
  period_end?: number | null;
  billing_reason?: string | null;
  lines?: { data?: { period?: { start?: number; end?: number }; price?: { id?: string; metadata?: { planCode?: string } | null } | null }[] } | null;
};

function confirmedInterval(object: StripeObject): "month" | "year" | null {
  const fromItem = object.items?.data?.[0]?.price?.recurring?.interval;
  if (fromItem === "year" || fromItem === "month") return fromItem;
  const meta = object.metadata?.billingInterval;
  if (meta === "year" || meta === "month") return meta;
  return null;
}

function periodStart(object: StripeObject) {
  return typeof object.current_period_start === "number" ? new Date(object.current_period_start * 1000) : null;
}

function periodEnd(object: StripeObject) {
  return typeof object.current_period_end === "number" ? new Date(object.current_period_end * 1000) : null;
}

function scheduledEnd(object: StripeObject) {
  return typeof object.cancel_at_period_end === "boolean" ? object.cancel_at_period_end : undefined;
}

function customerIdOf(object: StripeObject) {
  const raw = typeof object.customer === "string" ? object.customer : object.customer?.id;
  return raw ?? null;
}

function subscriptionId(object: StripeObject, eventType: string) {
  if (eventType === "customer.subscription.deleted" && object.id) return object.id;
  if (typeof object.subscription === "string") return object.subscription;
  if (object.subscription && typeof object.subscription === "object" && object.subscription.id) {
    return object.subscription.id;
  }
  return object.id;
}

/** The plan a Stripe price belongs to: by saved plan price ids, the yearly offers, then the price's own planCode. */
async function skuForStripePrice(price: { id?: string; metadata?: { planCode?: string } | null } | undefined) {
  const priceId = price?.id ?? "";
  if (!priceId) return null;
  const saved = await prisma.entitlementPlan.findFirst({ where: { stripePriceId: priceId }, select: { code: true } }).catch(() => null);
  const { BILLING_CATALOG, listAnnualOffers } = await import("@/lib/billing");
  let code = saved?.code ?? "";
  if (!code) {
    const offers = await listAnnualOffers().catch(() => ({} as Record<string, { priceId?: string } | null>));
    code = Object.entries(offers).find(([, offer]) => offer?.priceId === priceId)?.[0] ?? "";
  }
  if (!code) code = price?.metadata?.planCode ?? "";
  if (!code) return null;
  // Launch plans keep their checkout sku (creator_plus etc.); admin plans use their code.
  const product = BILLING_CATALOG.find((item) => item.sku === code || item.creatorPlan === code || item.businessPlan === code);
  return product?.sku ?? code;
}

/**
 * Stripe webhook. A duplicate event id does not change the plan again.
 * checkout.session.completed can apply from metadata when the local attempt is missing.
 */
export async function POST(req: NextRequest) {
  const creds = await stripeCredentials();
  if (!creds.ok) {
    const message =
      creds.reason === "unreadable"
        ? "The saved Stripe secret could not be read. Re-save it on Payment gateways. Nothing was charged."
        : creds.reason === "rejected"
          ? "Use a valid Stripe secret key (sk_test_… or sk_live_…). Nothing was charged."
          : "Stripe is not ready. Nothing was charged.";
    return NextResponse.json({ ok: false, message }, { status: 501 });
  }

  const Stripe = (await import("stripe")).default;
  const stripe = new Stripe(creds.secret, {
    apiVersion: "2025-02-24.acacia",
  });

  const sig = req.headers.get("stripe-signature");
  const secret = await stripeWebhookSecret();
  if (!secret) {
    return NextResponse.json(
      {
        error:
          "Stripe webhook secret is not saved. Add whsec_… on Payment gateways (Webhook secret) or set STRIPE_WEBHOOK_SECRET.",
      },
      { status: 400 },
    );
  }
  if (!sig) {
    return NextResponse.json({ error: "Missing Stripe-Signature header." }, { status: 400 });
  }

  const body = await req.text();
  let event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, secret);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid signature";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  await markWebhookReceived();
  const accountContext = typeof event.account === "string" && event.account.trim() ? event.account.trim() : "platform";
  const storedEvent = await recordProviderEvent({
    providerCode: "stripe",
    environment: event.livemode ? "live" : "sandbox",
    accountContext,
    eventId: event.id,
    eventType: event.type,
    livemode: event.livemode,
    payloadHash: createHash("sha256").update(body).digest("hex"),
  });
  if (!storedEvent.ok) {
    return NextResponse.json({ error: "The event was not stored. Nothing was changed." }, { status: 500 });
  }
  const object = event.data.object as StripeObject;
  const existing = await prisma.processedWebhook.findUnique({
    where: { provider_eventId: { provider: "stripe", eventId: event.id } },
  });
  const disposition = webhookDisposition({ duplicate: Boolean(existing), eventType: event.type });

  if (disposition === "skip") {
    const localId = object.metadata?.localSessionId;
    if (event.type === "checkout.session.completed" && localId) {
      await completeCheckout(localId, { creatorSlug: object.metadata?.creatorSlug || undefined });
    }
    return NextResponse.json({ received: true, duplicate: true });
  }

  if (disposition === "ignore") {
    await noteWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, result: "ignored" });
    return NextResponse.json({ received: true, ignored: true });
  }

  try {
    if (event.type === "invoice.paid") {
      // Split the paid subscription invoice: amount before tax to Subscription, tax to Tax.
      const { splitSubscriptionInvoice } = await import("@/lib/stripe-subscription-money");
      const split = await splitSubscriptionInvoice(String(object.id ?? "")).catch(() => null);
      // One receipt per paid invoice, with its real number, amount and period.
      const invoiceSub = subscriptionId(object, event.type);
      const owner = invoiceSub && invoiceSub !== object.id
        ? await prisma.subscriptionState.findUnique({ where: { provider_externalId: { provider: "stripe", externalId: invoiceSub } } }).catch(() => null)
        : null;
      const line = object.lines?.data?.[0]?.period;
      // The first invoice can arrive before the checkout event stores the subscription: use the customer and price.
      const customer = owner ? null : customerIdOf(object);
      const payer = owner?.userId ?? (customer ? (await prisma.user.findFirst({ where: { stripeCustomerId: customer }, select: { id: true } }).catch(() => null))?.id : null);
      const paidSku = (await skuForStripePrice(object.lines?.data?.[0]?.price ?? undefined)) || owner?.sku || "";
      if (payer && paidSku && typeof object.amount_paid === "number" && object.amount_paid > 0) {
        const { sendPlanReceipt } = await import("@/lib/plan-receipts");
        await sendPlanReceipt({
          userId: payer,
          sku: paidSku,
          reference: object.number || String(object.id ?? ""),
          totalCents: object.amount_paid,
          currency: object.currency || "usd",
          periodStart: typeof line?.start === "number" ? new Date(line.start * 1000) : null,
          periodEnd: typeof line?.end === "number" ? new Date(line.end * 1000) : null,
        }).catch(() => undefined);
      }
      await noteWebhook({
        provider: "stripe",
        eventId: event.id,
        eventType: event.type,
        result: split?.ok ? "subscription_split" : "subscription_split_retry",
      });
      return NextResponse.json({ received: true });
    }
    if (
      event.type === "identity.verification_session.verified" ||
      event.type === "identity.verification_session.requires_input" ||
      event.type === "identity.verification_session.canceled"
    ) {
      const decision =
        event.type === "identity.verification_session.verified" ? ("verified" as const) : ("rejected" as const);
      const sessionId = typeof object.id === "string" ? object.id : "";
      const creatorSlug =
        object.metadata?.creator_slug?.trim() || object.metadata?.creatorSlug?.trim() || "";
      try {
        await completeGatewayKyc({
          sessionId: sessionId || null,
          creatorSlug: creatorSlug || null,
          decision,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Identity KYC apply failed";
        return NextResponse.json({ error: message }, { status: 409 });
      }
      await noteWebhook({
        provider: "stripe",
        eventId: event.id,
        eventType: event.type,
        result: decision === "verified" ? "kyc_verified" : "kyc_rejected",
      });
      return NextResponse.json({ received: true, kyc: decision });
    }

    if (
      (event.type === "checkout.session.completed" ||
        event.type === "checkout.session.async_payment_succeeded" ||
        event.type === "checkout.session.async_payment_failed") &&
      object.metadata?.purpose === "funding_deposit"
    ) {
      const depositId = object.metadata.depositId?.trim() ?? "";
      const fundingId = object.metadata.fundingId?.trim() ?? "";
      if (!depositId || !fundingId || !object.id) {
        return NextResponse.json({ received: false, pending: true }, { status: 503 });
      }
      const deposit = await prisma.fundingDeposit.findUnique({ where: { id: depositId } });
      if (!deposit || deposit.fundingId !== fundingId) {
        return NextResponse.json({ error: "That deposit was not found. Nothing was changed." }, { status: 409 });
      }
      const funding = await prisma.collaborationFunding.findUnique({
        where: { id: fundingId },
        select: { routeSnapshotJson: true },
      });
      const holdingAccount = readRouteAccounts(funding?.routeSnapshotJson)?.holdingAccountId ?? "";
      const eventAccount = typeof event.account === "string" ? event.account : "";
      if (eventAccount && holdingAccount) {
        const attach = webhookAttachesToDeal({
          signatureValid: true,
          eventAccount,
          dealAccount: holdingAccount,
          eventFundingId: fundingId,
          dealFundingId: fundingId,
        });
        if (!attach.attach) return NextResponse.json({ received: true, parked: true });
      }
      const decision = fundingDepositEventDecision({
        eventType: event.type,
        paymentStatus: object.payment_status,
        amountTotal: typeof object.amount_total === "number" ? object.amount_total : null,
        currency: object.currency,
        sessionId: object.id,
        depositReference: deposit.reference,
        depositAmountCents: deposit.amountCents,
        depositCurrency: deposit.currency,
      });
      if (decision === "mismatch") {
        return NextResponse.json({ received: true, parked: true }, { status: 200 });
      }
      if (decision === "wait") {
        await noteWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, result: "funding_deposit_pending" });
        return NextResponse.json({ received: true, pending: true });
      }
      if (decision === "fail") {
        const failed = await failGatewayDeposit({ depositId, fundingId, checkoutSessionId: object.id });
        if (!failed.ok) return NextResponse.json({ error: failed.error }, { status: 409 });
        await noteWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, result: "funding_deposit_failed" });
        return NextResponse.json({ received: true, fundingDeposit: false });
      }
      const confirmed = await confirmGatewayDeposit({
        depositId,
        fundingId,
        checkoutSessionId: object.id,
        paymentStatus: object.payment_status,
        amountCents: typeof object.amount_total === "number" ? object.amount_total : null,
        currency: object.currency,
      });
      if (!confirmed.ok) {
        return NextResponse.json({ error: confirmed.error }, { status: 409 });
      }
      await noteWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, result: "funding_deposit" });
      return NextResponse.json({ received: true, fundingDeposit: true });
    }

    if (event.type === "checkout.session.completed" && object.metadata?.purpose === "peer_collaboration_fee") {
      const memberId = object.metadata.memberId?.trim() ?? "";
      if (!memberId || !object.id) return NextResponse.json({ received: false, pending: true }, { status: 503 });
      const { confirmPeerPayment } = await import("@/lib/peer-collaboration");
      const confirmed = await confirmPeerPayment({ memberId, gateway: "stripe", paymentRef: object.id });
      if (!confirmed.ok) return NextResponse.json({ error: confirmed.error }, { status: 409 });
      await noteWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, result: "peer_fee_paid" });
      return NextResponse.json({ received: true, peerFee: true });
    }

    if (
      (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") &&
      object.metadata?.purpose === "campaign_page_credit"
    ) {
      const { confirmCampaignCreditPayment } = await import("@/lib/campaign-pages/purchase");
      const confirmed = await confirmCampaignCreditPayment({
        checkoutSessionId: object.id ?? "",
        ownerKey: object.metadata.ownerKey?.trim() ?? "",
        userId: object.metadata.userId?.trim() ?? "",
        amountCents: object.amount_total ?? 0,
        taxCents: Number(object.metadata.taxCents ?? 0) || 0,
        extraCents: Number(object.metadata.extraCents ?? 0) || 0,
        feeCents: Number(object.metadata.feeCents ?? 0) || 0,
        currency: object.currency ?? "usd",
        paid: object.payment_status === "paid",
      });
      // An unpaid (delayed) payment waits for async_payment_succeeded; nothing to retry.
      if (!confirmed.ok && confirmed.pending) return NextResponse.json({ received: true, campaignCredit: "pending" });
      if (!confirmed.ok) return NextResponse.json({ error: confirmed.error }, { status: 409 });
      await rememberStripeCustomer(object.metadata.userId, customerIdOf(object));
      await noteWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, result: "campaign_page_credit" });
      return NextResponse.json({ received: true, campaignCredit: true });
    }

    if (
      (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") &&
      object.metadata?.purpose === "featured_placement"
    ) {
      const placementId = object.metadata.placementId?.trim() ?? "";
      if (!placementId || !object.id) return NextResponse.json({ received: false, pending: true }, { status: 503 });
      // A delayed payment waits for async_payment_succeeded.
      if (object.payment_status !== "paid") return NextResponse.json({ received: true, featured: "pending" });
      const { confirmFeaturedPayment } = await import("@/lib/featured-placement");
      const confirmed = await confirmFeaturedPayment({
        placementId,
        gateway: "stripe",
        paymentRef: object.id,
        amountCents: object.amount_total ?? 0,
        currency: object.currency ?? "usd",
      });
      // A refused payment is in the audit log for a refund; retrying would not change it.
      await noteWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, result: confirmed.ok ? "featured_placement" : "featured_refused" });
      return NextResponse.json({ received: true, featured: confirmed.ok });
    }

    if (event.type === "checkout.session.completed" && object.metadata?.purpose === "intro_fee") {
      const intentRef = object.metadata.intentRef?.trim() ?? "";
      if (!intentRef || !object.id) {
        return NextResponse.json({ received: false, pending: true }, { status: 503 });
      }
      const { applyIntroFeeFromWebhook } = await import("@/lib/managed-matching");
      const settled = await applyIntroFeeFromWebhook({ intentRef, paymentId: object.id, eventId: event.id });
      if (!settled.ok) return NextResponse.json({ error: settled.error }, { status: settled.status ?? 409 });
      await noteWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, result: "intro_fee_paid" });
      return NextResponse.json({ received: true, introFee: true });
    }

    if (event.type === "checkout.session.completed" && object.metadata?.purpose === "mentorship") {
      const requestId = object.metadata.requestId?.trim() ?? "";
      if (!requestId || !object.id) {
        return NextResponse.json({ received: false, pending: true }, { status: 503 });
      }
      const confirmed = await confirmMentorshipPayment({
        requestId,
        checkoutRef: object.id,
        provider: "stripe",
      });
      if (!confirmed.ok) {
        return NextResponse.json({ error: confirmed.error }, { status: 409 });
      }
      await rememberStripeCustomer(object.metadata.userId, customerIdOf(object));
      await noteWebhook({ provider: "stripe", eventId: event.id, eventType: event.type, result: "mentorship_paid" });
      return NextResponse.json({ received: true, mentorship: true });
    }

    if (event.type === "checkout.session.completed") {
      const localId = object.metadata?.localSessionId;
      const metaSku = object.metadata?.sku;
      if (!localId || !metaSku) {
        return NextResponse.json({ received: false, pending: true }, { status: 503 });
      }
      const local = await ensureStripeAttemptFromMetadata({
        localId,
        sku: metaSku,
        userId: object.metadata?.userId || undefined,
        creatorSlug: object.metadata?.creatorSlug || undefined,
        stripeSessionId: object.id,
        billingInterval: confirmedInterval(object) ?? undefined,
      });
      if (!local) {
        return NextResponse.json({ received: false, pending: true }, { status: 503 });
      }
      await applyPlanOnce({
        provider: "stripe",
        eventId: event.id,
        eventType: event.type,
        sku: local.sku,
        userId: local.userId || object.metadata?.userId,
        creatorSlug: object.metadata?.creatorSlug || local.creatorSlug,
        externalId: subscriptionId(object, event.type) || local.stripeSessionId || local.id,
        billingInterval: confirmedInterval(object),
        currentPeriodStart: periodStart(object),
        currentPeriodEnd: periodEnd(object),
        cancelAtPeriodEnd: scheduledEnd(object),
        providerStatus: object.status,
      });
      await rememberStripeCustomer(local.userId || object.metadata?.userId, customerIdOf(object));
      await completeCheckout(local.id, { creatorSlug: object.metadata?.creatorSlug || local.creatorSlug });
    } else {
      const externalId = subscriptionId(object, event.type);
      const state = externalId
        ? await prisma.subscriptionState.findUnique({
            where: { provider_externalId: { provider: "stripe", externalId } },
          })
        : null;
      // The plan follows the price Stripe charges: a plan change updates the price, so the price wins
      // over the sku saved in metadata at first checkout.
      const priceSku = event.type === "customer.subscription.updated" ? await skuForStripePrice(object.items?.data?.[0]?.price) : null;
      const sku = priceSku || object.metadata?.sku || state?.sku;
      if (!sku || !externalId) {
        return NextResponse.json({ received: false, pending: true }, { status: 503 });
      }
      await applyPlanOnce({
        provider: "stripe",
        eventId: event.id,
        eventType: event.type,
        sku,
        userId: object.metadata?.userId || state?.userId,
        creatorSlug: object.metadata?.creatorSlug || state?.creatorSlug,
        externalId,
        billingInterval: confirmedInterval(object),
        currentPeriodStart: periodStart(object),
        currentPeriodEnd: periodEnd(object),
        cancelAtPeriodEnd: scheduledEnd(object),
        providerStatus: object.status,
      });
    }
    await prisma.job
      .create({
        data: {
          kind: "provider_webhook",
          status: "succeeded",
          payload: { eventId: event.id, eventType: event.type },
        },
      })
      .catch(() => undefined);
    return NextResponse.json({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook apply failed";
    await prisma.job
      .create({
        data: {
          kind: "provider_webhook",
          status: "failed",
          lastError: message.slice(0, 500),
          attempts: 1,
          payload: { eventId: event.id, eventType: event.type },
        },
      })
      .catch(() => undefined);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
