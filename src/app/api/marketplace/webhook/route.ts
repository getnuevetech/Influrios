import { NextRequest, NextResponse } from "next/server";
import { verifyMarketplaceSignature } from "@/lib/ledger";
import { applyIntroFeeFromWebhook } from "@/lib/managed-matching";
import { applyAirwallexMentorshipWebhook } from "@/lib/mentorship";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";
import {
  parseAirwallexIntroFeeWebhook,
  verifyAirwallexWebhook,
} from "@/lib/providers/airwallex";
import { applyMarketplaceEvent, marketplaceWebhookSecret } from "@/lib/marketplace-ledger";
import { createMarketplaceSignedWebhookAdapter } from "@/lib/payment-provider-adapter";
import { applyRegionalCharge, gatewayWebhookSecret, readRegionalWebhook } from "@/lib/providers/regional-charge";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const adapter = createMarketplaceSignedWebhookAdapter({
  verifySignature: verifyMarketplaceSignature,
});

/**
 * Provider confirmation for a prefund or payout. A missing signature or a
 * provider that is not ready does not move the ledger.
 * Routed through PaymentProviderAdapter (Collab OS P4) so domain rules stay provider-agnostic.
 */
async function regionalResponse(provider: "flutterwave" | "mpesa", body: string, signature: string | null) {
  const ready = await gatewayWebhookSecret(provider).catch(() => ({ error: "not_ready" as const }));
  if ("error" in ready) {
    return NextResponse.json({ error: "Marketplace provider is not ready." }, { status: 503 });
  }
  const read = readRegionalWebhook(provider, body, signature, ready.secret);
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
  const result = await applyRegionalCharge(read.charge);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

export async function POST(request: NextRequest) {
  const body = await request.text();
  const headerProvider = request.headers.get("x-influrios-provider")?.trim().toLowerCase() ?? "";
  const koraSignature = request.headers.get("x-korapay-signature");
  if (koraSignature || headerProvider === "kora") {
    // Kora signs only the data object with the secret key; see providers/kora.ts.
    const { handleKoraWebhook } = await import("@/lib/providers/kora-events");
    const outcome = await handleKoraWebhook({ body, signature: koraSignature });
    return NextResponse.json(outcome.json, { status: outcome.status });
  }
  const verifHash = request.headers.get("verif-hash");
  const mpesaSig = request.headers.get("x-mpesa-signature");
  if (verifHash || headerProvider === "flutterwave") {
    return regionalResponse("flutterwave", body, verifHash || request.headers.get("x-influrios-signature"));
  }
  if (mpesaSig || headerProvider === "mpesa") {
    return regionalResponse("mpesa", body, mpesaSig || request.headers.get("x-influrios-signature"));
  }
  const nativeSignature = request.headers.get("x-signature");
  const nativeTimestamp = request.headers.get("x-timestamp");
  const airwallexSig = request.headers.get("x-airwallex-signature");
  if (nativeSignature || nativeTimestamp || airwallexSig || headerProvider === "airwallex") {
    const signature = nativeSignature || airwallexSig || request.headers.get("x-influrios-signature");
    const mentorship = await applyAirwallexMentorshipWebhook(body, signature, nativeTimestamp);
    if (!mentorship.fallThrough) {
      return NextResponse.json(mentorship.ok ? mentorship : { error: mentorship.error }, {
        status: mentorship.ok ? 200 : mentorship.status,
      });
    }
    const settings = await loadAirwallexConfig().catch(() => null);
    if (!settings?.webhookSecret) {
      return NextResponse.json({ error: "Airwallex is not ready." }, { status: 503 });
    }
    // Only Airwallex's own signature counts: HMAC of x-timestamp + body, recent. A body-only signature is refused.
    const checked = verifyAirwallexWebhook({
      body,
      signature,
      timestamp: nativeTimestamp,
      secret: settings.webhookSecret,
    });
    if (!checked.ok) {
      return NextResponse.json({ error: "Signature did not match." }, { status: 401 });
    }
    // A correctly signed event proves the webhook works, even a test event Influrios has nothing to do with.
    await recordAirwallexEventArrived(body);
    const introEvent = parseAirwallexIntroFeeWebhook(body);
    if (introEvent.ok) {
      if (!introEvent.paid) return NextResponse.json({ ok: true, paid: false });
      const settled = await applyIntroFeeFromWebhook({
        intentRef: introEvent.intentRef,
        paymentId: introEvent.paymentId,
        eventId: introEvent.eventId,
      });
      if (!settled.ok) return NextResponse.json({ error: settled.error }, { status: settled.status });
      return NextResponse.json({ ok: true, paid: true, duplicate: settled.duplicate });
    }
    if (introEvent.error !== "not_intro_fee") {
      return NextResponse.json({ error: introEvent.error }, { status: 400 });
    }
    // Refunds: the ledger moves when Airwallex accepts the refund; the tax share goes back to the Collaboration account.
    const { applyAirwallexRefundEvent } = await import("@/lib/providers/airwallex-money");
    const refund = await applyAirwallexRefundEvent(body);
    if (refund.handled) return NextResponse.json({ ok: true, result: refund.result });
    // Featured placement checkouts (merchant order feat_<id>): booked once the payment is read back from Airwallex.
    const { applyGatewayFeaturedEvent } = await import("@/lib/featured-placement");
    const featured = await applyGatewayFeaturedEvent(body);
    if (featured.handled) return NextResponse.json({ ok: true, result: featured.result });
    // Extra campaign page checkouts (merchant order camp_<id>): turned on once read back from the gateway.
    const { applyGatewayCampaignCreditEvent } = await import("@/lib/campaign-pages/purchase");
    const campaignCredit = await applyGatewayCampaignCreditEvent(body);
    if (campaignCredit.handled) return NextResponse.json({ ok: true, result: campaignCredit.result });
    // Subscriptions: pay-link payments, Airwallex subscription changes and paid invoices.
    const { applyAirwallexSubscriptionEvent } = await import("@/lib/providers/airwallex-subscriptions");
    const subscription = await applyAirwallexSubscriptionEvent(body);
    if (subscription.handled) return NextResponse.json({ ok: true, result: subscription.result });
    // Payouts and wallet transfers settle (or fail) the money movements they belong to.
    const { applyAirwallexMovementEvent, applyAirwallexPayment } = await import("@/lib/providers/airwallex-money");
    const movement = await applyAirwallexMovementEvent(body);
    if (movement.handled) return NextResponse.json({ ok: true, result: movement.result });
    // A deal payment on the hosted page: checked against the open deposit, then held.
    const payment = await applyAirwallexPayment(body);
    if (payment.handled) return NextResponse.json({ ok: true, result: payment.result });
    return NextResponse.json({ ok: true, ignored: true });
  }
  const parsed = adapter.parseWebhook(body, headerProvider);
  if ("error" in parsed) {
    const status = parsed.error === "Invalid JSON." ? 400 : 400;
    return NextResponse.json({ error: parsed.error }, { status });
  }
  const ready = await marketplaceWebhookSecret(parsed.provider).catch(() => ({ error: "not_ready" as const }));
  if ("error" in ready) {
    const missing = ready.error === "missing";
    return NextResponse.json(
      { error: missing ? "Unknown marketplace provider." : "Marketplace provider is not ready." },
      { status: missing ? 404 : 503 },
    );
  }
  const signature = request.headers.get("x-influrios-signature");
  if (!adapter.verifyWebhook(body, signature, ready.secret, request.headers.get("x-timestamp"))) {
    return NextResponse.json({ error: "Signature did not match." }, { status: 401 });
  }
  const result = await applyMarketplaceEvent({
    provider: ready.code,
    eventId: parsed.eventId,
    eventType: parsed.eventType,
    fundingId: parsed.fundingId,
    amountCents: parsed.amountCents,
    milestoneId: parsed.milestoneId,
  });
  return NextResponse.json(result);
}

/** Note a verified Airwallex event (shown as "Last webhook" and in the go-live checks), whatever it is about. */
async function recordAirwallexEventArrived(body: string) {
  let eventId = "";
  let eventType = "";
  try {
    const parsed = JSON.parse(body) as { id?: unknown; name?: unknown; type?: unknown };
    eventId = typeof parsed.id === "string" ? parsed.id : "";
    eventType = typeof parsed.name === "string" ? parsed.name : typeof parsed.type === "string" ? parsed.type : "";
  } catch {
    /* the handlers below answer for unreadable bodies */
  }
  const { prisma } = await import("@/lib/db");
  await prisma.processedWebhook
    .upsert({
      where: { provider_eventId: { provider: "airwallex:received", eventId: (eventId || `t${Date.now()}`).slice(0, 190) } },
      create: { provider: "airwallex:received", eventId: (eventId || `t${Date.now()}`).slice(0, 190), eventType: eventType.slice(0, 120), result: "received" },
      update: {},
    })
    .catch(() => undefined);
  const { markGatewayWebhook } = await import("@/lib/providers/regional-charge");
  await markGatewayWebhook("airwallex").catch(() => undefined);
}
