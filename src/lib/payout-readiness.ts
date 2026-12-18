/**
 * Collab OS P5 — payout readiness & country activation corridors.
 */
import { prisma } from "@/lib/db";
import { storedPayoutMethodList } from "@/lib/corridor-checkout";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { quoteFx } from "@/lib/fx-share";
import { storedCurrencyCode } from "@/lib/money";
import { isConnectedAccountCollectionProvider } from "@/lib/provider-collection";
import { paymentRoutes, type GatewayReadiness } from "@/lib/providers";
import { countryCodeFromLocation } from "@/lib/contract-wizard";

export const PAYOUT_METHODS = ["local_bank", "usd_bank", "mpesa", "flutterwave_payout"] as const;
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];

export const PAYOUT_METHOD_LABELS: Record<PayoutMethod, string> = {
  local_bank: "Local bank",
  usd_bank: "USD bank",
  mpesa: "M-Pesa",
  flutterwave_payout: "Flutterwave payout",
};

function isPayoutMethod(value: string): value is PayoutMethod {
  return (PAYOUT_METHODS as readonly string[]).includes(value);
}

/**
 * Withdrawal methods allowed for a corridor's collection rail.
 * Stripe and connected-account collection rails use bank methods — not Flutterwave/M-Pesa brands.
 * Flutterwave/M-Pesa corridors keep local rails. Never invent a rail by country code.
 */
export function payoutMethodsCompatibleWithCollection(
  collectionProviderCode: string | null | undefined,
  payoutMethodsJson: unknown,
): PayoutMethod[] {
  const listed = storedPayoutMethodList(payoutMethodsJson).filter(isPayoutMethod);
  const collection = (collectionProviderCode ?? "").trim().toLowerCase();
  const railAllow: PayoutMethod[] | null =
    collection === "stripe" || isConnectedAccountCollectionProvider(collection)
      ? ["usd_bank", "local_bank"]
      : collection === "kora"
        ? ["local_bank", "mpesa"]
      : collection === "flutterwave"
        ? ["flutterwave_payout", "local_bank", "mpesa"]
        : collection === "mpesa"
          ? ["mpesa", "local_bank"]
          : null;
  if (!railAllow) return listed;
  const filtered = listed.filter((method) => railAllow.includes(method));
  // Corridor still lists a brand method that does not match collection (legacy seed) — use the rail defaults.
  return filtered.length > 0 ? filtered : railAllow;
}

/** First compatible payout method on the corridor for its collection rail. */
export function primaryMethodFromCorridor(
  payoutMethodsJson: unknown,
  collectionProviderCode?: string | null,
): PayoutMethod | null {
  const methods = payoutMethodsCompatibleWithCollection(collectionProviderCode, payoutMethodsJson);
  return methods[0] ?? null;
}

export type PayoutReadiness = {
  countryCode: string | null;
  corridorActive: boolean;
  gateway: GatewayReadiness | null;
  identityVerified: boolean;
  primaryMethod: string | null;
  primaryStatus: string | null;
  secondaryMethod: string | null;
  secondaryStatus: string | null;
  hasVerifiedMethod: boolean;
  /** A payout account or submitted method exists, even when the corridor is not globally ready. */
  accountOnFile: boolean;
  globalPayoutReady: boolean;
  blockers: string[];
  /** One of six customer-facing states, shared by home, hub, Earnings and the sidebar badge. */
  state: PayoutState;
};

export { payoutStateFrom, payoutStateView, type PayoutState, type PayoutStateView } from "@/lib/payout-state";
import type { PayoutState } from "@/lib/payout-state";
import { payoutStateFrom } from "@/lib/payout-state";

/** Exact fee/FX quote shown before payout confirmation (Collab OS §9.2). */
export type PayoutFeeFxQuote = {
  fundingCurrency: string;
  payoutCurrency: string;
  creatorGrossCents: number;
  platformFeeCents: number;
  creatorNetCents: number;
  payoutMinor: number;
  fxApplied: boolean;
  fxSource: "identity" | "admin" | null;
  minorPerUsd: number | null;
  summary: string;
};

export function buildPayoutFeeFxQuote(input: {
  creatorGrossCents: number;
  platformFeeCents: number;
  fundingCurrency: string;
  payoutCurrency: string;
  /** Admin FX: payout currency minor units per 1 USD (×100 style via quoteFx). */
  minorPerUsd?: number | null;
}): { ok: true; quote: PayoutFeeFxQuote } | { ok: false; error: string } {
  const fundingCurrency = input.fundingCurrency.trim().toUpperCase();
  const payoutCurrency = input.payoutCurrency.trim().toUpperCase();
  if (!Number.isInteger(input.creatorGrossCents) || input.creatorGrossCents < 0) {
    return { ok: false, error: "Creator gross must be a non-negative integer." };
  }
  if (!Number.isInteger(input.platformFeeCents) || input.platformFeeCents < 0) {
    return { ok: false, error: "Platform fee must be a non-negative integer." };
  }
  if (input.platformFeeCents > input.creatorGrossCents) {
    return { ok: false, error: "Platform fee cannot exceed creator gross." };
  }
  const creatorNetCents = input.creatorGrossCents - input.platformFeeCents;
  if (fundingCurrency === payoutCurrency) {
    return {
      ok: true,
      quote: {
        fundingCurrency,
        payoutCurrency,
        creatorGrossCents: input.creatorGrossCents,
        platformFeeCents: input.platformFeeCents,
        creatorNetCents,
        payoutMinor: creatorNetCents,
        fxApplied: false,
        fxSource: fundingCurrency === "USD" ? "identity" : null,
        minorPerUsd: fundingCurrency === "USD" ? 100 : null,
        summary: `Payout ${payoutCurrency} ${creatorNetCents} minor after ${input.platformFeeCents} fee (no FX).`,
      },
    };
  }
  // Convert net creator amount from funding currency → payout when funding is USD.
  if (fundingCurrency !== "USD") {
    return {
      ok: false,
      error: "Exact FX quote requires USD funding currency for this corridor preview.",
    };
  }
  const fx = quoteFx({
    usdCents: Math.max(creatorNetCents, 1),
    currency: payoutCurrency,
    minorPerUsd: input.minorPerUsd ?? null,
  });
  if (!fx.ok) return { ok: false, error: fx.error };
  const payoutMinor = creatorNetCents === 0 ? 0 : fx.convertedMinor;
  return {
    ok: true,
    quote: {
      fundingCurrency,
      payoutCurrency,
      creatorGrossCents: input.creatorGrossCents,
      platformFeeCents: input.platformFeeCents,
      creatorNetCents,
      payoutMinor,
      fxApplied: true,
      fxSource: fx.source === "admin" ? "admin" : "identity",
      minorPerUsd: fx.minorPerUsd,
      summary: `Payout ≈ ${payoutCurrency} ${payoutMinor} minor after ${input.platformFeeCents} fee (FX ${fx.source}).`,
    },
  };
}

/**
 * Corridors are created only from Admin → Country corridors.
 * Do not seed gateways or payout methods by country.
 */
export async function ensureCountryActivationCorridors() {
  return;
}

export async function listCountryActivationCorridors() {
  return prisma.countryActivationCorridor.findMany({ orderBy: { countryCode: "asc" } });
}

/** Currency for that country from the corridor catalog (ISO), not a baked payment route. */
export function payoutCurrencyForCountry(countryCode: string | null | undefined): string | null {
  const code = (countryCode ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return null;
  return storedCurrencyCode(corridorCountryByCode(code)?.currency);
}

/**
 * Currency stored on a new payout profile.
 * A saved corridor wins, then the catalog route, then the admin backup (USD when that backup is blank).
 */
export function payoutProfileCurrency(input: {
  countryCode: string | null | undefined;
  corridorCurrency?: string | null;
  fallbackCurrency?: string | null;
}): string {
  const code = (input.countryCode ?? "").trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(code)) {
    const corridor = storedCurrencyCode(input.corridorCurrency);
    if (corridor) return corridor;
    const route = payoutCurrencyForCountry(code);
    if (route) return route;
  }
  return storedCurrencyCode(input.fallbackCurrency) ?? "USD";
}

export async function loadPayoutFallbackCurrency(): Promise<string> {
  const settings = await prisma.marketplaceSettings.findUnique({ where: { id: "default" } });
  return storedCurrencyCode(settings?.payoutFallbackCurrency) ?? "USD";
}

export async function savePayoutFallbackCurrency(currency: string) {
  const code = storedCurrencyCode(currency);
  if (!code) throw new Error("Enter a three-letter backup currency.");
  await prisma.marketplaceSettings.upsert({
    where: { id: "default" },
    update: { payoutFallbackCurrency: code },
    create: { id: "default", payoutFallbackCurrency: code },
  });
  return code;
}

type InfluencerPayoutProfileRow = Awaited<
  ReturnType<typeof prisma.influencerPayoutProfile.findUnique>
>;

async function syncInfluencerPayoutProfileToCorridor(input: {
  profile: NonNullable<InfluencerPayoutProfileRow>;
  countryCode: string | null;
  corridor: {
    currency: string | null;
    payoutMethodsJson: unknown;
    collectionProviderCode?: string | null;
  } | null;
  fallbackCurrency: string;
}): Promise<NonNullable<InfluencerPayoutProfileRow>> {
  const allowed = payoutMethodsCompatibleWithCollection(
    input.corridor?.collectionProviderCode,
    input.corridor?.payoutMethodsJson,
  );
  const currency = payoutProfileCurrency({
    countryCode: input.countryCode,
    corridorCurrency: input.corridor?.currency,
    fallbackCurrency: input.fallbackCurrency,
  });
  const nextMethod =
    allowed.length > 0
      ? allowed.includes(input.profile.primaryMethod as PayoutMethod)
        ? (input.profile.primaryMethod as PayoutMethod)
        : allowed[0]!
      : null;
  const methodChanged = nextMethod != null && nextMethod !== input.profile.primaryMethod;
  const countryChanged = (input.profile.primaryCountryCode ?? null) !== (input.countryCode ?? null);
  const currencyChanged = (input.profile.primaryCurrency ?? null) !== currency;
  // Drop Flutterwave/M-Pesa (or any method) that does not match this corridor's collection rail.
  const clearStaleMethod =
    allowed.length > 0 && !allowed.includes(input.profile.primaryMethod as PayoutMethod);
  if (!methodChanged && !countryChanged && !currencyChanged && !clearStaleMethod) {
    return input.profile;
  }
  return prisma.influencerPayoutProfile.update({
    where: { creatorId: input.profile.creatorId },
    data: {
      ...(nextMethod
        ? {
            primaryMethod: nextMethod,
            primaryLabel: PAYOUT_METHOD_LABELS[nextMethod],
            ...(methodChanged || clearStaleMethod ? { primaryStatus: "UNVERIFIED" } : {}),
          }
        : {}),
      primaryCountryCode: input.countryCode,
      primaryCurrency: currency,
    },
  });
}

export async function ensureInfluencerPayoutProfile(input: {
  creatorId: string;
  locationCountry?: string | null;
}) {
  const countryCode = countryCodeFromLocation(input.locationCountry ?? null);
  const corridor = countryCode
    ? await prisma.countryActivationCorridor.findUnique({ where: { countryCode } })
    : null;
  const fallbackCurrency = await loadPayoutFallbackCurrency();
  const currency = payoutProfileCurrency({
    countryCode,
    corridorCurrency: corridor?.currency,
    fallbackCurrency,
  });
  const methodFromCorridor = primaryMethodFromCorridor(
    corridor?.payoutMethodsJson,
    corridor?.collectionProviderCode,
  );
  const existing = await prisma.influencerPayoutProfile.findUnique({
    where: { creatorId: input.creatorId },
  });
  if (existing) {
    return syncInfluencerPayoutProfileToCorridor({
      profile: existing,
      countryCode,
      corridor,
      fallbackCurrency,
    });
  }
  // No corridor methods yet — store a neutral placeholder until admin configures the corridor.
  const method = methodFromCorridor ?? "local_bank";
  return prisma.influencerPayoutProfile.create({
    data: {
      creatorId: input.creatorId,
      primaryMethod: method,
      primaryLabel: methodFromCorridor ? PAYOUT_METHOD_LABELS[method] : "Not configured on corridor",
      primaryStatus: "UNVERIFIED",
      primaryCountryCode: countryCode,
      primaryCurrency: currency,
      globalPayoutReady: false,
    },
  });
}

export async function setInfluencerPayoutMethodStatus(input: {
  creatorId: string;
  which: "primary" | "secondary";
  status: "UNVERIFIED" | "PENDING" | "VERIFIED" | "REJECTED";
}) {
  const profile = await prisma.influencerPayoutProfile.findUnique({ where: { creatorId: input.creatorId } });
  if (!profile) throw new Error("Payout profile not found");
  const data =
    input.which === "primary"
      ? { primaryStatus: input.status }
      : { secondaryStatus: input.status };
  const updated = await prisma.influencerPayoutProfile.update({
    where: { creatorId: input.creatorId },
    data,
  });
  return refreshGlobalPayoutReadyFlag(updated.creatorId);
}

export async function computePayoutReadiness(input: {
  creatorId: string;
  identityVerified: boolean;
  /** Identity documents submitted and under review. */
  identitySubmitted?: boolean;
  identityRejected?: boolean;
  locationCountry?: string | null;
}): Promise<PayoutReadiness> {
  await ensureCountryActivationCorridors();
  const countryCode = countryCodeFromLocation(input.locationCountry ?? null);
  const profile = await ensureInfluencerPayoutProfile({
    creatorId: input.creatorId,
    locationCountry: input.locationCountry,
  });
  const corridor = countryCode
    ? await prisma.countryActivationCorridor.findUnique({ where: { countryCode } })
    : null;
  const routes = await paymentRoutes().catch(() => [] as GatewayReadiness[]);
  const gateway = countryCode ? routes.find((row) => row.countryCode === countryCode) ?? null : null;

  const collection = (corridor?.collectionProviderCode ?? "").trim().toLowerCase();
  const { gatewayAccountReady, gatewayAccountId, hasAnyGatewayAccount, loadGatewayAccounts } = await import(
    "@/lib/payout-gateway-accounts"
  );
  const accounts = await loadGatewayAccounts(input.creatorId);
  // The country's gateway decides which account counts. A Stripe account must be verified by Stripe.
  const connectedAccountReady =
    collection === "stripe"
      ? gatewayAccountReady(accounts, "stripe")
      : isConnectedAccountCollectionProvider(collection)
        ? Boolean(gatewayAccountId(accounts, collection))
        : false;
  // Stripe / connected-account Global Payout Ready follows Connect — not a Flutterwave withdrawal brand.
  const hasVerifiedMethod =
    profile.primaryStatus === "VERIFIED" ||
    profile.secondaryStatus === "VERIFIED" ||
    connectedAccountReady;
  const submitted = profile.primaryStatus === "PENDING" || profile.secondaryStatus === "PENDING";
  const accountOnFile = Boolean(
    hasAnyGatewayAccount(accounts) ||
      hasVerifiedMethod ||
      submitted,
  );
  const blockers: string[] = [];
  if (!input.identityVerified) blockers.push("Influencer identity is not verified.");
  if (!countryCode) blockers.push("Influencer payout country is unknown.");
  if (countryCode) {
    const { moneyGateFor } = await import("@/lib/launch-countries");
    const gate = await moneyGateFor(countryCode);
    if (!gate.ok) blockers.push(gate.error.replace(" Nothing was charged.", ""));
  }
  if (countryCode && !corridor?.active) blockers.push("Country corridor is not activated.");
  if (countryCode && corridor?.active && !gateway?.ready) {
    blockers.push(`Payment route not ready (${gateway?.reason ?? "no_route"}).`);
  }
  if (!hasVerifiedMethod) {
    blockers.push(
      collection === "stripe" || isConnectedAccountCollectionProvider(collection)
        ? "Influencer payout account is not connected for this corridor."
        : "No verified payout method (primary or secondary).",
    );
  }

  const globalPayoutReady = blockers.length === 0;

  if (profile.globalPayoutReady !== globalPayoutReady) {
    await prisma.influencerPayoutProfile.update({
      where: { creatorId: input.creatorId },
      data: { globalPayoutReady },
    });
    if (globalPayoutReady) {
      const creator = await prisma.creator.findUnique({
        where: { id: input.creatorId },
        include: { user: { select: { email: true } } },
      });
      if (creator?.user?.email) {
        const { sendPayoutReady } = await import("@/lib/email-live");
        await sendPayoutReady({
          email: creator.user.email,
          countryName: countryCode || "your country",
        }).catch(() => undefined);
      }
    }
  }

  return {
    countryCode,
    corridorActive: Boolean(corridor?.active),
    gateway,
    identityVerified: input.identityVerified,
    primaryMethod: profile.primaryMethod,
    primaryStatus: profile.primaryStatus,
    secondaryMethod: profile.secondaryMethod,
    secondaryStatus: profile.secondaryStatus,
    hasVerifiedMethod,
    accountOnFile,
    globalPayoutReady,
    blockers,
    state: globalPayoutReady
      ? "ready"
      : payoutStateFrom({
          countryCode,
          corridorActive: Boolean(corridor?.active),
          routeReady: Boolean(gateway?.ready),
          identityVerified: input.identityVerified,
          identitySubmitted: input.identitySubmitted,
          identityRejected: input.identityRejected,
          primaryStatus: profile.primaryStatus,
          secondaryStatus: profile.secondaryStatus,
          accountOnFile,
          payoutVerified: hasVerifiedMethod,
        }),
  };
}

async function refreshGlobalPayoutReadyFlag(creatorId: string) {
  const creator = await prisma.creator.findUnique({ where: { id: creatorId } });
  if (!creator) throw new Error("Creator not found");
  return computePayoutReadiness({
    creatorId,
    identityVerified: creator.identityVerified === "VERIFIED",
    locationCountry: creator.locationCountry,
  });
}

/**
 * Influencer payout *onboarding* rail (Stripe Connect vs connected-account provider).
 * Driven by the active country corridor's collection route — not by global Connect readiness alone.
 * Plan checkout still uses Payment gateways / Stripe separately.
 */
export type PayoutOnboardingRail = "stripe" | "provider" | "none";

export type PayoutOnboardingChoice = {
  rail: PayoutOnboardingRail;
  countryCode: string | null;
  collectionProviderCode: string | null;
  showStripe: boolean;
  showProvider: boolean;
  reason: string;
  /** Member-facing empty-state when neither CTA should show. */
  emptyHint: string | null;
};

function choice(partial: Omit<PayoutOnboardingChoice, "emptyHint"> & { emptyHint?: string | null }): PayoutOnboardingChoice {
  return { emptyHint: null, ...partial };
}

export function choosePayoutOnboardingRail(input: {
  countryCode: string | null;
  corridorActive: boolean;
  collectionProviderCode: string | null | undefined;
  stripeConnectReady: boolean;
  providerReady: boolean;
  hasStripeConnectAccount: boolean;
  hasProviderAccount: boolean;
}): PayoutOnboardingChoice {
  const collection = (input.collectionProviderCode ?? "").trim().toLowerCase() || null;
  const countryCode = input.countryCode;

  if (!countryCode) {
    return choice({
      rail: "none",
      countryCode: null,
      collectionProviderCode: collection,
      showStripe: false,
      showProvider: false,
      reason: "Creator country is unknown.",
      emptyHint: "Add your country on your Influencer Card so we can open the right payout setup.",
    });
  }

  if (input.corridorActive && isConnectedAccountCollectionProvider(collection)) {
    const showProvider = input.providerReady || input.hasProviderAccount;
    return choice({
      rail: showProvider ? "provider" : "none",
      countryCode,
      collectionProviderCode: collection,
      showStripe: false,
      showProvider,
      reason: showProvider
        ? "Corridor collection route uses a connected-account provider."
        : "Corridor uses a connected-account provider, but those credentials are not ready.",
      emptyHint: showProvider
        ? null
        : "Your country corridor is ready, but the connected-account payment provider is not enabled yet. Ask an admin to enable it on Payment gateways (client id, API key, base URL, and Enabled).",
    });
  }

  if (input.corridorActive && collection === "kora") {
    // Kora pays a bank account or mobile money wallet saved on the Kora payout page.
    return choice({
      rail: "provider",
      countryCode,
      collectionProviderCode: collection,
      showStripe: false,
      showProvider: true,
      reason: "Corridor collection route is Kora.",
      emptyHint: null,
    });
  }

  if (input.corridorActive && collection === "stripe") {
    const showStripe = input.stripeConnectReady || input.hasStripeConnectAccount;
    return choice({
      rail: showStripe ? "stripe" : "none",
      countryCode,
      collectionProviderCode: collection,
      showStripe,
      showProvider: false,
      reason: showStripe
        ? "Corridor collection route is Stripe."
        : "Corridor is Stripe, but Stripe Connect is not ready.",
      emptyHint: showStripe
        ? null
        : "Your country corridor uses Stripe Connect, but Connect is not enabled yet. Ask an admin to finish Stripe Connect on Payment gateways.",
    });
  }

  if (input.corridorActive && (collection === "flutterwave" || collection === "mpesa")) {
    return choice({
      rail: "none",
      countryCode,
      collectionProviderCode: collection,
      showStripe: false,
      showProvider: false,
      reason: `Corridor collection route is ${collection}; connected-account setup is not used for this rail.`,
      emptyHint:
        "Your country corridor uses a local payout rail. Complete KYC and add a payout method when prompted — Stripe Connect is not used here.",
    });
  }

  // No corridor route: keep existing accounts reachable; otherwise prefer whichever rail is ready.
  if (input.hasProviderAccount && !input.hasStripeConnectAccount) {
    return choice({
      rail: "provider",
      countryCode,
      collectionProviderCode: collection,
      showStripe: false,
      showProvider: true,
      reason: "Existing connected-account payout profile.",
    });
  }
  if (input.hasStripeConnectAccount && !input.hasProviderAccount) {
    return choice({
      rail: "stripe",
      countryCode,
      collectionProviderCode: collection,
      showStripe: true,
      showProvider: false,
      reason: "Existing Stripe Connect account.",
    });
  }
  if (input.stripeConnectReady) {
    return choice({
      rail: "stripe",
      countryCode,
      collectionProviderCode: collection,
      showStripe: true,
      showProvider: false,
      reason: "No corridor rail; Stripe Connect is enabled.",
    });
  }
  if (input.providerReady) {
    return choice({
      rail: "provider",
      countryCode,
      collectionProviderCode: collection,
      showStripe: false,
      showProvider: true,
      reason: "No corridor rail; connected-account provider is enabled.",
    });
  }
  return choice({
    rail: "none",
    countryCode,
    collectionProviderCode: collection,
    showStripe: false,
    showProvider: false,
    reason: input.corridorActive
      ? "Corridor has no supported collection route for connected-account or Stripe onboarding."
      : "No active country corridor for this creator.",
    emptyHint: input.corridorActive
      ? "Payout onboarding opens here once your country corridor’s collection route is ready."
      : "Your country corridor is not active yet. Ask an admin to activate it on Country corridors.",
  });
}

export async function resolvePayoutOnboardingRail(input: {
  locationCountry?: string | null;
  /** Ignored: the payout country always follows the profile country. Kept for call compatibility. */
  fallbackCountryCode?: string | null;
  stripeConnectReady: boolean;
  providerReady: boolean;
  hasStripeConnectAccount: boolean;
  hasProviderAccount: boolean;
}): Promise<PayoutOnboardingChoice> {
  await ensureCountryActivationCorridors();
  // The payout country is the influencer's profile country. The stored payout-profile country is a
  // copy kept in step with it, never a second source.
  const countryCode = countryCodeFromLocation(input.locationCountry ?? null);
  const corridor = countryCode
    ? await prisma.countryActivationCorridor.findUnique({ where: { countryCode } })
    : null;
  // Payout setup opens only in a Live launch country.
  const { moneyGateFor } = await import("@/lib/launch-countries");
  const gate = await moneyGateFor(countryCode);
  if (!gate.ok) {
    return choice({
      rail: "none",
      countryCode,
      collectionProviderCode: corridor?.collectionProviderCode?.trim().toLowerCase() || null,
      showStripe: false,
      showProvider: false,
      reason: gate.error,
      emptyHint: gate.error.replace(" Nothing was charged.", " We'll email you when payouts open."),
    });
  }
  return choosePayoutOnboardingRail({
    countryCode,
    corridorActive: Boolean(corridor?.active),
    collectionProviderCode: corridor?.collectionProviderCode,
    stripeConnectReady: input.stripeConnectReady,
    providerReady: input.providerReady,
    hasStripeConnectAccount: input.hasStripeConnectAccount,
    hasProviderAccount: input.hasProviderAccount,
  });
}
