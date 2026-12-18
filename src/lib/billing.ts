/**
 * Phase 6 / Phase L.4 — Monetization / billing. Plans change only after Stripe confirms payment.
 * Catalog covers Influencer Plus/Pro and Business Pro/Agency.
 * Checkout attempts live in Postgres (CheckoutAttempt). Plan truth is User /
 * Creator / SubscriptionState. One-time import from data/billing.json.
 */
import { promises as fs } from "fs";
import path from "path";
import { setBusinessPlan } from "@/lib/business";
import { prisma } from "@/lib/db";
import { confirmStripeCheckout, openStripeCheckout, stripeCredentials } from "@/lib/stripe-admin";
import type { BusinessPlanCode } from "@/lib/business-entitlements";
import { storedCreatorPlan, type PlanCode } from "@/lib/entitlements";
import {
  annualOfferKey,
  parseAnnualOfferInput,
  parsePlanAnnualDraft,
  recordChangeDecision,
  resolveRecurringOffer,
  writeBillingAnnualOffers,
  writeSharedAnnualOffer,
  type AnnualOfferRecord,
  type BillingInterval,
} from "@/lib/billing-interval";

export type BillingAudience = "creator" | "business";

export type BillingSku =
  | "creator_plus"
  | "creator_pro"
  | "business_pro"
  | "agency";

export type BillingProduct = {
  sku: BillingSku;
  audience: BillingAudience;
  name: string;
  priceLabel: string;
  /** Monthly amount in cents for Stripe Price (demo / future Price IDs) */
  amountCents: number;
  interval: "month";
  description: string;
  highlights: string[];
  creatorPlan?: PlanCode;
  businessPlan?: BusinessPlanCode;
  /** Optional live Stripe Price ID from env / dashboard */
  stripePriceEnv: string;
};

export const BILLING_CATALOG: BillingProduct[] = [
  {
    sku: "creator_plus",
    audience: "creator",
    name: "Influencer Plus",
    priceLabel: "$19/mo",
    amountCents: 1900,
    interval: "month",
    description: "Shortlink, standard QR, and collaboration requests.",
    highlights: [
      "Shortlink + standard QR",
      "Up to 3 specialties · 4 socials",
      "Request collab matches",
    ],
    creatorPlan: "PLUS",
    stripePriceEnv: "STRIPE_PRICE_CREATOR_PLUS",
  },
  {
    sku: "creator_pro",
    audience: "creator",
    name: "Influencer Pro",
    priceLabel: "$29/mo",
    amountCents: 2900,
    interval: "month",
    description: "Dynamic QR, media kit, advanced analytics.",
    highlights: [
      "Dynamic QR + NFC tag URL",
      "Priority collab tools",
      "Media kit + advanced analytics",
    ],
    creatorPlan: "PRO",
    stripePriceEnv: "STRIPE_PRICE_CREATOR_PRO",
  },
  {
    sku: "business_pro",
    audience: "business",
    name: "Business Pro",
    priceLabel: "$99/mo",
    amountCents: 9900,
    interval: "month",
    description: "Shortlists, fit insights, Intelligence, and exports.",
    highlights: [
      "100 shortlist · 50 inquiries/mo",
      "Fit insights + Intelligence",
      "Advanced Discover filters",
    ],
    businessPlan: "BUSINESS_PRO",
    stripePriceEnv: "STRIPE_PRICE_BUSINESS_PRO",
  },
  {
    sku: "agency",
    audience: "business",
    name: "Agency",
    priceLabel: "$349/mo",
    amountCents: 34900,
    interval: "month",
    description: "Agency workspace, managed matching, and higher limits.",
    highlights: [
      "500 shortlist · 200 inquiries/mo",
      "Managed matching + agency workspace",
      "Advanced Discover filters",
    ],
    businessPlan: "AGENCY",
    stripePriceEnv: "STRIPE_PRICE_AGENCY",
  },
];

export function getProduct(sku: string): BillingProduct | undefined {
  return BILLING_CATALOG.find((p) => p.sku === sku);
}

export function isBillingSku(value: string): value is BillingSku {
  return BILLING_CATALOG.some((product) => product.sku === value);
}

export type CheckoutSessionRecord = {
  id: string;
  sku: string;
  mode: "stripe" | "demo";
  status: "open" | "completed" | "canceled";
  customerEmail?: string;
  userId?: string;
  creatorSlug?: string;
  stripeSessionId?: string;
  billingInterval: BillingInterval;
  createdAt: string;
  completedAt?: string;
};

export type CreatorPlanOverride = {
  creatorSlug: string;
  plan: string;
  updatedAt: string;
  source: "checkout" | "admin" | "demo";
};

export type BillingStore = {
  sessions: CheckoutSessionRecord[];
  creatorOverrides: CreatorPlanOverride[];
  lastWebhookAt?: string;
};

const DATA_DIR = path.join(process.cwd(), "data");
const LEGACY_STORE_PATH = path.join(DATA_DIR, "billing.json");
const LEGACY_MIGRATED_PATH = path.join(DATA_DIR, "billing.json.migrated");
const LAST_WEBHOOK_KEY = "billing.lastWebhookAt";

function asSku(value: string): string | null {
  const trimmed = value.trim();
  if (isBillingSku(trimmed)) return trimmed;
  if (/^[A-Z][A-Z0-9_]{1,31}$/.test(trimmed)) return trimmed;
  return null;
}

function sessionFromRow(row: {
  id: string;
  sku: string;
  mode: string;
  status: string;
  customerEmail: string | null;
  userId: string | null;
  creatorSlug: string | null;
  stripeSessionId: string | null;
  billingInterval?: string | null;
  createdAt: Date;
  completedAt: Date | null;
}): CheckoutSessionRecord | null {
  const sku = asSku(row.sku);
  if (!sku) return null;
  const mode = row.mode === "stripe" ? "stripe" : "demo";
  const status =
    row.status === "completed" || row.status === "canceled" || row.status === "open"
      ? row.status
      : "open";
  return {
    id: row.id,
    sku,
    mode,
    status,
    customerEmail: row.customerEmail ?? undefined,
    userId: row.userId ?? undefined,
    creatorSlug: row.creatorSlug ?? undefined,
    stripeSessionId: row.stripeSessionId ?? undefined,
    billingInterval: row.billingInterval === "year" ? "year" : "month",
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString(),
  };
}

async function upsertAttempt(session: CheckoutSessionRecord) {
  await prisma.checkoutAttempt.upsert({
    where: { id: session.id },
    create: {
      id: session.id,
      sku: session.sku,
      mode: session.mode,
      status: session.status,
      customerEmail: session.customerEmail,
      userId: session.userId,
      creatorSlug: session.creatorSlug,
      stripeSessionId: session.stripeSessionId,
      billingInterval: session.billingInterval,
      createdAt: new Date(session.createdAt),
      completedAt: session.completedAt ? new Date(session.completedAt) : null,
    },
    update: {
      sku: session.sku,
      mode: session.mode,
      status: session.status,
      customerEmail: session.customerEmail,
      userId: session.userId,
      creatorSlug: session.creatorSlug,
      stripeSessionId: session.stripeSessionId,
      billingInterval: session.billingInterval,
      completedAt: session.completedAt ? new Date(session.completedAt) : null,
    },
  });
}

async function readLegacyBilling(): Promise<{
  sessions: CheckoutSessionRecord[];
  lastWebhookAt?: string;
} | null> {
  try {
    const raw = await fs.readFile(LEGACY_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<BillingStore>;
    const sessions = (parsed.sessions ?? [])
      .map((session) => {
        const sku = asSku(session.sku);
        if (!sku) return null;
        return {
          ...session,
          sku,
          billingInterval: session.billingInterval === "year" ? ("year" as const) : ("month" as const),
          mode: session.mode === "stripe" ? ("stripe" as const) : ("demo" as const),
          status:
            session.status === "completed" || session.status === "canceled"
              ? session.status
              : ("open" as const),
        };
      })
      .filter((session): session is CheckoutSessionRecord => Boolean(session));
    return {
      sessions,
      lastWebhookAt: typeof parsed.lastWebhookAt === "string" ? parsed.lastWebhookAt : undefined,
    };
  } catch {
    return null;
  }
}

async function markLegacyMigrated() {
  try {
    await fs.rename(LEGACY_STORE_PATH, LEGACY_MIGRATED_PATH);
  } catch {
    try {
      await fs.unlink(LEGACY_STORE_PATH);
    } catch {
      /* ignore */
    }
  }
}

async function migrateLegacyBillingOnce() {
  const count = await prisma.checkoutAttempt.count();
  if (count > 0) return;
  const legacy = await readLegacyBilling();
  if (!legacy) return;
  for (const session of legacy.sessions) {
    await upsertAttempt(session);
  }
  if (legacy.lastWebhookAt) {
    await prisma.platformSetting.upsert({
      where: { key: LAST_WEBHOOK_KEY },
      create: { key: LAST_WEBHOOK_KEY, value: legacy.lastWebhookAt },
      update: { value: legacy.lastWebhookAt },
    });
  }
  await markLegacyMigrated();
}

async function loadCreatorOverrides(): Promise<CreatorPlanOverride[]> {
  const creators = await prisma.creator.findMany({
    where: { planTier: { not: "STARTER" } },
    select: { slug: true, planTier: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return creators.flatMap((row) => {
    const plan = storedCreatorPlan(row.planTier);
    if (plan === "STARTER") return [];
    return [
      {
        creatorSlug: row.slug,
        plan,
        updatedAt: row.updatedAt.toISOString(),
        source: "checkout" as const,
      },
    ];
  });
}

async function loadLastWebhookAt(): Promise<string | undefined> {
  const row = await prisma.platformSetting.findUnique({ where: { key: LAST_WEBHOOK_KEY } });
  if (typeof row?.value === "string") return row.value;
  const job = await prisma.job.findFirst({
    where: { kind: "provider_webhook" },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return job?.createdAt.toISOString();
}

/** For the admin list only: a Stripe checkout page expires after 24 hours, so an older open one reads as expired. */
export function displayCheckoutStatus(session: CheckoutSessionRecord, now = Date.now()): CheckoutSessionRecord {
  if (session.status !== "open") return session;
  const age = now - new Date(session.createdAt).getTime();
  return age > 24 * 60 * 60 * 1000 ? { ...session, status: "canceled" } : session;
}

export async function getBillingStore(): Promise<BillingStore> {
  await migrateLegacyBillingOnce();
  const [rows, creatorOverrides, lastWebhookAt] = await Promise.all([
    prisma.checkoutAttempt.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    loadCreatorOverrides(),
    loadLastWebhookAt(),
  ]);
  return {
    sessions: rows
      .map(sessionFromRow)
      .filter((session): session is CheckoutSessionRecord => Boolean(session))
      .map(displayCheckoutStatus),
    creatorOverrides,
    lastWebhookAt,
  };
}

export async function getCheckoutAttempt(sessionId: string): Promise<CheckoutSessionRecord | null> {
  await migrateLegacyBillingOnce();
  const row = await prisma.checkoutAttempt.findUnique({ where: { id: sessionId } });
  return row ? sessionFromRow(row) : null;
}

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

const PRICE_ID = /^price_[A-Za-z0-9]+$/;

/**
 * Monthly Stripe price for a plan. The price created automatically from the admin plan amount wins;
 * the older hand-entered billing setting and env var are fallbacks for plans saved before that.
 */
export async function planMonthlyPriceId(sku: BillingSku, envName: string, planCode?: string | null) {
  if (planCode) {
    const { findActivePlan } = await import("@/lib/entitlements-db");
    const saved = await findActivePlan(planCode).catch(() => null);
    if (saved?.stripePriceId && PRICE_ID.test(saved.stripePriceId)) return saved.stripePriceId;
  }
  return billingPriceId(sku, envName);
}

export async function billingPriceId(sku: BillingSku, envName: string) {
  const row = await prisma.platformSetting.findUnique({ where: { key: "billing.prices" } }).catch(() => null);
  const stored =
    row?.value && typeof row.value === "object" && !Array.isArray(row.value)
      ? (row.value as Record<string, unknown>)[sku]
      : "";
  if (typeof stored === "string" && PRICE_ID.test(stored)) return stored;
  const fromEnv = process.env[envName] ?? "";
  return PRICE_ID.test(fromEnv) ? fromEnv : "";
}

export async function listBillingPriceIds(): Promise<Record<BillingSku, string>> {
  const row = await prisma.platformSetting.findUnique({ where: { key: "billing.prices" } }).catch(() => null);
  const value = row?.value && typeof row.value === "object" && !Array.isArray(row.value) ? (row.value as Record<string, unknown>) : {};
  const prices = {} as Record<BillingSku, string>;
  for (const product of BILLING_CATALOG) {
    const stored = value[product.sku];
    prices[product.sku] = typeof stored === "string" ? stored : "";
  }
  return prices;
}

const ANNUAL_KEY = "billing.annualOffers";
const ANNUAL_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;

export type AnnualOffer = AnnualOfferRecord;

function annualOfferFromStored(stored: unknown): AnnualOffer | null {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;
  const amountCents = (stored as { amountCents?: unknown }).amountCents;
  const priceId = (stored as { priceId?: unknown }).priceId;
  if (typeof amountCents !== "number" || typeof priceId !== "string") return null;
  const parsed = parseAnnualOfferInput({ amount: (amountCents / 100).toFixed(2), priceId });
  return parsed.ok ? parsed.offer : null;
}

export async function listAnnualOffers(): Promise<Partial<Record<string, AnnualOffer>>> {
  const row = await prisma.platformSetting.findUnique({ where: { key: ANNUAL_KEY } }).catch(() => null);
  const value = row?.value && typeof row.value === "object" && !Array.isArray(row.value) ? (row.value as Record<string, unknown>) : {};
  const offers: Partial<Record<string, AnnualOffer>> = {};
  for (const [sku, stored] of Object.entries(value)) {
    if (!ANNUAL_KEY_PATTERN.test(sku)) continue;
    const offer = annualOfferFromStored(stored);
    if (offer) offers[sku] = offer;
  }
  return offers;
}

async function readAnnualOfferStore(): Promise<Record<string, AnnualOffer>> {
  const offers = await listAnnualOffers();
  const store: Record<string, AnnualOffer> = {};
  for (const [sku, offer] of Object.entries(offers)) {
    if (offer) store[sku] = offer;
  }
  return store;
}

async function persistAnnualOffers(store: Record<string, AnnualOffer>) {
  await prisma.platformSetting.upsert({
    where: { key: ANNUAL_KEY },
    update: { value: store },
    create: { key: ANNUAL_KEY, value: store },
  });
}

async function monthlyPriceIdsForAnnual(planOrSku: string, formMonthlyPriceId: string) {
  const ids = [formMonthlyPriceId.trim()].filter(Boolean);
  const key = annualOfferKey(planOrSku);
  if (!isBillingSku(key)) return ids;
  const product = getProduct(key);
  if (!product) return ids;
  const checkoutId = await planMonthlyPriceId(product.sku, product.stripePriceEnv, product.creatorPlan ?? product.businessPlan);
  if (checkoutId && !ids.includes(checkoutId)) ids.push(checkoutId);
  return ids;
}

export async function saveAnnualOffers(
  drafts: Partial<Record<BillingSku, { amount: string; priceId: string }>>,
  monthlyPriceIds: Partial<Record<BillingSku, string>> = {},
) {
  const written = writeBillingAnnualOffers(
    await readAnnualOfferStore(),
    drafts,
    monthlyPriceIds,
    BILLING_CATALOG.map((product) => product.sku),
  );
  if (!written.ok) throw new Error(written.error);
  await persistAnnualOffers(written.store);
}

export async function validatePlanAnnualOffer(input: {
  planCode: string;
  amount: string;
  priceId: string;
  monthlyPriceId: string;
}) {
  const monthlyPriceIds = await monthlyPriceIdsForAnnual(input.planCode, input.monthlyPriceId);
  const parsed = parsePlanAnnualDraft({ amount: input.amount, priceId: input.priceId, monthlyPriceIds });
  if (!parsed.ok) throw new Error(parsed.error);
}

export async function savePlanAnnualOffer(input: {
  planCode: string;
  amount: string;
  priceId: string;
  monthlyPriceId: string;
}) {
  await validatePlanAnnualOffer(input);
  const monthlyPriceIds = await monthlyPriceIdsForAnnual(input.planCode, input.monthlyPriceId);
  const written = writeSharedAnnualOffer(await readAnnualOfferStore(), input.planCode, {
    amount: input.amount,
    priceId: input.priceId,
    monthlyPriceIds,
  });
  if (!written.ok) throw new Error(written.error);
  await persistAnnualOffers(written.store);
  return written.offer;
}

export async function recurringOfferFor(sku: string, interval: BillingInterval) {
  const product = getProduct(sku);
  const { findActivePlan } = await import("@/lib/entitlements-db");
  const planCode = product?.creatorPlan ?? product?.businessPlan ?? sku;
  const saved = planCode ? await findActivePlan(planCode) : null;
  const monthlyAmount = saved ? saved.amountCents : product?.amountCents ?? 0;
  const monthlyPrice = product ? await planMonthlyPriceId(product.sku, product.stripePriceEnv, planCode) : saved?.stripePriceId ?? "";
  const offers = await listAnnualOffers();
  const annualKey = annualOfferKey(product?.sku ?? planCode);
  const annual = annualKey ? offers[annualKey] ?? null : null;
  return resolveRecurringOffer({
    sku,
    interval,
    monthly: monthlyAmount > 0 ? { amountCents: monthlyAmount, priceId: monthlyPrice, currency: "USD" } : null,
    annual,
  });
}

export async function saveBillingPriceIds(prices: Partial<Record<BillingSku, string>>) {
  const next: Record<string, string> = {};
  for (const product of BILLING_CATALOG) {
    const trimmed = (prices[product.sku] ?? "").trim();
    if (trimmed && !PRICE_ID.test(trimmed)) throw new Error("A Stripe price id starts with price_.");
    if (trimmed) next[product.sku] = trimmed;
  }
  await prisma.platformSetting.upsert({
    where: { key: "billing.prices" },
    update: { value: next },
    create: { key: "billing.prices", value: next },
  });
}

function originIfUsable(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim().replace(/\/$/, "");
  if (!value) return null;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    const host = url.hostname.toLowerCase();
    // Docker standalone sets HOSTNAME=0.0.0.0 — never send browsers there.
    if (!host || host === "0.0.0.0" || host === "::" || host === "[::]") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Direct `process.env.NEXT_PUBLIC_*` is inlined at image build and ignores runtime Compose env. */
function readRuntimeEnv(name: string): string | undefined {
  const value = process.env[name];
  return typeof value === "string" ? value : undefined;
}

export function isPublicHttpsOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    if (
      !host ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.endsWith(".local")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function configuredOrigin(): string | null {
  return originIfUsable(readRuntimeEnv("NEXT_PUBLIC_APP_URL")) || originIfUsable(readRuntimeEnv("APP_URL"));
}

/**
 * Public site origin for redirects and OAuth return URLs.
 * Never returns `https://0.0.0.0:3000` (standalone Docker HOSTNAME).
 */
export function getAppOrigin(): string {
  return configuredOrigin() || "http://localhost:3000";
}

/**
 * Prefer NEXT_PUBLIC_APP_URL / APP_URL. Fall back to forwarded Host headers only when
 * they are not the Docker bind address.
 */
export function resolveAppOrigin(input?: { proto?: string | null; host?: string | null; fallback?: string | null }) {
  const fromEnv = configuredOrigin();
  if (fromEnv) return fromEnv;
  const proto = (input?.proto ?? "https").replace(/:$/, "") || "https";
  const host = (input?.host ?? "").split(",")[0]?.trim() ?? "";
  return (
    originIfUsable(`${proto}://${host}`) ||
    originIfUsable(input?.fallback) ||
    getAppOrigin()
  );
}

/** influrios.com and www.influrios.com share one OAuth callback. TikTok matches it exactly. */
export function canonicalOAuthOrigin(origin: string): string {
  try {
    const url = new URL(origin);
    const host = url.hostname.toLowerCase();
    if (host === "influrios.com" || host === "www.influrios.com") return "https://influrios.com";
    return url.origin;
  } catch {
    return origin.replace(/\/$/, "");
  }
}

/**
 * Origin placed in an OAuth redirect_uri.
 * A localhost or http env value must not override the public https host the browser used.
 * A request to influrios.com always uses https://influrios.com, even when the image was built without that env.
 */
export function oauthAppOrigin(input?: { proto?: string | null; host?: string | null }): string {
  const proto = (input?.proto ?? "https").replace(/:$/, "") || "https";
  const hostHeader = (input?.host ?? "").split(",")[0]?.trim() ?? "";
  const fromHost = originIfUsable(`${proto}://${hostHeader}`);
  if (fromHost) {
    const canonical = canonicalOAuthOrigin(fromHost);
    if (canonical === "https://influrios.com") return canonical;
  }
  const fromEnv = configuredOrigin();
  if (fromEnv && isPublicHttpsOrigin(fromEnv)) return canonicalOAuthOrigin(fromEnv);
  if (fromHost && isPublicHttpsOrigin(fromHost)) return canonicalOAuthOrigin(fromHost);
  return fromEnv || fromHost || getAppOrigin();
}

function newId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export type StartCheckoutResult =
  | { ok: true; mode: "stripe"; url: string; sessionId: string }
  | { ok: false; error: string };

/** Start Checkout. A plan changes only after Stripe confirms the session. */
export async function startCheckout(input: {
  sku: string;
  customerEmail?: string;
  creatorSlug?: string;
  userId?: string;
  automaticTax?: boolean;
  interval?: BillingInterval;
  taxPercent?: number | null;
  discount?: {
    code: string;
    discountCents: number;
    baseCents: number;
    countryCode: string;
    planCode: string;
    billingInterval: "month" | "year";
    percentBps: number | null;
    amountOffCents: number | null;
    version: number;
  } | null;
  /**
   * Pricing table for the payer's country. When set, the plan is charged inline at unitCents per period
   * (price with extras, before tax) and the passed-on fee is its own untaxed line.
   */
  pricing?: { unitCents: number; feeCents: number; feeName: string; opsCents: number } | null;
}): Promise<StartCheckoutResult> {
  const product = getProduct(input.sku);
  const { findActivePlan } = await import("@/lib/entitlements-db");
  let custom = product ? null : await findActivePlan(input.sku);
  if (!product && !custom) return { ok: false, error: "Unknown plan" };
  if (custom && custom.amountCents <= 0) {
    return { ok: false, error: "This plan has no monthly price. An admin assigns it." };
  }
  if (custom && !custom.stripePriceId) {
    // Create the plan's Stripe price from its Influrios amount, then read the plan again.
    const { ensurePlanStripePrices } = await import("@/lib/stripe-plan-prices");
    await ensurePlanStripePrices("checkout").catch(() => null);
    custom = await findActivePlan(input.sku);
  }
  const customPrice = custom?.stripePriceId && /^price_[A-Za-z0-9]+$/.test(custom.stripePriceId) ? custom.stripePriceId : "";
  if (custom && !customPrice) {
    return { ok: false, error: "This plan can't be bought right now because Stripe is not reachable. Please try again shortly. Nothing was charged." };
  }

  // P8: telemetry only — SKUs stay creator_* for Stripe metadata compatibility.
  if (product?.sku.startsWith("creator_")) {
    const { recordCreatorFieldDeprecation } = await import("@/lib/legacy-teardown");
    await recordCreatorFieldDeprecation({
      field: product.sku,
      source: "billing.startCheckout",
      actor: input.customerEmail ?? input.userId ?? "checkout",
    }).catch(() => null);
  }

  const creds = await stripeCredentials();
  if (!creds.ok) {
    if (creds.reason === "unreadable") {
      return {
        ok: false,
        error: "The saved Stripe secret could not be read. Re-save it on Payment gateways. Nothing was charged.",
      };
    }
    if (creds.reason === "rejected") {
      return {
        ok: false,
        error: "Use a valid Stripe secret key (sk_test_… or sk_live_…). Nothing was charged.",
      };
    }
    return { ok: false, error: "Stripe is not configured. Nothing was charged." };
  }

  await migrateLegacyBillingOnce();
  const sessionId = newId("cs");
  const createdAt = new Date().toISOString();

  if (creds.ok) {
    const interval: BillingInterval = input.interval === "year" ? "year" : "month";
    let resolved = await recurringOfferFor(input.sku, interval);
    if (!resolved.ok || (interval === "year" && resolved.offer.priceId === "")) {
      // A plan saved before Stripe was connected may not have its Stripe price yet: create it now and retry once.
      const { ensurePlanStripePrices } = await import("@/lib/stripe-plan-prices");
      await ensurePlanStripePrices("checkout").catch(() => null);
      resolved = await recurringOfferFor(input.sku, interval);
    }
    if (!resolved.ok) return { ok: false, error: `${resolved.reason} Nothing was charged.` };
    if (interval === "year" && resolved.offer.priceId === "" && !input.pricing) {
      return { ok: false, error: "Annual billing is not available for this plan. Nothing was charged." };
    }
    const priceId =
      interval === "year"
        ? resolved.offer.priceId
        : product
          ? await planMonthlyPriceId(product.sku, product.stripePriceEnv, product.creatorPlan ?? product.businessPlan)
          : customPrice;
    const amountCents = input.pricing ? input.pricing.unitCents : resolved.offer.amountCents;
    const pricingLines = input.pricing
      ? {
          inlinePrice: true,
          feeLine: input.pricing.feeCents > 0 ? { amountCents: input.pricing.feeCents, name: input.pricing.feeName } : null,
          subscriptionMetadata: { pricingFeeCents: String(input.pricing.feeCents), pricingOpsCents: String(input.pricing.opsCents) },
        }
      : {};
    const origin = getAppOrigin();
    let taxRateId = "";
    if (input.taxPercent != null && input.taxPercent > 0) {
      const { exclusiveStripeTaxRate } = await import("@/lib/stripe-admin");
      const rate = await exclusiveStripeTaxRate(creds.secret, input.taxPercent);
      if (!rate.ok) return { ok: false, error: rate.error };
      taxRateId = rate.id;
    }
    let couponId = "";
    if (input.discount && input.discount.billingInterval !== interval) {
      return { ok: false, error: "This code does not match the selected billing period. Nothing was charged." };
    }
    if (input.discount && input.discount.discountCents > 0) {
      const { createStripeOnceCoupon } = await import("@/lib/stripe-admin");
      const { findDiscountOffer, releaseDiscountReservation, reserveDiscountUse } = await import("@/lib/discount-store");
      const offer = await findDiscountOffer(input.discount.code);
      if (!offer || offer.version !== input.discount.version) {
        return { ok: false, error: "This code is not valid. Nothing was charged." };
      }
      const coupon = await createStripeOnceCoupon({
        secret: creds.secret,
        code: input.discount.code,
        version: offer.version,
        currency: "USD",
        percentBps: input.discount.percentBps,
        amountOffCents: input.discount.amountOffCents,
        idempotencyKey: `subscription-coupon:${sessionId}`,
      });
      if (!coupon.ok) return { ok: false, error: coupon.error };
      couponId = coupon.id;
      const reserved = await reserveDiscountUse({
        offer,
        accountId: input.userId || "",
        idempotencyKey: `subscription:${sessionId}`,
        now: createdAt,
        amountCents: input.discount.discountCents,
        baseCents: input.discount.baseCents,
        subjectKind: "subscription_checkout",
        subjectId: sessionId,
        context: {
          charge: "subscription",
          countryCode: input.discount.countryCode,
          currency: "USD",
          planCode: input.discount.planCode,
          billingInterval: input.discount.billingInterval,
        },
      });
      if (!reserved.ok) return { ok: false, error: reserved.reason };
      const openedAttempt = await openStripeCheckout({
        secret: creds.secret,
        mode: creds.mode,
        priceId,
        interval,
        amountCents,
        name: product?.name ?? custom!.name,
        description: product?.description ?? custom!.description ?? custom!.name,
        successUrl: `${origin}/billing/success?session_id={CHECKOUT_SESSION_ID}&local=${sessionId}`,
        cancelUrl: `${origin}/billing/cancel?local=${sessionId}`,
        customerEmail: input.customerEmail,
        metadata: {
          sku: product?.sku ?? custom!.code,
          billingInterval: interval,
          localSessionId: sessionId,
          creatorSlug: input.creatorSlug ?? "",
          userId: input.userId ?? "",
          discountCode: input.discount.code,
          discountReservationKey: `subscription:${sessionId}`,
          discountCents: String(input.discount.discountCents),
        },
        couponId,
        automaticTax: input.automaticTax === true && !taxRateId,
        taxRateId,
        ...pricingLines,
      });
      if (!openedAttempt.ok) {
        await releaseDiscountReservation(reserved.reservation.id, "abandoned");
        return openedAttempt;
      }
      await upsertAttempt({
        id: sessionId,
        sku: product?.sku ?? custom!.code,
        mode: "stripe",
        status: "open",
        customerEmail: input.customerEmail,
        userId: input.userId,
        creatorSlug: input.creatorSlug,
        stripeSessionId: openedAttempt.id,
        billingInterval: interval,
        createdAt,
      });
      return { ok: true, mode: "stripe", url: openedAttempt.url, sessionId };
    }
    const opened = await openStripeCheckout({
      secret: creds.secret,
      mode: creds.mode,
      priceId,
      interval,
      amountCents,
      name: product?.name ?? custom!.name,
      description: product?.description ?? custom!.description ?? custom!.name,
      successUrl: `${origin}/billing/success?session_id={CHECKOUT_SESSION_ID}&local=${sessionId}`,
      cancelUrl: `${origin}/billing/cancel?local=${sessionId}`,
      customerEmail: input.customerEmail,
      metadata: {
        sku: product?.sku ?? custom!.code,
        billingInterval: interval,
        localSessionId: sessionId,
        creatorSlug: input.creatorSlug ?? "",
        userId: input.userId ?? "",
      },
      automaticTax: input.automaticTax === true && !taxRateId,
      taxRateId,
      ...pricingLines,
    });
    if (!opened.ok) return opened;
    await upsertAttempt({
      id: sessionId,
      sku: product?.sku ?? custom!.code,
      mode: "stripe",
      status: "open",
      customerEmail: input.customerEmail,
      userId: input.userId,
      creatorSlug: input.creatorSlug,
      stripeSessionId: opened.id,
      billingInterval: interval,
      createdAt,
    });
    return { ok: true, mode: "stripe", url: opened.url, sessionId };
  }

  return { ok: false, error: "Stripe is not configured. Nothing was charged." };
}

export async function completeCheckout(sessionId: string, opts?: {
  creatorSlug?: string;
}): Promise<{ ok: true; product: { sku: string; name: string } } | { ok: false; error: string }> {
  const session = await getCheckoutAttempt(sessionId);
  if (!session) return { ok: false, error: "Checkout session not found" };
  const product = getProduct(session.sku);
  const plan = product ? null : await prisma.entitlementPlan.findUnique({ where: { code: session.sku } });
  const productName = product?.name ?? plan?.name ?? session.sku;
  if (session.status === "completed") {
    return { ok: true, product: { sku: session.sku, name: productName } };
  }
  if (!product && !plan) return { ok: false, error: "Unknown product on session" };

  if (session.mode !== "stripe" || !session.stripeSessionId) {
    return { ok: false, error: "Stripe has not confirmed this payment. Nothing was changed." };
  }
  const creds = await stripeCredentials();
  if (!creds.ok) {
    return { ok: false, error: "Stripe has not confirmed this payment. Nothing was changed." };
  }
  const confirmed = await confirmStripeCheckout({
    secret: creds.secret,
    mode: creds.mode,
    checkoutSessionId: session.stripeSessionId,
    localId: session.id,
  });
  if (!confirmed.ok) return confirmed;

  const slug = opts?.creatorSlug || session.creatorSlug || undefined;
  try {
    const { applyPlanOnce, checkoutEventId } = await import("@/lib/webhook-idempotency");
    await applyPlanOnce({
      provider: "stripe",
      eventId: checkoutEventId(session.id),
      eventType: "checkout.session.completed",
      sku: session.sku,
      userId: session.userId,
      creatorSlug: slug,
      // The Stripe subscription id, so plan changes and renewals can find it. The webhook keys the row
      // the same way, so both paths land on one row.
      externalId: confirmed.subscriptionId || session.stripeSessionId || session.id,
      billingInterval: session.billingInterval,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record the subscription.";
    return { ok: false, error: message };
  }

  session.status = "completed";
  session.completedAt = new Date().toISOString();
  await upsertAttempt(session);
  const { consumeDiscountReservation } = await import("@/lib/discount-store");
  await consumeDiscountReservation({
    idempotencyKey: `subscription:${session.id}`,
    settlementId: session.stripeSessionId || session.id,
    providerConfirmed: true,
  }).catch(() => null);

  const businessPlan = product?.businessPlan ?? (plan?.audience === "business" ? plan.code : undefined);
  if (businessPlan && session.userId) {
    const { getWorkspace } = await import("@/lib/business");
    const workspace = await getWorkspace(session.userId);
    await setBusinessPlan(businessPlan, workspace.businessId);
  }

  return { ok: true, product: { sku: session.sku, name: productName } };
}

/**
 * Ensure a CheckoutAttempt exists for a Stripe webhook when the open row was lost.
 * Uses Stripe metadata only — never invents a paid status without applyPlanOnce.
 */
export async function ensureStripeAttemptFromMetadata(input: {
  localId: string;
  sku: string;
  userId?: string;
  creatorSlug?: string;
  stripeSessionId?: string;
  billingInterval?: BillingInterval;
}): Promise<CheckoutSessionRecord | null> {
  const sku = asSku(input.sku);
  if (!sku) return null;
  const existing = await getCheckoutAttempt(input.localId);
  if (existing) return existing;
  const session: CheckoutSessionRecord = {
    id: input.localId,
    sku,
    mode: "stripe",
    status: "open",
    userId: input.userId || undefined,
    creatorSlug: input.creatorSlug || undefined,
    stripeSessionId: input.stripeSessionId,
    billingInterval: input.billingInterval === "year" ? "year" : "month",
    createdAt: new Date().toISOString(),
  };
  await upsertAttempt(session);
  return session;
}

export async function cancelCheckout(sessionId: string) {
  const session = await getCheckoutAttempt(sessionId);
  if (session && session.status === "open") {
    session.status = "canceled";
    await upsertAttempt(session);
    if (session.stripeSessionId) {
      const creds = await stripeCredentials();
      if (creds.ok) {
        const { readStripeCheckoutStatus } = await import("@/lib/stripe-admin");
        const state = await readStripeCheckoutStatus({ secret: creds.secret, checkoutSessionId: session.stripeSessionId });
        if (state.ok && state.status === "expired" && state.paymentStatus !== "paid" && state.paymentStatus !== "no_payment_required") {
          const { releaseDiscountByKey } = await import("@/lib/discount-store");
          await releaseDiscountByKey(`subscription:${session.id}`, "abandoned");
        }
      }
    }
  }
}

export async function getCreatorPlanOverride(slug: string): Promise<string | null> {
  const creator = await prisma.creator.findUnique({
    where: { slug },
    select: { planTier: true },
  });
  if (!creator) return null;
  const plan = storedCreatorPlan(creator.planTier);
  if (plan === "STARTER") return null;
  return plan;
}

/** Pending schedule only. The current price and plan stay until Stripe confirms the new period. */
export async function recordScheduledInterval(input: {
  providerConfirmed: boolean;
  externalId: string;
  pendingPriceId: string;
  pendingEffectiveAt: string;
  scheduleId: string;
}) {
  if (!recordChangeDecision({ providerConfirmed: input.providerConfirmed }).recorded) return { recorded: false as const };
  await prisma.subscriptionState.update({
    where: { provider_externalId: { provider: "stripe", externalId: input.externalId } },
    data: {
      pendingInterval: "year",
      pendingPriceId: input.pendingPriceId,
      pendingEffectiveAt: new Date(input.pendingEffectiveAt),
      scheduleId: input.scheduleId,
    },
  });
  return { recorded: true as const };
}

export async function clearScheduledInterval(input: { providerConfirmed: boolean; externalId: string }) {
  if (!recordChangeDecision({ providerConfirmed: input.providerConfirmed }).recorded) return { recorded: false as const };
  await prisma.subscriptionState.update({
    where: { provider_externalId: { provider: "stripe", externalId: input.externalId } },
    data: { pendingInterval: "", pendingPriceId: "", pendingEffectiveAt: null, scheduleId: "" },
  });
  return { recorded: true as const };
}

export async function markWebhookReceived() {
  const at = new Date().toISOString();
  await prisma.platformSetting.upsert({
    where: { key: LAST_WEBHOOK_KEY },
    create: { key: LAST_WEBHOOK_KEY, value: at },
    update: { value: at },
  });
}


type StripeRefRow = { id: string; provider: string; externalId: string };

/**
 * Older return-page confirmations saved the checkout session id (cs_) instead of the Stripe
 * subscription id (sub_), so plan changes could not find the subscription. This swaps in the real id.
 * When the webhook already saved a row under the sub_ id, that row is kept and the cs_ row is retired.
 */
export async function repairStripeSubscriptionRef<T extends StripeRefRow>(row: T): Promise<T> {
  if (row.provider !== "stripe" || !row.externalId.startsWith("cs_")) return row;
  const creds = await stripeCredentials();
  if (!creds.ok) return row;
  const { readCheckoutSubscriptionId } = await import("@/lib/stripe-admin");
  const subscriptionId = await readCheckoutSubscriptionId(creds.secret, row.externalId);
  if (!subscriptionId) return row;
  const existing = await prisma.subscriptionState.findUnique({
    where: { provider_externalId: { provider: "stripe", externalId: subscriptionId } },
  });
  if (existing) {
    await prisma.subscriptionState.update({ where: { id: row.id }, data: { status: "replaced" } });
    return existing as unknown as T;
  }
  await prisma.subscriptionState.update({ where: { id: row.id }, data: { externalId: subscriptionId } });
  return { ...row, externalId: subscriptionId };
}
