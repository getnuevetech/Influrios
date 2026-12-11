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
