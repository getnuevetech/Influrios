import { corridorCountryByCode } from "@/lib/corridor-countries";
import { prisma } from "@/lib/db";
import { aiCapabilitiesText, parseAiCapabilities, type AiCapability } from "@/lib/ai-takeover";
import { decryptSecret, encryptSecret, secretStatus } from "@/lib/provider-secrets";
import { AIRWALLEX_IDENTITY_COUNTRIES } from "@/lib/providers/airwallex";
import { KORA_IDENTITY_COUNTRIES } from "@/lib/providers/kora";
import { classifyStripeKey } from "@/lib/stripe-admin";
import { gatewayAccountId, gatewayNeedsInfluencerAccount, type GatewayAccountRow } from "@/lib/payout-gateway-accounts";

export const AI_FUNCTIONS = [
  {
    key: "profile_topic_classification",
    label: "Profile topic classification",
    description: "Suggest specialties from a profile. Nothing is published until a person confirms the suggestion.",
    fallback: "Taxonomy keyword match",
    needs: "text",
    usedBy: "Influencer profile editor: suggested specialties",
  },
  {
    key: "collaboration_match_explanation",
    label: "Collaboration match explanation",
    description: "Write why two influencers would work well together. Used in the influencer pairing catalog and the notices both influencers receive.",
    fallback: "Rules-based match explanation",
    needs: "text",
    usedBy: "Influencer Pairings: the reason shown to both influencers",
  },
  {
    key: "collaboration_opportunity_report",
    label: "Collaboration opportunity report",
    description: "For a suggested group of 2–3 influencers: the benefits for each member, content ideas, the industries and brands that would hire them, the business and earning opportunities, and the reasons to collaborate. Audience and earning figures always come from the profiles.",
    fallback: "Rules-based opportunity report",
    needs: "text",
    usedBy: "Influencer Pairings: the report every member sees",
  },
  {
    key: "business_creator_match",
    label: "Business creator match",
    description: "Rank creators for a business brief. Not connected to a page yet; search uses the platform fit rule.",
    fallback: "Platform fit rule",
    needs: "text",
    usedBy: "",
  },
  {
    key: "profile_draft_extraction",
    label: "Profile draft extraction",
    description: "Draft a profile from a public handle. Not connected to a page yet; profiles are filled in by hand.",
    fallback: "Manual admin entry",
    needs: "text",
    usedBy: "",
  },
  {
    key: "campaign_page_moderation",
    label: "Campaign page moderation",
    description: "First check of every Campaign Page: OpenAI's free moderation endpoint reads the copy and the image for harmful content. Choose an OpenAI provider (model omni-moderation-latest).",
    fallback: "Skipped; the page goes on to the AI review",
    needs: "text",
    usedBy: "Campaign Pages: review before a page goes public",
  },
  {
    key: "campaign_page_review",
    label: "Campaign page review",
    description: "Second check of every Campaign Page: an AI that can read images looks for misleading claims, invented prices, impersonation, copy that doesn't match the image, and topics a person must check.",
    fallback: "Manual review queue",
    needs: "vision",
    usedBy: "Campaign Pages: review before a page goes public",
  },
  {
    key: "campaign_page_copy",
    label: "Campaign page copy",
    description: "Draft a campaign page's headline, description, details and button label from the owner's brief. It never adds prices, discounts or guarantees the owner did not write. \"Try another version\" uses the secondary AI.",
    fallback: "The owner writes the copy",
    needs: "text",
    usedBy: "Campaign Pages editor: Draft copy and image",
  },
  {
    key: "campaign_page_image",
    label: "Campaign page image",
    description: "Make one landscape hero image (medium quality, about $0.05 on OpenAI) from the owner's brief. Choose a provider that can make images, for example OpenAI with gpt-image-1. Regenerate uses the secondary AI.",
    fallback: "The owner uploads an image",
    needs: "image",
    usedBy: "Campaign Pages editor: AI-generated image",
  },
  {
    key: "landing_page_copy",
    label: "Landing page words",
    description: "Draft the words of a marketing landing page an admin makes in Marketing > Landing pages (intro, steps, examples, form, search title) from the admin's note about its audience. Until it has its own AI, it uses the Campaign page copy AI.",
    fallback: "The admin writes the words",
    needs: "text",
    usedBy: "Marketing > Landing pages: Draft with AI",
  },
  {
    key: "landing_page_image",
    label: "Landing page photos",
    description: "Make the hero and example photos of an admin-made landing page (one landscape image each, medium quality). Choose a provider that can make images, for example OpenAI with gpt-image-1. Until it has its own AI, it uses the Campaign page image AI.",
    fallback: "The admin uploads photos",
    needs: "image",
    usedBy: "Marketing > Landing pages: AI photos",
  },
] as const;

export type AiFunctionKey = (typeof AI_FUNCTIONS)[number]["key"];

/**
 * Hosts a live AI call may reach. Each speaks the OpenAI chat format, except Anthropic, which has its own.
 * The list keeps saved secrets from being sent anywhere else.
 */
export const AI_CALL_HOSTS = [
  "api.openai.com",
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
  "api.mistral.ai",
  "api.x.ai",
  "api.deepseek.com",
  "openrouter.ai",
] as const;

export const AI_HOST_EXAMPLES: ReadonlyArray<{ name: string; baseUrl: string }> = [
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { name: "Anthropic", baseUrl: "https://api.anthropic.com" },
  { name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { name: "Mistral", baseUrl: "https://api.mistral.ai/v1" },
  { name: "xAI", baseUrl: "https://api.x.ai/v1" },
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com" },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
];

/**
 * @deprecated Geographic labels only — never assign a payment gateway from this list.
 * Prefer corridorCountryByCode / Admin → Payment gateways country routes.
 */
export const DEFAULT_PAYMENT_ROUTES: { countryCode: string; name: string; currency: string }[] = [
  { countryCode: "US", name: "United States", currency: "USD" },
  { countryCode: "GB", name: "United Kingdom", currency: "GBP" },
  { countryCode: "CA", name: "Canada", currency: "CAD" },
  { countryCode: "DE", name: "Germany", currency: "EUR" },
  { countryCode: "FR", name: "France", currency: "EUR" },
  { countryCode: "NL", name: "Netherlands", currency: "EUR" },
  { countryCode: "AU", name: "Australia", currency: "AUD" },
  { countryCode: "AE", name: "United Arab Emirates", currency: "AED" },
  { countryCode: "NG", name: "Nigeria", currency: "NGN" },
  { countryCode: "GH", name: "Ghana", currency: "GHS" },
  { countryCode: "KE", name: "Kenya", currency: "KES" },
  { countryCode: "ZA", name: "South Africa", currency: "ZAR" },
  { countryCode: "UG", name: "Uganda", currency: "UGX" },
  { countryCode: "RW", name: "Rwanda", currency: "RWF" },
  { countryCode: "TZ", name: "Tanzania", currency: "TZS" },
  { countryCode: "CM", name: "Cameroon", currency: "XAF" },
];

export type GatewayReadiness = {
  countryCode: string;
  providerCode: string | null;
  providerName: string | null;
  enabled: boolean;
  hasSecret: boolean;
  ready: boolean;
  reason: "ready" | "no_route" | "inactive" | "disabled" | "missing_secret";
  /** When the country route gateway is not ready, the admin default/backup may serve instead. */
  backupProviderCode?: string | null;
  backupProviderName?: string | null;
  usingBackup?: boolean;
};

export type GatewayRemovalImpact = {
  providerId: string;
  providerCode: string;
  providerName: string;
  isDefaultBackup: boolean;
  countries: { countryCode: string; countryName: string }[];
  blocked: boolean;
  blockers: string[];
};

export type ProviderExtra = {
  model?: string;
  /** AI providers: what the provider can do, as a comma list (text, vision, image). */
  capabilities?: string;
  isDefaultBackup?: boolean;
  lastWebhookAt?: string;
  holdingAccountId?: string;
  operationsAccountId?: string;
  hostedFlowTemplate?: string;
  /** Airwallex: the Influrios legal entity id, for further accounts (Subscription, Tax, Operations). */
  legalEntityId?: string;
  /** Airwallex: industry category code sent when an influencer's ledger account is opened. */
  industryCategoryCode?: string;
  /** Airwallex: "on" once the hosted identity check is set up and tested; until then KYC is document upload. */
  identityCheckOn?: string;
  /** How subscriptions renew on this gateway: "gateway" (its own subscription service) or "pay_link". */
  subscriptionMode?: string;
  /** Kora: split rule reference (set up on the Kora dashboard) applied to plan payments. */
  splitSubscription?: string;
  /** Kora: split rule reference applied to one-off fees (featured, mentorship, paired-collaboration fees). */
  splitOneOff?: string;
  integrationKey?: string;
  userId?: string;
  oauthBaseUrl?: string;
};

function extraString(raw: Record<string, unknown>, key: string) {
  return typeof raw[key] === "string" && raw[key].trim() ? raw[key].trim() : undefined;
}

export function readProviderExtra(extraJson: unknown): ProviderExtra {
  if (!extraJson || typeof extraJson !== "object" || Array.isArray(extraJson)) return {};
  const raw = extraJson as Record<string, unknown>;
  return {
    model: extraString(raw, "model"),
    capabilities: extraString(raw, "capabilities"),
    isDefaultBackup: raw.isDefaultBackup === true ? true : undefined,
    lastWebhookAt: extraString(raw, "lastWebhookAt"),
    holdingAccountId: extraString(raw, "holdingAccountId"),
    operationsAccountId: extraString(raw, "operationsAccountId"),
    hostedFlowTemplate: extraString(raw, "hostedFlowTemplate"),
    legalEntityId: extraString(raw, "legalEntityId"),
    industryCategoryCode: extraString(raw, "industryCategoryCode"),
    identityCheckOn: extraString(raw, "identityCheckOn"),
    subscriptionMode: extraString(raw, "subscriptionMode"),
    splitSubscription: extraString(raw, "splitSubscription"),
    splitOneOff: extraString(raw, "splitOneOff"),
    integrationKey: extraString(raw, "integrationKey"),
    userId: extraString(raw, "userId"),
    oauthBaseUrl: extraString(raw, "oauthBaseUrl"),
  };
}

function putExtraString(next: ProviderExtra, key: keyof ProviderExtra, value: string | undefined) {
  if (value === undefined) return;
  const trimmed = value.trim();
  if (trimmed) (next as Record<string, unknown>)[key] = trimmed;
  else delete (next as Record<string, unknown>)[key];
}

/** Keep stored extra fields when a later save only patches one of them. */
export function mergeProviderExtra(existing: unknown, patch: Partial<ProviderExtra>): ProviderExtra | undefined {
  const next: ProviderExtra = { ...readProviderExtra(existing) };
  if (patch.model !== undefined) putExtraString(next, "model", patch.model);
  if (patch.capabilities !== undefined) putExtraString(next, "capabilities", patch.capabilities);
  if (patch.isDefaultBackup !== undefined) {
    if (patch.isDefaultBackup) next.isDefaultBackup = true;
    else delete next.isDefaultBackup;
  }
  if (patch.lastWebhookAt !== undefined) putExtraString(next, "lastWebhookAt", patch.lastWebhookAt);
  if (patch.holdingAccountId !== undefined) putExtraString(next, "holdingAccountId", patch.holdingAccountId);
  if (patch.operationsAccountId !== undefined) putExtraString(next, "operationsAccountId", patch.operationsAccountId);
  if (patch.hostedFlowTemplate !== undefined) putExtraString(next, "hostedFlowTemplate", patch.hostedFlowTemplate);
  if (patch.legalEntityId !== undefined) putExtraString(next, "legalEntityId", patch.legalEntityId);
  if (patch.industryCategoryCode !== undefined) putExtraString(next, "industryCategoryCode", patch.industryCategoryCode);
  if (patch.identityCheckOn !== undefined) putExtraString(next, "identityCheckOn", patch.identityCheckOn);
  if (patch.subscriptionMode !== undefined) putExtraString(next, "subscriptionMode", patch.subscriptionMode);
  if (patch.splitSubscription !== undefined) putExtraString(next, "splitSubscription", patch.splitSubscription);
  if (patch.splitOneOff !== undefined) putExtraString(next, "splitOneOff", patch.splitOneOff);
  if (patch.integrationKey !== undefined) putExtraString(next, "integrationKey", patch.integrationKey);
  if (patch.userId !== undefined) putExtraString(next, "userId", patch.userId);
  if (patch.oauthBaseUrl !== undefined) putExtraString(next, "oauthBaseUrl", patch.oauthBaseUrl);
  if (
    !next.model &&
    !next.capabilities &&
    !next.isDefaultBackup &&
    !next.lastWebhookAt &&
    !next.holdingAccountId &&
    !next.operationsAccountId &&
    !next.hostedFlowTemplate &&
    !next.legalEntityId &&
    !next.industryCategoryCode &&
    !next.identityCheckOn &&
    !next.subscriptionMode &&
    !next.splitSubscription &&
    !next.splitOneOff &&
    !next.integrationKey &&
    !next.userId &&
    !next.oauthBaseUrl
  ) {
    return undefined;
  }
  return next;
}

export function assessGateway(input: {
  countryCode: string;
  providerCode?: string | null;
  providerName?: string | null;
  routeActive?: boolean;
  providerEnabled?: boolean;
  hasSecret?: boolean;
}): GatewayReadiness {
  const countryCode = input.countryCode.trim().toUpperCase();
  if (!input.providerCode || input.routeActive === false) {
    return {
      countryCode,
      providerCode: input.providerCode ?? null,
      providerName: input.providerName ?? null,
      enabled: false,
      hasSecret: false,
      ready: false,
      reason: input.providerCode && input.routeActive === false ? "inactive" : "no_route",
    };
  }
  if (!input.providerEnabled) {
    return {
      countryCode,
      providerCode: input.providerCode,
      providerName: input.providerName ?? input.providerCode,
      enabled: false,
      hasSecret: Boolean(input.hasSecret),
      ready: false,
      reason: "disabled",
    };
  }
  if (!input.hasSecret) {
    return {
      countryCode,
      providerCode: input.providerCode,
      providerName: input.providerName ?? input.providerCode,
      enabled: true,
      hasSecret: false,
      ready: false,
      reason: "missing_secret",
    };
  }
  return {
    countryCode,
    providerCode: input.providerCode,
    providerName: input.providerName ?? input.providerCode,
    enabled: true,
    hasSecret: true,
    ready: true,
    reason: "ready",
  };
}

export type AiRouteDecision = { mode: "fallback"; functionKey: string } | { mode: "provider"; functionKey: string; providerCode: string };

export function routeAiFunction(input: {
  functionKey: string;
  providerCode?: string | null;
  providerEnabled?: boolean;
  hasSecret?: boolean;
  routeEnabled?: boolean;
}): AiRouteDecision {
  if (!input.providerCode || input.routeEnabled === false || !input.providerEnabled || !input.hasSecret) {
    return { mode: "fallback", functionKey: input.functionKey };
  }
  return { mode: "provider", functionKey: input.functionKey, providerCode: input.providerCode };
}

export function aiEndpointAllowed(baseUrl: string | null | undefined): boolean {
  if (!baseUrl) return false;
  try {
    const url = new URL(baseUrl);
    return url.protocol === "https:" && (AI_CALL_HOSTS as readonly string[]).includes(url.hostname);
  } catch {
    return false;
  }
}

export function providerCode(value: string): string | null {
  const code = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return code || null;
}

export function signingEndpointAllowed(baseUrl: string | null | undefined) {
  if (!baseUrl) return false;
  try {
    const url = new URL(baseUrl);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Countries where Stripe onboards individuals to Connect accounts and verifies their identity.
 * Source: Stripe Connect supported countries for Express accounts, December 2026.
 */
const STRIPE_IDENTITY_COUNTRIES = [
  "AE", "AT", "AU", "BE", "BG", "BR", "CA", "CH", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GB", "GI", "GR", "HK",
  "HR", "HU", "IE", "IT", "JP", "LI", "LT", "LU", "LV", "MT", "MX", "MY", "NL", "NO", "NZ", "PL", "PT", "RO", "SE", "SG",
  "SI", "SK", "TH", "US",
] as const;

export type GatewayKycCoverage = {
  name: string;
  /** Countries where the gateway runs a full identity check. */
  countries: readonly string[];
  /** Influrios can open and read that check today. A gateway that offers KYC but is not connected falls back to document upload. */
  connected: boolean;
};

/** Which gateways verify identity, where, and whether Influrios is connected to that check. Unknown gateways offer none. */
export function gatewayKycCoverage(code: string | null | undefined): GatewayKycCoverage | null {
  const gateway = (code ?? "").trim().toLowerCase();
  if (gateway === "stripe") return { name: "Stripe", countries: STRIPE_IDENTITY_COUNTRIES, connected: true };
  if (gateway === "airwallex") {
    // Connected in the Airwallex accounts and KYC phase; until then these countries use document upload.
    return { name: "Airwallex", countries: AIRWALLEX_IDENTITY_COUNTRIES, connected: false };
  }
  // Kora Identity needs Kora's approval, so it counts only once admin switches it on.
  if (gateway === "kora") return { name: "Kora", countries: KORA_IDENTITY_COUNTRIES, connected: false };
  return null;
}

/** Read gateway payout accounts still in review (Stripe has its own refresh in the sweep). */
export async function refreshPendingGatewayAccounts() {
  const { refreshPendingAirwallexAccounts } = await import("@/lib/providers/airwallex-onboarding");
  return refreshPendingAirwallexAccounts();
}

/** Gateways whose identity check an admin switched on and fully set up (beyond the built-in connected flag). */
export async function connectedIdentityGateways(): Promise<string[]> {
  const { loadAirwallexConfig } = await import("@/lib/providers/airwallex-config");
  const airwallex = await loadAirwallexConfig().catch(() => null);
  const { loadKoraConfig } = await import("@/lib/providers/kora-config");
  const kora = await loadKoraConfig().catch(() => null);
  return [
    ...(airwallex?.identityCheckOn && airwallex.hostedFlowTemplate ? ["airwallex"] : []),
    ...(kora?.identityCheckOn ? ["kora"] : []),
  ];
}

/**
 * Why collection payout is not ready for this influencer.
 * Distinguishes a missing country route from a missing creator connected account —
 * the contract wizard previously labeled both as "No ready payment route".
 */
export function collectionPayoutBlocker(input: {
  providerCode?: string | null;
  providerName?: string | null;
  routeReady: boolean;
  /** The influencer's gateway accounts. The route's gateway decides which one is needed. */
  accounts?: readonly GatewayAccountRow[] | null;
  /** Why the route is not ready, when the caller knows. */
  routeBlocker?: string | null;
}): string | null {
  const code = (input.providerCode ?? "").trim().toLowerCase();
  const label = (input.providerName ?? input.providerCode ?? "payment provider").trim() || "payment provider";
  if (!input.routeReady) {
    return input.routeBlocker || "No ready payment route for the influencer country.";
  }
  if (gatewayNeedsInfluencerAccount(code) && !gatewayAccountId(input.accounts, code)) {
    return code === "stripe"
      ? "Influencer has not connected Stripe for payouts."
      : `Influencer has not connected their ${label} payout account.`;
  }
  return null;
}

/** The route's gateway has the influencer account it pays into (or needs none). */
export function collectionPayoutReady(input: {
  providerCode?: string | null;
  providerName?: string | null;
  routeReady: boolean;
  accounts?: readonly GatewayAccountRow[] | null;
  routeBlocker?: string | null;
}) {
  return collectionPayoutBlocker(input) === null;
}

export function signingCanQueue(input: {
  enabled: boolean;
  hasSecret: boolean;
  collaborationStatus: string;
  /** When native/influrios, no API secret is required. */
  providerCode?: string;
}): { ok: true } | { ok: false; error: string } {
  if (input.collaborationStatus !== "accepted") {
    return { ok: false, error: "A proposal can be sent for signature after it is accepted." };
  }
  const code = (input.providerCode ?? "").trim().toLowerCase();
  if (!code || !input.enabled) {
    return {
      ok: false,
      error: "Enable Influrios in-app signing or DocuSign in admin (only one can be active). Nothing was sent.",
    };
  }
  const native = code === "influrios" || code === "native" || code === "in_app" || code === "in-app";
  if (native) return { ok: true };
  if (!input.hasSecret) {
    return { ok: false, error: "Document signing is not connected. Add the API details in admin and enable the provider." };
  }
  return { ok: true };
}

export function gatewayCredentialLabels(code: string): { publicKey: string; secret: string; note: string } {
  switch (code) {
    case "airwallex":
      return {
        publicKey: "Client id",
        secret: "API key",
        note: "Pair credentials with the host: sandbox client id/API key → https://api.sandbox.airwallex.com ; live → https://api.airwallex.com. Mixed pairs return UNAUTHORIZED. Save the Influrios legal entity id to create the Subscription, Tax and Operations accounts on Account roles, and the industry category code used for influencer payout accounts. Turn on the identity check only after the hosted flow template is saved and tested.",
      };
    case "mpesa":
      return {
        publicKey: "Business short code",
        secret: "Access token",
        note: "The short code is BusinessShortCode. The access token is the Daraja bearer token. The webhook secret verifies x-mpesa-signature.",
      };
    case "flutterwave":
      return {
        publicKey: "Public key",
        secret: "Secret key",
        note: "Checkout uses the secret key. The webhook secret is the verif-hash value.",
      };
    case "kora":
      return {
        publicKey: "Public key (pk_test_… or pk_live_…)",
        secret: "Secret key (sk_test_… or sk_live_…)",
        note: "Kora uses one API address for test and live; the keys decide which. Leave the base URL blank. Kora signs webhooks with the secret key, so the webhook secret can stay blank. In the Kora dashboard, set the webhook URL shown below. Kora keeps one balance per currency, so the Collaboration, Operations, Tax and Subscription purposes are kept apart in the Influrios ledger.",
      };
    case "stripe":
      return {
        publicKey: "Publishable key",
        secret: "Secret key",
        note: "Save a Stripe secret key (sk_test_… for sandbox or sk_live_… for production). Restricted keys (rk_/rkcs_) are also accepted.",
      };
    default:
      return { publicKey: "Public key", secret: "Secret", note: "" };
  }
}

async function ensureProviderShell(kind: string, code: string, name: string, enabled = false) {
  const existing = await prisma.integrationProvider.findUnique({
    where: { kind_code: { kind, code } },
  });
  if (existing) return;
  try {
    await prisma.integrationProvider.create({
      data: { kind, code, name, enabled },
    });
  } catch (error) {
    const prismaCode = typeof error === "object" && error && "code" in error ? String(error.code) : "";
    if (prismaCode !== "P2002") throw error;
  }
}

let catalogTask: Promise<void> | null = null;

export function ensureIntegrationCatalog() {
  if (!catalogTask) {
    catalogTask = seedIntegrationCatalog().catch((error) => {
      catalogTask = null;
      throw error;
    });
  }
  return catalogTask;
}

async function seedIntegrationCatalog() {
  const connect = await prisma.integrationProvider.findUnique({
    where: { kind_code: { kind: "connect", code: "stripe" } },
  });
  if (!connect) {
    try {
      await prisma.integrationProvider.create({
        data: { kind: "connect", code: "stripe", name: "Stripe Connect", enabled: false },
      });
    } catch (error) {
      const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
      if (code !== "P2002") throw error;
    }
  }
  // Payment gateways are added from Admin → Payment gateways. Kora is the exception: its integration is
  // built in and needs the exact code "kora", so it is listed (switched off, no keys) ready for its keys.
  await ensureProviderShell("payment", "kora", "Kora");
  await ensureProviderShell("search", "meilisearch", "Meilisearch");
  // Native in-app signing is primary and enabled by default; DocuSign stays optional.
  await ensureProviderShell("signing", "influrios", "Influrios in-app signing", true);
  await ensureProviderShell("signing", "docusign", "DocuSign");
  for (const fn of AI_FUNCTIONS) {
    await prisma.aiFunctionRoute.upsert({
      where: { functionKey: fn.key },
      update: {},
      create: { functionKey: fn.key, enabled: false },
    });
  }
}

export async function listProviders(kind: "ai" | "payment" | "signing" | "connect" | "search") {
  await ensureIntegrationCatalog();
  const rows = await prisma.integrationProvider.findMany({ where: { kind }, orderBy: { name: "asc" } });
  return rows.map((row) => {
    const extra = readProviderExtra(row.extraJson);
    return {
      id: row.id,
      kind: row.kind,
      code: row.code,
      name: row.name,
      enabled: row.enabled,
      baseUrl: row.baseUrl ?? "",
      publicKey: row.publicKey ?? "",
      secret: secretStatus(row.secretCipher),
      webhook: secretStatus(row.webhookCipher),
      model: extra.model ?? "",
      capabilities: parseAiCapabilities(extra.capabilities),
      isDefaultBackup: kind === "payment" ? Boolean(extra.isDefaultBackup) : false,
      lastWebhookAt: extra.lastWebhookAt ?? "",
      holdingAccountId: extra.holdingAccountId ?? "",
      operationsAccountId: extra.operationsAccountId ?? "",
      hostedFlowTemplate: extra.hostedFlowTemplate ?? "",
      legalEntityId: extra.legalEntityId ?? "",
      industryCategoryCode: extra.industryCategoryCode ?? "",
      identityCheckOn: extra.identityCheckOn === "on",
      subscriptionMode: subscriptionModeFor(row.code, extra),
      splitSubscription: extra.splitSubscription ?? "",
      splitOneOff: extra.splitOneOff ?? "",
      integrationKey: extra.integrationKey ?? "",
      userId: extra.userId ?? "",
      oauthBaseUrl: extra.oauthBaseUrl ?? "",
    };
  });
}

export async function saveProvider(input: {
  id?: string;
  kind: "ai" | "payment" | "signing" | "connect" | "search";
  code: string;
  name: string;
  enabled: boolean;
  baseUrl: string;
  publicKey: string;
  secret: string;
  webhook: string;
  model: string;
  /** AI providers only. */
  capabilities?: string[];
  clearSecret?: boolean;
  clearWebhook?: boolean;
  holdingAccountId?: string;
  operationsAccountId?: string;
  hostedFlowTemplate?: string;
  legalEntityId?: string;
  industryCategoryCode?: string;
  identityCheckOn?: boolean;
  subscriptionMode?: string;
  splitSubscription?: string;
  splitOneOff?: string;
  integrationKey?: string;
  userId?: string;
  oauthBaseUrl?: string;
}) {
  const code = providerCode(input.code);
  if (!code) throw new Error("A provider code is required.");
  if (input.kind === "payment" && code === "stripe" && input.secret.trim() && !classifyStripeKey(input.secret)) {
    throw new Error("Save a Stripe secret key (sk_test_… or sk_live_…). Nothing was charged.");
  }
  if (input.kind === "payment" && code === "kora") {
    const { koraKeyProblems } = await import("@/lib/providers/kora");
    const problems = koraKeyProblems({ secret: input.secret, publicKey: input.publicKey });
    if (problems.length) throw new Error(`${problems.join(" ")} Nothing was saved.`);
  }
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("A provider name is required.");
  const baseUrl = input.baseUrl.trim().slice(0, 200);
  if (baseUrl && input.kind === "ai" && !aiEndpointAllowed(baseUrl)) {
    throw new Error(`AI calls are limited to these hosts: ${AI_CALL_HOSTS.join(", ")}.`);
  }
  if (baseUrl && input.kind === "search") {
    let allowed = false;
    try {
      const url = new URL(baseUrl);
      allowed = (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
    } catch {
      allowed = false;
    }
    if (!allowed) throw new Error("The Meilisearch host must be an http or https URL.");
  } else if (baseUrl && !baseUrl.startsWith("https://")) {
    throw new Error("The API base URL must start with https://.");
  }
  if (input.kind === "payment") {
    // Catch values pasted into the wrong field (Admin review GW1).
    if (baseUrl && /\/webhook(s)?(\/|$)/i.test(baseUrl)) {
      throw new Error("The base URL is the provider's API address, not a webhook address. Leave it blank for Stripe.");
    }
    if (input.hostedFlowTemplate && /^acct_/i.test(input.hostedFlowTemplate.trim())) {
      throw new Error("The hosted flow template is a template id from the provider, not an account id.");
    }
  }

  const existing = input.id
    ? await prisma.integrationProvider.findUnique({ where: { id: input.id } })
    : await prisma.integrationProvider.findUnique({ where: { kind_code: { kind: input.kind, code } } });

  const extraJson = mergeProviderExtra(existing?.extraJson, {
    model: input.model.trim().slice(0, 80),
    ...(input.kind === "ai" && input.capabilities !== undefined ? { capabilities: aiCapabilitiesText(input.capabilities) } : {}),
    ...(input.holdingAccountId !== undefined ? { holdingAccountId: input.holdingAccountId.slice(0, 120) } : {}),
    ...(input.operationsAccountId !== undefined ? { operationsAccountId: input.operationsAccountId.slice(0, 120) } : {}),
    ...(input.hostedFlowTemplate !== undefined ? { hostedFlowTemplate: input.hostedFlowTemplate.slice(0, 120) } : {}),
    ...(input.legalEntityId !== undefined ? { legalEntityId: input.legalEntityId.slice(0, 120) } : {}),
    ...(input.industryCategoryCode !== undefined ? { industryCategoryCode: input.industryCategoryCode.slice(0, 60) } : {}),
    ...(input.identityCheckOn !== undefined ? { identityCheckOn: input.identityCheckOn ? "on" : "" } : {}),
    ...(input.subscriptionMode !== undefined ? { subscriptionMode: input.subscriptionMode === "gateway" ? "gateway" : "pay_link" } : {}),
    ...(input.splitSubscription !== undefined ? { splitSubscription: input.splitSubscription.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) } : {}),
    ...(input.splitOneOff !== undefined ? { splitOneOff: input.splitOneOff.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) } : {}),
    ...(input.integrationKey !== undefined ? { integrationKey: input.integrationKey.slice(0, 120) } : {}),
    ...(input.userId !== undefined ? { userId: input.userId.slice(0, 120) } : {}),
    ...(input.oauthBaseUrl !== undefined ? { oauthBaseUrl: input.oauthBaseUrl.slice(0, 200) } : {}),
  });

  const data = {
    name,
    enabled: input.enabled,
    baseUrl: baseUrl || null,
    publicKey: input.publicKey.trim().slice(0, 200) || null,
    extraJson: extraJson ?? undefined,
  };

  const secretCipher = input.clearSecret
    ? null
    : input.secret.trim()
      ? encryptSecret(input.secret.trim())
      : existing?.secretCipher;
  const webhookCipher = input.clearWebhook
    ? null
    : input.webhook.trim()
      ? encryptSecret(input.webhook.trim())
      : existing?.webhookCipher;

  // Signing channels are mutually exclusive: enabling one disables every other signing provider.
  if (input.kind === "signing" && input.enabled) {
    await prisma.integrationProvider.updateMany({
      where: {
        kind: "signing",
        enabled: true,
        ...(existing ? { id: { not: existing.id } } : {}),
      },
      data: { enabled: false },
    });
  }

  if (existing) {
    return prisma.integrationProvider.update({
      where: { id: existing.id },
      data: { ...data, secretCipher, webhookCipher, extraJson: extraJson ?? undefined },
    });
  }
  return prisma.integrationProvider.create({
    data: { kind: input.kind, code, ...data, secretCipher: secretCipher ?? null, webhookCipher: webhookCipher ?? null },
  });
}

/**
 * Every country's deal gateway: its own or its group's when that gateway holds the deal account chain,
 * otherwise the default gateway (usingBackup) when the default does. Countries with no gateway are listed
 * too, so the default covers them.
 */
export async function paymentRoutes() {
  await ensureIntegrationCatalog();
  const [routes, corridors, backup, facts, blocked] = await Promise.all([
    prisma.paymentCountryRoute.findMany({ include: { provider: true }, orderBy: { countryCode: "asc" } }),
    prisma.countryActivationCorridor.findMany({ select: { countryCode: true } }).catch(() => []),
    getDefaultBackupGateway(),
    import("@/lib/payment-flow-facts").then((mod) => mod.loadGatewayFacts()).catch(() => new Map()),
    import("@/lib/payment-gateway-resolver").then((mod) => mod.blockedCountryCodes()).catch(() => new Set<string>()),
  ]);
  const { chainMissing } = await import("@/lib/payment-flows");
  const routeBy = new Map(routes.map((route) => [route.countryCode, route]));
  const codes = [...new Set([...routes.map((row) => row.countryCode), ...corridors.map((row) => row.countryCode)])].sort();
  const backupReady = Boolean(backup && backup.enabled && backup.hasSecret && chainMissing(facts.get(backup.code), "DEAL").length === 0);
  return codes.map((countryCode): GatewayReadiness & { providerId?: string | null } => {
    const route = routeBy.get(countryCode);
    const primary = assessGateway({
      countryCode,
      providerCode: route?.provider.code,
      providerName: route?.provider.name,
      routeActive: route?.active,
      providerEnabled: route?.provider.enabled,
      hasSecret: Boolean(route?.provider.secretCipher),
    });
    const chainOk = route ? chainMissing(facts.get(route.provider.code), "DEAL").length === 0 : false;
    if (primary.ready && (chainOk || facts.size === 0)) return { ...primary, providerId: route?.providerId ?? null };
    if (!backup || backup.id === route?.providerId || blocked.has(countryCode)) return { ...primary, providerId: route?.providerId ?? null };
    if (!backupReady) {
      return { ...primary, providerId: route?.providerId ?? null, backupProviderCode: backup.code, backupProviderName: backup.name, usingBackup: false };
    }
    return {
      countryCode,
      providerId: backup.id,
      providerCode: backup.code,
      providerName: backup.name,
      enabled: true,
      hasSecret: true,
      ready: true,
      reason: "ready",
      backupProviderCode: backup.code,
      backupProviderName: backup.name,
      usingBackup: true,
    };
  });
}

export async function setCountryGateway(countryCode: string, providerId: string) {
  const country = corridorCountryByCode(countryCode);
  if (!country) throw new Error("Choose a country from the list.");
  const provider = await prisma.integrationProvider.findFirst({
    where: { id: providerId, kind: { in: ["payment", "marketplace"] } },
  });
  if (!provider) throw new Error("Choose a payment gateway.");
  await prisma.country.upsert({
    where: { code: country.code },
    update: { name: country.name, currency: country.currency },
    create: {
      code: country.code,
      name: country.name,
      currency: country.currency,
      locale: "en",
      enabled: true,
    },
  });
  return prisma.paymentCountryRoute.upsert({
    where: { countryCode: country.code },
    update: { providerId: provider.id, active: true },
    create: { countryCode: country.code, providerId: provider.id, active: true },
  });
}

export async function getDefaultBackupGateway() {
  await ensureIntegrationCatalog();
  const rows = await prisma.integrationProvider.findMany({ where: { kind: "payment" } });
  const row = rows.find((item) => readProviderExtra(item.extraJson).isDefaultBackup);
  if (!row) return null;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    enabled: row.enabled,
    hasSecret: Boolean(row.secretCipher),
  };
}

export async function setDefaultBackupGateway(providerId: string) {
  const id = providerId.trim();
  if (!id) throw new Error("Choose a payment gateway to set as the default backup.");
  const provider = await prisma.integrationProvider.findFirst({ where: { id, kind: "payment" } });
  if (!provider) throw new Error("Choose a payment gateway.");
  const paymentProviders = await prisma.integrationProvider.findMany({ where: { kind: "payment" } });
  await prisma.$transaction(
    paymentProviders.map((row) =>
      prisma.integrationProvider.update({
        where: { id: row.id },
        data: {
          extraJson: mergeProviderExtra(row.extraJson, {
            isDefaultBackup: row.id === provider.id,
          }) ?? undefined,
        },
      }),
    ),
  );
  return { id: provider.id, code: provider.code, name: provider.name };
}

export async function clearDefaultBackupGateway() {
  const paymentProviders = await prisma.integrationProvider.findMany({ where: { kind: "payment" } });
  await prisma.$transaction(
    paymentProviders
      .filter((row) => readProviderExtra(row.extraJson).isDefaultBackup)
      .map((row) =>
        prisma.integrationProvider.update({
          where: { id: row.id },
          data: { extraJson: mergeProviderExtra(row.extraJson, { isDefaultBackup: false }) ?? undefined },
        }),
      ),
  );
}

export function countryDisplayName(countryCode: string, countryName?: string | null) {
  const code = countryCode.trim().toUpperCase();
  if (countryName?.trim()) return countryName.trim();
  const seeded = DEFAULT_PAYMENT_ROUTES.find((row) => row.countryCode === code);
  if (seeded?.name) return seeded.name;
  return corridorCountryByCode(code)?.name ?? code;
}

export function buildGatewayRemovalBlockers(input: {
  countries: { countryCode: string; countryName: string }[];
  isDefaultBackup: boolean;
}): string[] {
  const blockers: string[] = [];
  if (input.countries.length > 0) {
    const labels = input.countries.map((c) => `${c.countryName} (${c.countryCode})`).join(", ");
    blockers.push(
      `This gateway is assigned to ${labels}. Replace each country with another gateway before removing it.`,
    );
  }
  if (input.isDefaultBackup) {
    blockers.push(
      "This gateway is the default backup for failed country gateways. Set another default backup before removing it.",
    );
  }
  return blockers;
}

export async function gatewayRemovalImpact(providerId: string): Promise<GatewayRemovalImpact> {
  const provider = await prisma.integrationProvider.findFirst({
    where: { id: providerId, kind: "payment" },
    include: { countryRoutes: true },
  });
  if (!provider) {
    throw new Error("Choose a payment gateway.");
  }
  const isDefaultBackup = readProviderExtra(provider.extraJson).isDefaultBackup;
  const countryCodes = provider.countryRoutes.map((route) => route.countryCode);
  const countryRows =
    countryCodes.length > 0
      ? await prisma.country.findMany({ where: { code: { in: countryCodes } } })
      : [];
  const nameByCode = new Map(countryRows.map((row) => [row.code, row.name]));
  const countries = provider.countryRoutes.map((route) => ({
    countryCode: route.countryCode,
    countryName: countryDisplayName(route.countryCode, nameByCode.get(route.countryCode)),
  }));
  const blockers = buildGatewayRemovalBlockers({ countries, isDefaultBackup: Boolean(isDefaultBackup) });
  return {
    providerId: provider.id,
    providerCode: provider.code,
    providerName: provider.name,
    isDefaultBackup: Boolean(isDefaultBackup),
    countries,
    blocked: blockers.length > 0,
    blockers,
  };
}

/**
 * Reassign affected countries (and optionally move the default backup), then delete the gateway.
 * Refuses deletion while any country still points at this gateway or while it remains the default backup.
 */
export async function removePaymentGateway(input: {
  providerId: string;
  replacements?: { countryCode: string; providerId: string }[];
  newDefaultProviderId?: string | null;
}) {
  const impact = await gatewayRemovalImpact(input.providerId);
  const replacements = input.replacements ?? [];

  for (const replacement of replacements) {
    if (replacement.providerId === input.providerId) {
      throw new Error("Choose a different gateway for each affected country.");
    }
    await setCountryGateway(replacement.countryCode, replacement.providerId);
  }

  if (impact.isDefaultBackup) {
    const nextDefault = (input.newDefaultProviderId ?? "").trim();
    if (!nextDefault || nextDefault === input.providerId) {
      throw new Error("Set another gateway as the default backup before removing this one.");
    }
    await setDefaultBackupGateway(nextDefault);
  }

  const refreshed = await gatewayRemovalImpact(input.providerId);
  if (refreshed.blocked) {
    throw new Error(refreshed.blockers[0] ?? "Reassign affected countries before removing this gateway.");
  }

  await prisma.integrationProvider.delete({ where: { id: input.providerId } });
  return { removed: true as const, code: impact.providerCode, name: impact.providerName };
}

/** The deal gateway for one country: its own or its group's, otherwise the default gateway. */
export async function resolvePaymentGatewayForCountry(countryCode: string) {
  const code = countryCode.trim().toUpperCase();
  const row = (await paymentRoutes()).find((route) => route.countryCode === code);
  if (row) return { ...row, providerId: row.providerId ?? null, usingBackup: Boolean(row.usingBackup) };
  const choice = await (await import("@/lib/payment-gateway-resolver")).resolveGatewayFor({ countryCode: code, flow: "DEAL" });
  if (!choice.ok) {
    return { ...assessGateway({ countryCode: code }), providerId: null, usingBackup: false as const };
  }
  const gateway = await prisma.integrationProvider.findFirst({ where: { kind: "payment", code: choice.code } });
  return {
    countryCode: code,
    providerId: gateway?.id ?? null,
    providerCode: choice.code,
    providerName: choice.name,
    enabled: true,
    hasSecret: true,
    ready: true,
    reason: "ready" as const,
    backupProviderCode: choice.code,
    backupProviderName: choice.name,
    usingBackup: choice.source === "default",
  };
}

/** True for a model id that makes images: OpenAI GPT Image and DALL·E, Google Imagen and Gemini image, xAI Grok image. */
export function isImageModel(model: string): boolean {
  const id = model.trim().toLowerCase();
  return /^(gpt-image|chatgpt-image|dall-e)|^imagen|^gemini-.*image|^grok-.*image/.test(id);
}

type RouteProvider = { name: string; enabled: boolean; baseUrl: string | null; secretCipher: string | null; extraJson: unknown };

/** Why one AI of a task can't be called, in words an admin can act on, or null when it is ready. */
function aiProviderProblem(provider: RouteProvider | null | undefined, modelOverride: string, needsImage = false): string | null {
  if (!provider) return "no AI is chosen";
  if (!provider.enabled) return `the AI provider ${provider.name} is switched off`;
  if (!provider.secretCipher) return `${provider.name} has no API key saved`;
  if (!aiEndpointAllowed(provider.baseUrl)) {
    return provider.baseUrl
      ? `${provider.name}'s API base URL isn't one of the allowed AI hosts`
      : `${provider.name} has no API base URL (for OpenAI use https://api.openai.com/v1)`;
  }
  if (!decryptSecret(provider.secretCipher)) return `${provider.name}'s saved API key can't be read; type it in again and save`;
  const model = modelOverride.trim() || (readProviderExtra(provider.extraJson).model ?? "").trim();
  if (!model) return `no model is set for ${provider.name}`;
  if (needsImage && !isImageModel(model)) return `${model} can't make images; choose an image model such as gpt-image-1`;
  return null;
}

/**
 * Why a task has no AI it can call, or null when the primary or the secondary is ready. Mirrors the checks
 * the runtime makes before a call, so the admin page and the error a person sees name the same cause.
 */
export function aiRouteProblem(
  route: {
    enabled: boolean;
    primaryModel: string;
    secondaryModel: string;
    provider: RouteProvider | null;
    secondaryProvider: RouteProvider | null;
  } | null | undefined,
  needs = "",
): string | null {
  const needsImage = needs === "image";
  if (!route) return "the task has never been saved in Admin > AI";
  if (!route.enabled) return "the task is switched off in Admin > AI";
  const primary = aiProviderProblem(route.provider, route.primaryModel, needsImage);
  const secondary = route.secondaryProvider ? aiProviderProblem(route.secondaryProvider, route.secondaryModel, needsImage) : null;
  const working = (!primary && Boolean(route.provider)) || (!secondary && Boolean(route.secondaryProvider));
  if (!working) return primary ?? secondary;
  if (!needsImage) return null;
  // An image model mistake makes every call to that AI fail, so name it even when the other AI works.
  const named = [route.provider && primary ? `primary: ${primary}` : "", route.secondaryProvider && secondary ? `secondary: ${secondary}` : ""].filter(Boolean);
  return named.length ? named.join("; ") : null;
}

function providerReady(provider: { code: string; enabled: boolean; secretCipher: string | null } | null | undefined) {
  return Boolean(provider && provider.enabled && provider.secretCipher);
}

export async function aiFunctionRoutes() {
  await ensureIntegrationCatalog();
  const routes = await prisma.aiFunctionRoute.findMany({ include: { provider: true, secondaryProvider: true } });
  const byKey = new Map(routes.map((route) => [route.functionKey, route]));
  return AI_FUNCTIONS.map((fn) => {
    const route = byKey.get(fn.key);
    const decision = routeAiFunction({
      functionKey: fn.key,
      providerCode: route?.provider?.code,
      providerEnabled: route?.provider?.enabled,
      hasSecret: Boolean(route?.provider?.secretCipher),
      routeEnabled: route?.enabled,
    });
    return {
      ...fn,
      providerId: route?.providerId ?? "",
      primaryModel: route?.primaryModel ?? "",
      secondaryProviderId: route?.secondaryProviderId ?? "",
      secondaryModel: route?.secondaryModel ?? "",
      secondaryReady: Boolean(route?.enabled && providerReady(route?.secondaryProvider)),
      timeoutMs: route?.timeoutMs ?? 8000,
      maxTokens: route?.maxTokens ?? 400,
      enabled: route?.enabled ?? false,
      decision,
      problem: aiRouteProblem(route, fn.needs),
    };
  });
}

/** Set the primary and secondary AI for one function. Each must be able to do what the function needs. */
export async function assignAiFunction(input: {
  functionKey: string;
  providerId: string;
  primaryModel?: string;
  secondaryProviderId?: string;
  secondaryModel?: string;
  timeoutMs?: number;
  maxTokens?: number;
  enabled?: boolean;
}) {
  const fn = AI_FUNCTIONS.find((row) => row.key === input.functionKey);
  if (!fn) throw new Error("Unknown AI function.");
  const ids = [input.providerId, input.secondaryProviderId ?? ""].filter(Boolean);
  const providers = ids.length
    ? await prisma.integrationProvider.findMany({ where: { id: { in: ids }, kind: "ai" } })
    : [];
  const pick = (id: string, label: string) => {
    if (!id) return null;
    const provider = providers.find((row) => row.id === id);
    if (!provider) throw new Error(`Choose an AI provider for the ${label}.`);
    const can = parseAiCapabilities(readProviderExtra(provider.extraJson).capabilities);
    if (!can.includes(fn.needs as AiCapability)) {
      throw new Error(`${provider.name} is not marked as able to do this task (${fn.needs}). Tick it on the provider first.`);
    }
    return provider;
  };
  const primary = pick(input.providerId, "primary");
  const secondary = pick(input.secondaryProviderId ?? "", "secondary");
  const primaryModel = (input.primaryModel ?? "").trim().slice(0, 80);
  const secondaryModel = (input.secondaryModel ?? "").trim().slice(0, 80);
  if (fn.needs === "image") {
    for (const [provider, override, label] of [[primary, primaryModel, "primary"], [secondary, secondaryModel, "secondary"]] as const) {
      if (!provider) continue;
      const model = override || (readProviderExtra(provider.extraJson).model ?? "").trim();
      if (!isImageModel(model)) {
        throw new Error(
          `The ${label} model ${model ? `"${model}"` : "(blank)"} can't make images. Type an image model, for example gpt-image-1 or dall-e-3 for OpenAI, or imagen-4.0-generate-001 for Gemini.`,
        );
      }
    }
  }
  if (secondary && !primary) throw new Error("Choose a primary AI before a secondary.");
  if (primary && secondary && primary.id === secondary.id && primaryModel === secondaryModel) {
    throw new Error("The secondary must be a different provider or a different model.");
  }
  const data = {
    providerId: primary?.id ?? null,
    primaryModel,
    secondaryProviderId: secondary?.id ?? null,
    secondaryModel: secondary ? secondaryModel : "",
    timeoutMs: input.timeoutMs ?? 8000,
    maxTokens: input.maxTokens ?? 400,
    enabled: input.enabled ?? false,
  };
  return prisma.aiFunctionRoute.upsert({
    where: { functionKey: fn.key },
    update: data,
    create: { functionKey: fn.key, ...data },
  });
}

export async function activeSigningProvider() {
  await ensureIntegrationCatalog();
  // At most one signing channel should be enabled (enforced on save). Use the latest if data is stale.
  const provider = await prisma.integrationProvider.findFirst({
    where: { kind: "signing", enabled: true },
    orderBy: { updatedAt: "desc" },
  });
  if (!provider) return null;
  const extra = readProviderExtra(provider.extraJson);
  return {
    id: provider.id,
    name: provider.name,
    code: provider.code,
    hasSecret: Boolean(provider.secretCipher),
    enabled: provider.enabled,
    baseUrl: provider.baseUrl ?? "",
    publicKey: provider.publicKey ?? "",
    secretCipher: provider.secretCipher,
    integrationKey: extra.integrationKey ?? "",
    userId: extra.userId ?? "",
    oauthBaseUrl: extra.oauthBaseUrl ?? "",
  };
}


/** The function that moves one party's deal tax to the gateway's Tax account, or null when none exists. */
export async function gatewayTaxMover(gateway: string) {
  const code = gateway.trim().toLowerCase();
  if (code === "stripe") return (await import("@/lib/stripe-release")).moveTaxOnStripe;
  if (code === "airwallex") return (await import("@/lib/providers/airwallex-money")).moveTaxOnAirwallex;
  if (code === "kora") return (await import("@/lib/providers/kora-refunds")).moveTaxOnKora;
  return null;
}

/** Gateways whose deal tax moves to their own Tax account (Stripe codes start with "stripe"). */
export const TAX_TRANSFER_GATEWAYS = ["stripe", "airwallex", "kora"] as const;

/** Hourly: retry fee transfers to Operations on gateways that settle them asynchronously. */
export async function sweepGatewayFees() {
  await (await import("@/lib/providers/airwallex-money")).sweepAirwallexFees();
  await (await import("@/lib/providers/kora-payouts")).sweepKoraFees().catch(() => undefined);
}

export const SUBSCRIPTION_MODES = ["gateway", "pay_link"] as const;
export type SubscriptionMode = (typeof SUBSCRIPTION_MODES)[number];

/** Gateways that can take subscriptions, and the modes each one supports. */
export function subscriptionModesFor(code: string): readonly SubscriptionMode[] {
  const gateway = code.trim().toLowerCase();
  if (gateway === "stripe") return ["gateway"];
  if (gateway === "airwallex") return SUBSCRIPTION_MODES;
  // Kora has no saved-card charging: plans renew by a payment page each period.
  if (gateway === "kora") return ["pay_link"];
  return [];
}

/**
 * How subscriptions renew on a gateway. The gateway's own subscription service saves the payer's card
 * with the gateway; the pay link saves nothing and sends a payment page each period. Defaults to the pay
 * link wherever the gateway supports it.
 */
export function subscriptionModeFor(code: string, extra: ProviderExtra): SubscriptionMode | "" {
  const modes = subscriptionModesFor(code);
  if (modes.length === 0) return "";
  const chosen = extra.subscriptionMode === "gateway" || extra.subscriptionMode === "pay_link" ? extra.subscriptionMode : "";
  if (chosen && modes.includes(chosen)) return chosen;
  return modes.includes("pay_link") ? "pay_link" : modes[0]!;
}

/** The subscription operations (payment pages and the Subscription/Tax split) for a gateway, or null. */
export async function subscriptionGatewayOps(gateway: string) {
  const code = gateway.trim().toLowerCase();
  if (code === "airwallex") return (await import("@/lib/providers/airwallex-subscriptions")).airwallexSubscriptionOps;
  if (code === "kora") return (await import("@/lib/providers/kora-ledger")).koraSubscriptionOps;
  return null;
}

/**
 * The gateway that takes a new subscription for a payer in this country, and its renewal mode. Stripe
 * (and any country without a ready gateway that takes subscriptions) keeps the existing Stripe checkout.
 */
export async function subscriptionRouteForCountry(countryCode: string) {
  const { recordBlockedPayment, resolveGatewayFor } = await import("@/lib/payment-gateway-resolver");
  const choice = await resolveGatewayFor({ countryCode, flow: "SUBSCRIPTION" });
  if (!choice.ok) {
    await recordBlockedPayment({ countryCode, flow: "SUBSCRIPTION", error: choice.error });
    return { ok: false as const, error: choice.error };
  }
  const family = choice.code.split(/[_-]/)[0];
  if (family === "kora") return { ok: true as const, code: "kora" as const, mode: "pay_link" as const };
  if (family !== "airwallex") return { ok: true as const, code: "stripe" as const, mode: "gateway" as const };
  const { airwallexSubscriptionMode } = await import("@/lib/providers/airwallex-subscriptions");
  return { ok: true as const, code: "airwallex" as const, mode: await airwallexSubscriptionMode() };
}

/** Gateways that can be asked directly whether a plan payment page was paid. */
export function gatewayConfirmsCharges(gateway: string) {
  const family = gatewayFamilyOf(gateway);
  return family === "airwallex" || family === "kora";
}

function gatewayFamilyOf(gateway: string) {
  return gateway.trim().toLowerCase().split(/[_-]/)[0] ?? "";
}

/** Ask the charge's gateway whether its page was paid; a paid one is captured and its plan applied. */
export async function confirmSubscriptionCharge(chargeId: string) {
  const { prisma } = await import("@/lib/db");
  const charge = await prisma.subscriptionCharge.findUnique({ where: { id: chargeId }, select: { gateway: true } });
  if (!charge) return { ok: false as const, result: "unknown_charge" };
  if (!gatewayConfirmsCharges(charge.gateway)) return { ok: false as const, result: "not_supported" };
  if (gatewayFamilyOf(charge.gateway) === "kora") {
    const open = await prisma.koraCharge.findFirst({ where: { purpose: "subscription", objectId: chargeId, status: "open" }, orderBy: { createdAt: "desc" } });
    if (!open) return { ok: false as const, result: "no_open_page" };
    return (await import("@/lib/providers/kora-checkout")).confirmKoraCharge(open.reference);
  }
  return (await import("@/lib/providers/airwallex-subscriptions")).confirmAirwallexCharge(chargeId);
}

/** A member came back from a gateway's payment page: confirm their open plan payments there. */
export async function confirmSubscriptionChargesFor(userId: string) {
  await (await import("@/lib/providers/kora-checkout")).confirmKoraChargesFor(userId).catch(() => undefined);
  return (await import("@/lib/providers/airwallex-subscriptions")).confirmAirwallexChargesFor(userId);
}

/** Start a subscription in Airwallex's own subscription service (gateway mode). */
export async function startGatewayModeSubscription(gateway: string, input: Parameters<typeof import("@/lib/providers/airwallex-subscriptions").startAirwallexGatewaySubscription>[0]) {
  if (gateway !== "airwallex") return { ok: false as const, error: "This gateway does not take subscriptions. Nothing was charged." };
  return (await import("@/lib/providers/airwallex-subscriptions")).startAirwallexGatewaySubscription(input);
}

/** Renewal on or off with the gateway's subscription service. */
export async function setGatewayModeRenewal(gateway: string, input: { externalId: string; renew: boolean }) {
  if (gateway !== "airwallex") return { ok: false as const, error: "This gateway does not take subscriptions. Nothing was changed." };
  return (await import("@/lib/providers/airwallex-subscriptions")).setAirwallexGatewayRenewal(input);
}

/** Hourly subscription money catch-up on gateways other than Stripe. */
export async function sweepGatewaySubscriptionMoney() {
  await (await import("@/lib/providers/airwallex-subscriptions")).sweepAirwallexSubscriptionMoney();
  // Kora: read open checkouts back (backs up the webhook) and close stale ones.
  await (await import("@/lib/providers/kora-checkout")).sweepKoraCharges().catch(() => undefined);
}

/** Daily wallet reconciliation on gateways that support it (Stripe has its own on the Contract ledger). */
export async function runDailyGatewayReconciliation(now = new Date()) {
  await (await import("@/lib/providers/airwallex-reconciliation")).runDailyAirwallexReconciliation(now);
}

/**
 * A one-off checkout for a member's share of a paired collaboration's fees, on the first connected
 * gateway (Stripe, then Airwallex). Gateway-neutral callers use this.
 */
export async function openOneOffFeeCheckout(input: {
  reference: string;
  amountCents: number;
  currency: string;
  title: string;
  email: string;
  successUrl: string;
  backUrl: string;
  metadata: Record<string, string>;
  /** The payer's country. Without one, the default gateway takes it. */
  countryCode?: string | null;
}): Promise<{ ok: true; gateway: string; reference: string; url: string } | { ok: false; error: string }> {
  const { recordBlockedPayment, resolveGatewayFor } = await import("@/lib/payment-gateway-resolver");
  const choice = await resolveGatewayFor({ countryCode: input.countryCode, flow: "ONE_OFF" });
  if (!choice.ok) {
    await recordBlockedPayment({ countryCode: input.countryCode, flow: "ONE_OFF", error: choice.error, reference: input.reference });
    return { ok: false, error: choice.error };
  }
  const { gatewayFamily } = await import("@/lib/payment-flows");
  if (gatewayFamily(choice.code) === "stripe") {
    const { stripeCredentials, openStripeOneTimeCheckout } = await import("@/lib/stripe-admin");
    const creds = await stripeCredentials().catch(() => null);
    if (!creds?.ok) return { ok: false, error: "Stripe is not connected. Nothing was charged." };
    const opened = await openStripeOneTimeCheckout({
      secret: creds.secret,
      mode: creds.mode,
      amountCents: input.amountCents,
      name: input.title.slice(0, 120),
      successUrl: input.successUrl,
      cancelUrl: `${input.backUrl}?error=${encodeURIComponent("Payment was cancelled. Nothing was charged.")}`,
      customerEmail: input.email,
      metadata: input.metadata,
    });
    const code = "stripe";
    return opened.ok ? { ok: true, gateway: code, reference: opened.id, url: opened.url } : opened;
  }
  if (gatewayFamily(choice.code) === "kora") {
    const memberId = input.metadata.memberId ?? "";
    if (input.metadata.purpose !== "peer_collaboration_fee" || !memberId) {
      return { ok: false, error: "Kora can't take this payment yet. Nothing was charged." };
    }
    const { openKoraCheckout } = await import("@/lib/providers/kora-checkout");
    const opened = await openKoraCheckout({
      purpose: "peer",
      objectId: memberId,
      userId: input.metadata.userId,
      amountCents: input.amountCents,
      currency: input.currency,
      countryCode: input.countryCode,
      title: input.title,
      email: input.email,
      redirectUrl: input.successUrl,
    });
    return opened.ok ? { ok: true, gateway: "kora", reference: opened.reference, url: opened.url } : opened;
  }
  const { openAirwallexPeerCheckout } = await import("@/lib/providers/airwallex-peer");
  const opened = await openAirwallexPeerCheckout(input);
  if (opened) return opened;
  return { ok: false, error: `${choice.name} could not open a checkout. Nothing was charged.` };
}

/**
 * A one-off payment page for one of our orders on a named gateway (the caller resolved the route). The
 * returned ref reads the payment back with readOrderCheckout.
 */
export async function openOrderCheckout(gateway: string, input: {
  orderRef: string;
  metadata: Record<string, string>;
  amountCents: number;
  currency: string;
  title: string;
  email: string;
  successUrl: string;
  backUrl: string;
  /** The payer's country; Kora needs it for the local currency. */
  countryCode?: string | null;
}): Promise<{ ok: true; gateway: string; ref: string; url: string } | { ok: false; error: string }> {
  const { gatewayFamily } = await import("@/lib/payment-flows");
  const family = gatewayFamily(gateway);
  if (family === "stripe") {
    const { stripeCredentials, openStripeOneTimeCheckout } = await import("@/lib/stripe-admin");
    const creds = await stripeCredentials().catch(() => null);
    if (!creds?.ok) return { ok: false, error: "Stripe is not connected. Nothing was charged." };
    const opened = await openStripeOneTimeCheckout({
      secret: creds.secret,
      mode: creds.mode,
      amountCents: input.amountCents,
      name: input.title.slice(0, 120),
      successUrl: input.successUrl,
      cancelUrl: input.backUrl,
      customerEmail: input.email || undefined,
      metadata: input.metadata,
    });
    return opened.ok ? { ok: true, gateway: family, ref: opened.id, url: opened.url } : opened;
  }
  if (family === "airwallex") {
    const { openAirwallexOrderCheckout } = await import("@/lib/providers/airwallex-peer");
    return openAirwallexOrderCheckout(input);
  }
  if (family === "kora") {
    // Kora keeps its own charge row per order, so it knows which of our orders a payment is for.
    const target =
      input.metadata.purpose === "featured_placement" && input.metadata.placementId
        ? { purpose: "featured" as const, objectId: input.metadata.placementId }
        : input.metadata.purpose === "campaign_page_credit" && input.metadata.creditId
          ? { purpose: "campaign_credit" as const, objectId: input.metadata.creditId }
          : null;
    if (!target) return { ok: false, error: "Kora can't take this payment yet. Nothing was charged." };
    const { openKoraCheckout } = await import("@/lib/providers/kora-checkout");
    const opened = await openKoraCheckout({
      purpose: target.purpose,
      objectId: target.objectId,
      userId: input.metadata.userId,
      amountCents: input.amountCents,
      currency: input.currency,
      countryCode: input.countryCode,
      title: input.title,
      email: input.email,
      redirectUrl: input.successUrl,
    });
    return opened.ok ? { ok: true, gateway: "kora", ref: opened.reference, url: opened.url } : opened;
  }
  return { ok: false, error: "This gateway can't take this payment yet. Nothing was charged." };
}

/** Read an order checkout back from its gateway: paid or not, with the amount the gateway holds. */
export async function readOrderCheckout(gateway: string, input: { ref: string; amountCents: number; currency: string; captureKey: string; orderKey: string; orderId: string }): Promise<
  { ok: true; paid: false } | { ok: true; paid: true; paymentId: string; amountCents: number; currency: string } | { ok: false; result: string }
> {
  const { gatewayFamily } = await import("@/lib/payment-flows");
  const family = gatewayFamily(gateway);
  if (family === "stripe") {
    const { stripeCredentials, readStripeCheckoutSession } = await import("@/lib/stripe-admin");
    const creds = await stripeCredentials().catch(() => null);
    if (!creds?.ok) return { ok: false, result: "not_connected" };
    const session = await readStripeCheckoutSession(creds.secret, input.ref);
    if (!session) return { ok: false, result: "unreadable" };
    if (session.paymentStatus !== "paid" || session.metadata[input.orderKey] !== input.orderId) return { ok: true, paid: false };
    return { ok: true, paid: true, paymentId: session.id, amountCents: session.amountTotal ?? 0, currency: session.currency ?? input.currency };
  }
  if (family === "airwallex") {
    const { readAirwallexOrderCheckout } = await import("@/lib/providers/airwallex-peer");
    return readAirwallexOrderCheckout({ sessionId: input.ref, amountCents: input.amountCents, currency: input.currency, captureKey: input.captureKey });
  }
  if (family === "kora") {
    const { readKoraCharge } = await import("@/lib/providers/kora-checkout");
    const read = await readKoraCharge(input.ref);
    if (!read.ok) return { ok: false, result: read.result };
    if (!read.paid) return { ok: true, paid: false };
    return { ok: true, paid: true, paymentId: read.koraReference || input.ref, amountCents: read.row.amountCents, currency: read.row.currency };
  }
  return { ok: false, result: "not_supported" };
}

/** The order id in a gateway payment event posted to the marketplace webhook, if it is one of ours. */
export async function orderFromGatewayEvent(body: string, input: { prefix: string; metadataKey: string }) {
  const { airwallexOrderEvent } = await import("@/lib/providers/airwallex-peer");
  return airwallexOrderEvent(body, input);
}

/** Move collected fees or tax from the Collaboration account to Operations or Tax on a gateway. */
export async function moveOwnFunds(gateway: string, input: {
  kind: "fee_transfer" | "tax_transfer";
  toRole: "OPERATIONS" | "TAX";
  destination: string;
  amountCents: number;
  currency: string;
  ref: string;
  key: string;
  reference: string;
  chargeId?: string;
}) {
  if (gateway === "airwallex") {
    const { moveAirwallexPeerFunds } = await import("@/lib/providers/airwallex-peer");
    return moveAirwallexPeerFunds(input);
  }
  if (gateway === "stripe") {
    const { transferPlatformFunds } = await import("@/lib/stripe-release");
    return transferPlatformFunds(input);
  }
  if (gateway === "kora") {
    // Kora keeps one balance: the move is booked in the Influrios ledger, no money leaves Kora.
    const { bookKoraLedgerMove } = await import("@/lib/providers/kora-ledger");
    return bookKoraLedgerMove({ kind: input.kind, toRole: input.toRole, amountCents: input.amountCents, currency: input.currency, key: input.key, ref: input.ref, reference: input.reference });
  }
  return { ok: false as const, error: `Moving funds on ${gateway} is not connected.` };
}

/** "sandbox" when the gateway runs on test keys or a demo account, otherwise "live" (or "rejected"). */
export async function gatewayKeyMode(code: string): Promise<string> {
  const gateway = code.trim().toLowerCase();
  if (gateway === "stripe") {
    const { stripeBillingMode } = await import("@/lib/stripe-admin");
    const mode = await stripeBillingMode();
    return mode === "sandbox" ? "sandbox" : mode === "live" ? "live" : "rejected";
  }
  if (gateway === "airwallex") {
    const { loadAirwallexConfig, airwallexEnvironment } = await import("@/lib/providers/airwallex-config");
    const settings = await loadAirwallexConfig();
    if (!settings?.baseUrl) return "rejected";
    return airwallexEnvironment(settings.baseUrl) === "sandbox" ? "sandbox" : "live";
  }
  if (gateway === "kora") {
    const { loadKoraConfig } = await import("@/lib/providers/kora-config");
    const settings = await loadKoraConfig();
    if (!settings) return "rejected";
    return settings.environment === "sandbox" ? "sandbox" : "live";
  }
  return "rejected";
}
