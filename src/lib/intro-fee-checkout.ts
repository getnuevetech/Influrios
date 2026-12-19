import { prisma } from "@/lib/db";
import { appOrigin } from "@/lib/creator-og";
import { workspacePayerCountry, workspacePayerEmail } from "@/lib/payer-country";

export type IntroFeeCheckout = { ok: true; paymentId: string; url?: string } | { ok: false; error: string };

/**
 * Opens the managed-introduction fee checkout on the gateway attached to the paying business's country
 * (Country routes): Stripe, Kora or Airwallex. The intro stays unpaid until that gateway's signed event arrives.
 */
export async function openIntroFeeCheckout(introId: string): Promise<IntroFeeCheckout> {
  const intro = await prisma.managedIntro.findUnique({ where: { id: introId } });
  if (!intro) return { ok: false, error: "Introduction not found." };
  if (!intro.feeIntentRef || intro.feeExpectedCents == null || intro.feeExpectedCents <= 0) {
    return { ok: false, error: "Request an intro fee quote before opening checkout. Nothing was charged." };
  }
  if (intro.status === "paid") return { ok: false, error: "This intro fee is already settled." };
  const { introFeeQuoteCurrency } = await import("@/lib/managed-matching");
  const currency = introFeeQuoteCurrency(intro.feeQuoteJson);
  if (!currency) return { ok: false, error: "This quote has no currency. Request a new intro fee quote. Nothing was charged." };

  const countryCode = await workspacePayerCountry(intro.businessId);
  if (!countryCode) {
    return { ok: false, error: "The business has no country on its profile, so no gateway can take this fee. Nothing was charged." };
  }
  const { recordBlockedPayment, resolveGatewayFor } = await import("@/lib/payment-gateway-resolver");
  const choice = await resolveGatewayFor({ countryCode, flow: "ONE_OFF" });
  if (!choice.ok) {
    await recordBlockedPayment({ countryCode, flow: "ONE_OFF", error: choice.error, reference: `intro_fee:${intro.id}` });
    return { ok: false, error: choice.error };
  }
  const { gatewayFamily } = await import("@/lib/payment-flows");
  const family = gatewayFamily(choice.code);
  const email = await workspacePayerEmail(intro.businessId);
  const title = `Influrios introduction fee (${intro.creatorSlug})`.slice(0, 250);
  const back = `${appOrigin()}/business?introFee=${encodeURIComponent(intro.id)}`;

  if (family === "stripe") {
    const { openStripeOneTimeCheckout, stripeCredentials } = await import("@/lib/stripe-admin");
    const creds = await stripeCredentials().catch(() => ({ ok: false as const }));
    if (!creds.ok) return { ok: false, error: "Stripe is not connected. Nothing was charged." };
    const opened = await openStripeOneTimeCheckout({
      secret: creds.secret,
      mode: creds.mode,
      amountCents: intro.feeExpectedCents,
      currency,
      name: title,
      successUrl: back,
      cancelUrl: back,
      customerEmail: email || undefined,
      metadata: { purpose: "intro_fee", introId: intro.id, intentRef: intro.feeIntentRef },
    });
    if (!opened.ok) return opened;
    return { ok: true, paymentId: opened.id, url: opened.url };
  }
  if (family === "kora") {
    if (!email) return { ok: false, error: "Kora needs the business owner's email. Nothing was charged." };
    const { openKoraCheckout } = await import("@/lib/providers/kora-checkout");
    const opened = await openKoraCheckout({
      purpose: "intro_fee",
      objectId: intro.id,
      amountCents: intro.feeExpectedCents,
      currency,
      countryCode,
      title,
      email,
      redirectUrl: back,
    });
    if (!opened.ok) return opened;
    return { ok: true, paymentId: opened.reference, url: opened.url };
  }
  if (family === "airwallex") {
    const { openAirwallexIntroFeeCheckout } = await import("@/lib/providers/airwallex-runtime");
    return openAirwallexIntroFeeCheckout(intro.id);
  }
  return { ok: false, error: `${choice.name} can't take an introduction fee yet. Nothing was charged.` };
}
