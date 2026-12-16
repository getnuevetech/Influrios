/**
 * Airwallex steps for paired collaborations: a one-off checkout for a member's share of the fees, and
 * moving collected fees and tax from the Collaboration account to Operations and Tax.
 */
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";

export async function openAirwallexPeerCheckout(input: { reference: string; amountCents: number; currency: string; title: string; successUrl: string; backUrl: string }) {
  const settings = await loadAirwallexConfig().catch(() => null);
  if (!settings) return null;
  const { airwallexToken, checkoutSessionBody, createAirwallexCheckoutSession } = await import("@/lib/providers/airwallex");
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  if (!login.ok) return login;
  const opened = await createAirwallexCheckoutSession({
    baseUrl: settings.baseUrl,
    token: login.token,
    body: checkoutSessionBody({
      holdingAccountId: settings.holdingAccountId,
      requestId: `${input.reference}_${Date.now().toString(36)}`.slice(0, 64),
      fundingId: input.reference,
      amountMinor: input.amountCents,
      currency: input.currency,
      title: input.title,
      successUrl: input.successUrl,
      backUrl: input.backUrl,
    }),
  });
  if (!opened.ok) return opened;
  return { ok: true as const, gateway: "airwallex", reference: input.reference, url: opened.url };
}

export async function moveAirwallexPeerFunds(input: {
  kind: "fee_transfer" | "tax_transfer";
  toRole: "OPERATIONS" | "TAX";
  destination: string;
  amountCents: number;
  currency: string;
  ref: string;
  key: string;
  reference: string;
}) {
  const { walletTransfer } = await import("@/lib/providers/airwallex-money");
  return walletTransfer({
    kind: input.kind,
    fromRole: "COLLABORATION",
    toRole: input.toRole,
    destination: input.destination,
    amountCents: input.amountCents,
    currency: input.currency,
    subscriptionRef: input.ref,
    key: input.key,
    reason: "transfer_to_own_account",
    reference: input.reference,
  });
}

/**
 * A one-off payment page for an order of ours (for example a featured placement, merchant order
 * `<prefix><id>`). Returns the checkout session id so the payment can be read back later.
 */
export async function openAirwallexOrderCheckout(input: {
  orderRef: string;
  metadata: Record<string, string>;
  amountCents: number;
  currency: string;
  title: string;
  successUrl: string;
  backUrl: string;
}) {
  const settings = await loadAirwallexConfig().catch(() => null);
  if (!settings) return { ok: false as const, error: "Airwallex is not connected. Nothing was charged." };
  const { airwallexToken, checkoutSessionBody, createAirwallexCheckoutSession, getAirwallexMainAccountId } = await import("@/lib/providers/airwallex");
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  if (!login.ok) return login;
  const session = { baseUrl: settings.baseUrl, token: login.token };
  const main = await getAirwallexMainAccountId(session);
  if (!main.ok) return main;
  const base = checkoutSessionBody({
    holdingAccountId: main.accountId,
    requestId: `${input.orderRef}_${Date.now().toString(36)}`.slice(0, 64),
    fundingId: input.orderRef,
    amountMinor: input.amountCents,
    currency: input.currency,
    title: input.title,
    successUrl: input.successUrl,
    backUrl: input.backUrl,
  });
  const created = await createAirwallexCheckoutSession({ ...session, body: { ...base, metadata: input.metadata } as unknown as typeof base });
  if (!created.ok) return created;
  return { ok: true as const, gateway: "airwallex", ref: created.sessionId, url: created.url };
}

/**
 * Read an order checkout back from Airwallex: paid or not, with the amount Airwallex holds. An authorised
 * but uncaptured payment is captured first. Safe to repeat.
 */
export async function readAirwallexOrderCheckout(input: { sessionId: string; amountCents: number; currency: string; captureKey: string }) {
  const settings = await loadAirwallexConfig().catch(() => null);
  if (!settings) return { ok: false as const, result: "not_connected" };
  const { airwallexToken, getAirwallexCheckoutSession, getAirwallexPaymentIntent, captureAirwallexPaymentIntent } = await import("@/lib/providers/airwallex");
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  if (!login.ok) return { ok: false as const, result: "not_connected" };
  const session = { baseUrl: settings.baseUrl, token: login.token };
  const page = await getAirwallexCheckoutSession({ ...session, sessionId: input.sessionId });
  if (!page.ok) return { ok: false as const, result: "unreadable" };
  if (!page.paymentIntentId) return { ok: true as const, paid: false as const };
  let intent = await getAirwallexPaymentIntent({ ...session, paymentIntentId: page.paymentIntentId });
  if (!intent.ok) return { ok: false as const, result: "unreadable" };
  if (intent.status === "REQUIRES_CAPTURE") {
    const captured = await captureAirwallexPaymentIntent({ ...session, paymentIntentId: intent.id, amountCents: input.amountCents, currency: input.currency, requestId: input.captureKey.slice(0, 64) });
    if (!captured.ok) return { ok: false as const, result: "capture_failed" };
    intent = await getAirwallexPaymentIntent({ ...session, paymentIntentId: intent.id });
    if (!intent.ok) return { ok: false as const, result: "unreadable" };
  }
  if (intent.status !== "SUCCEEDED") return { ok: true as const, paid: false as const };
  return { ok: true as const, paid: true as const, paymentId: intent.id, amountCents: intent.amountCents, currency: intent.currency || input.currency };
}

/** The order id in an Airwallex payment event (metadata key, or merchant order `<prefix><id>`), and whether it succeeded. */
export function airwallexOrderEvent(body: string, input: { prefix: string; metadataKey: string }) {
  let parsed: { name?: unknown; data?: { object?: Record<string, unknown> } };
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const object = parsed.data?.object ?? {};
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const order = String(object.merchant_order_id ?? "");
  const id = String(metadata[input.metadataKey] ?? (order.startsWith(input.prefix) ? order.slice(input.prefix.length) : ""));
  const name = String(parsed.name ?? "");
  if (!id || !name.startsWith("payment_intent.")) return null;
  return { id, succeeded: name === "payment_intent.succeeded" };
}
