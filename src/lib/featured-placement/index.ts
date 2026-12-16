/**
 * Featured placement add-on: settings, the influencer's offer, purchases on the routed gateway, free plan
 * days, admin placements and what the Featured row shows. A run starts only when the gateway confirms the
 * payment, once per payment, and the fee then moves to the Operations account like other one-off payments.
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import {
  addDays,
  featuredOrder,
  freeDaysLeft,
  monthStart,
  nextStart,
  parsePackages,
  planCanBuy,
  type FeaturedPackage,
  type FeaturedRun,
} from "@/lib/featured-placement/rules";

export const FEATURED_PURPOSE = "featured_placement";
export const FEATURED_CURRENCY = "USD";
/** An unpaid checkout older than this is closed. */
const PENDING_HOURS = 48;

export type FeaturedSettings = {
  enabled: boolean;
  maxSlots: number;
  showOnDiscover: boolean;
  showOnHome: boolean;
  label: string;
  buyerPlans: string[];
  packages: FeaturedPackage[];
  updatedBy: string;
  updatedAt: Date | null;
};

const DEFAULT_SETTINGS: FeaturedSettings = {
  enabled: false,
  maxSlots: 6,
  showOnDiscover: true,
  showOnHome: true,
  label: "Featured",
  buyerPlans: [],
  packages: [],
  updatedBy: "",
  updatedAt: null,
};

export async function getFeaturedSettings(): Promise<FeaturedSettings> {
  const row = await prisma.featuredPlacementSettings.findUnique({ where: { id: "default" } }).catch(() => null);
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    enabled: row.enabled,
    maxSlots: Math.max(1, row.maxSlots),
    showOnDiscover: row.showOnDiscover,
    showOnHome: row.showOnHome,
    label: row.label.trim() || DEFAULT_SETTINGS.label,
    buyerPlans: row.buyerPlans,
    packages: parsePackages(row.packages),
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

export async function saveFeaturedSettings(input: Omit<FeaturedSettings, "updatedBy" | "updatedAt">, actor: string) {
  const before = await getFeaturedSettings();
  const data = {
    enabled: input.enabled,
    maxSlots: input.maxSlots,
    showOnDiscover: input.showOnDiscover,
    showOnHome: input.showOnHome,
    label: input.label,
    buyerPlans: input.buyerPlans,
    packages: input.packages as unknown as Prisma.InputJsonValue,
    updatedBy: actor,
  };
  await prisma.$transaction([
    prisma.featuredPlacementSettings.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data }),
    prisma.auditLog.create({
      data: {
        actor,
        action: "featured_settings_saved",
        objectType: "FeaturedPlacementSettings",
        objectId: "default",
        before: { ...before, updatedAt: undefined } as never,
        after: { ...input } as never,
      },
    }),
  ]);
}

async function audit(actor: string, action: string, id: string, after: Record<string, unknown>) {
  await prisma.auditLog.create({ data: { actor: actor || "system", action, objectType: "FeaturedPlacement", objectId: id, after: after as never } }).catch(() => undefined);
}

/** Paid, plan and admin runs that have not ended. */
async function liveRuns(tx: Prisma.TransactionClient | typeof prisma, now: Date): Promise<FeaturedRun[]> {
  const rows = await tx.featuredPlacement.findMany({
    where: { status: "scheduled", endsAt: { gt: now } },
    select: { creatorSlug: true, startsAt: true, endsAt: true },
  });
  return rows.flatMap((row) => (row.startsAt && row.endsAt ? [{ creatorSlug: row.creatorSlug, startsAt: row.startsAt, endsAt: row.endsAt }] : []));
}

// ---------- what the Featured row shows ----------

/** Slugs for the Featured row: running paid/plan/admin runs (rotated per visit), then hand-picked ones. */
export async function featuredSlugs(where: "discover" | "home", now = new Date()): Promise<{ label: string; slugs: string[] }> {
  const settings = await getFeaturedSettings();
  const [running, handPicked] = await Promise.all([
    settings.enabled && (where === "discover" ? settings.showOnDiscover : settings.showOnHome)
      ? prisma.featuredPlacement
          .findMany({ where: { status: "scheduled", startsAt: { lte: now }, endsAt: { gt: now } }, orderBy: { startsAt: "asc" }, select: { creatorSlug: true } })
          .catch(() => [])
      : Promise.resolve([]),
    where === "discover"
      ? prisma.sponsoredPlacement.findMany({ where: { active: true }, orderBy: { createdAt: "asc" }, select: { creatorSlug: true } }).catch(() => [])
      : Promise.resolve([]),
  ]);
  return {
    label: settings.label,
    slugs: featuredOrder({
      running: running.map((row) => row.creatorSlug),
      handPicked: handPicked.map((row) => row.creatorSlug),
      seed: Math.floor(now.getTime() / 60_000),
    }),
  };
}

// ---------- the influencer's offer ----------

type CreatorRow = { slug: string; userId: string | null; planTier: string; locationCountry: string | null };

async function creatorFor(userId: string): Promise<CreatorRow | null> {
  const creator = await prisma.creator.findUnique({ where: { userId }, select: { slug: true, userId: true, planTier: true, locationCountry: true } }).catch(() => null);
  return creator ?? null;
}

async function planDaysTaken(slug: string, now: Date) {
  const rows = await prisma.featuredPlacement.findMany({
    where: { creatorSlug: slug, source: "plan", status: "scheduled", createdAt: { gte: monthStart(now) } },
    select: { days: true },
  });
  return rows.reduce((sum, row) => sum + row.days, 0);
}

export type FeaturedOffer = {
  settings: FeaturedSettings;
  slug: string;
  canBuy: boolean;
  packages: (FeaturedPackage & { startsAt: Date; startsNow: boolean })[];
  current: { startsAt: Date; endsAt: Date } | null;
  next: { startsAt: Date; endsAt: Date } | null;
  freeAllowance: number;
  freeLeft: number;
  freeStartsAt: Date | null;
};

/** What the Get featured card shows. Null when the add-on is off or the account has no influencer card. */
export async function featuredOfferFor(userId: string, now = new Date()): Promise<FeaturedOffer | null> {
  const settings = await getFeaturedSettings();
  if (!settings.enabled) return null;
  const creator = await creatorFor(userId);
  if (!creator) return null;
  const { entitlementsForCreator } = await import("@/lib/entitlements-db");
  const { normalizePlanCode } = await import("@/lib/entitlements");
  const [limits, runs, taken, mine] = await Promise.all([
    entitlementsForCreator(creator),
    liveRuns(prisma, now),
    planDaysTaken(creator.slug, now),
    prisma.featuredPlacement.findMany({
      where: { creatorSlug: creator.slug, status: "scheduled", endsAt: { gt: now } },
      orderBy: { startsAt: "asc" },
      select: { startsAt: true, endsAt: true },
    }),
  ]);
  const plan = normalizePlanCode(creator.planTier) ?? "STARTER";
  const canBuy = planCanBuy(settings.buyerPlans, plan);
  const quote = (days: number) => nextStart({ now, days, slots: settings.maxSlots, runs, creatorSlug: creator.slug });
  const packages = canBuy
    ? settings.packages
        .filter((pkg) => pkg.active)
        .map((pkg) => {
          const startsAt = quote(pkg.days);
          return { ...pkg, startsAt, startsNow: startsAt.getTime() <= now.getTime() };
        })
    : [];
  const runsMine = mine.flatMap((row) => (row.startsAt && row.endsAt ? [{ startsAt: row.startsAt, endsAt: row.endsAt }] : []));
  const current = runsMine.find((row) => row.startsAt.getTime() <= now.getTime()) ?? null;
  const next = runsMine.find((row) => row.startsAt.getTime() > now.getTime()) ?? null;
  const freeAllowance = limits.featuredDaysMonthly;
  const freeLeft = freeDaysLeft(freeAllowance, taken);
  return {
    settings,
    slug: creator.slug,
    canBuy,
    packages,
    current,
    next,
    freeAllowance,
    freeLeft,
    freeStartsAt: freeLeft > 0 ? quote(freeLeft) : null,
  };
}

/** Book a run inside one locked transaction so two confirmations can't overfill the slots. */
async function bookRun(tx: Prisma.TransactionClient, input: { creatorSlug: string; days: number; now: Date; slots: number }) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('featured_placement_slots'))`;
  const runs = await liveRuns(tx, input.now);
  const startsAt = nextStart({ now: input.now, days: input.days, slots: input.slots, runs, creatorSlug: input.creatorSlug });
  return { startsAt, endsAt: addDays(startsAt, input.days) };
}

/** Start the influencer's free plan days for this month now (or at the next free spot). */
export async function startFreePlanDays(input: { userId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const offer = await featuredOfferFor(input.userId, now);
  if (!offer) return { ok: false as const, error: "Featured placement isn't available right now." };
  if (offer.freeLeft <= 0) return { ok: false as const, error: "Your plan has no free featured days left this month." };
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`featured_plan_${offer.slug}`}))`;
    const taken = await tx.featuredPlacement.aggregate({
      where: { creatorSlug: offer.slug, source: "plan", status: "scheduled", createdAt: { gte: monthStart(now) } },
      _sum: { days: true },
    });
    const left = freeDaysLeft(offer.freeAllowance, taken._sum.days ?? 0);
    if (left <= 0) return null;
    const booked = await bookRun(tx, { creatorSlug: offer.slug, days: left, now, slots: offer.settings.maxSlots });
    return tx.featuredPlacement.create({
      data: { creatorSlug: offer.slug, userId: input.userId, source: "plan", status: "scheduled", days: left, startsAt: booked.startsAt, endsAt: booked.endsAt, paidAt: now },
    });
  });
  if (!row) return { ok: false as const, error: "Your plan has no free featured days left this month." };
  await audit(input.userId, "featured_plan_days_used", row.id, { creatorSlug: row.creatorSlug, days: row.days, startsAt: row.startsAt, endsAt: row.endsAt });
  return { ok: true as const, id: row.id };
}

// ---------- purchases ----------

type Opened = { ok: true; gateway: string; ref: string; url: string } | { ok: false; error: string };

async function openStripe(input: { id: string; amountCents: number; title: string; email: string; successUrl: string; backUrl: string; userId: string }): Promise<Opened> {
  const { stripeCredentials, openStripeOneTimeCheckout } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials().catch(() => null);
  if (!creds?.ok) return { ok: false, error: "Stripe is not connected. Nothing was charged." };
  const opened = await openStripeOneTimeCheckout({
    secret: creds.secret,
    mode: creds.mode,
    amountCents: input.amountCents,
    name: input.title.slice(0, 120),
    successUrl: input.successUrl,
    cancelUrl: `${input.backUrl}?featuredError=${encodeURIComponent("Payment was cancelled. Nothing was charged.")}`,
    customerEmail: input.email || undefined,
    metadata: { purpose: FEATURED_PURPOSE, placementId: input.id, userId: input.userId },
  });
  return opened.ok ? { ok: true, gateway: "stripe", ref: opened.id, url: opened.url } : opened;
}

async function airwallexSession() {
  const { loadAirwallexConfig } = await import("@/lib/providers/airwallex-config");
  const settings = await loadAirwallexConfig().catch(() => null);
  if (!settings) return { ok: false as const, error: "Airwallex is not connected. Nothing was charged." };
  const { airwallexToken } = await import("@/lib/providers/airwallex");
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  if (!login.ok) return login;
  return { ok: true as const, baseUrl: settings.baseUrl, token: login.token };
}

async function openAirwallex(input: { id: string; amountCents: number; title: string; successUrl: string; backUrl: string }): Promise<Opened> {
  const session = await airwallexSession();
  if (!session.ok) return session;
  const { checkoutSessionBody, createAirwallexCheckoutSession, getAirwallexMainAccountId } = await import("@/lib/providers/airwallex");
  const main = await getAirwallexMainAccountId(session);
  if (!main.ok) return main;
  const base = checkoutSessionBody({
    holdingAccountId: main.accountId,
    requestId: `feat_${input.id}_${Date.now().toString(36)}`.slice(0, 64),
    fundingId: `feat_${input.id}`,
    amountMinor: input.amountCents,
    currency: FEATURED_CURRENCY,
    title: input.title,
    successUrl: input.successUrl,
    backUrl: input.backUrl,
  });
  const created = await createAirwallexCheckoutSession({ ...session, body: { ...base, metadata: { featuredPlacementId: input.id } } as unknown as typeof base });
  if (!created.ok) return created;
  return { ok: true, gateway: "airwallex", ref: created.sessionId, url: created.url };
}

/**
 * Open the routed gateway's payment page for one package. The run is booked only when the payment is
 * confirmed; the start date shown before paying is a quote and is worked out again at confirmation.
 */
export async function startFeaturedPurchase(input: {
  userId: string;
  email: string;
  packageId: string;
  returnUrl: string;
  /** Tests pass a stand-in for the gateway. */
  open?: (row: { id: string; amountCents: number; title: string; successUrl: string; backUrl: string; countryCode: string | null }) => Promise<Opened>;
}): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const offer = await featuredOfferFor(input.userId);
  if (!offer || !offer.canBuy) return { ok: false, error: "Featured placement isn't available on your plan." };
  const pkg = offer.packages.find((row) => row.id === input.packageId);
  if (!pkg) return { ok: false, error: "That package is no longer offered. Nothing was charged." };
  const creator = await creatorFor(input.userId);
  if (!creator) return { ok: false, error: "Publish your influencer card first." };
  // Only the checkout opened last can be paid; older unpaid ones are closed.
  await prisma.featuredPlacement.updateMany({ where: { userId: input.userId, status: "pending" }, data: { status: "cancelled" } });
  const row = await prisma.featuredPlacement.create({
    data: { creatorSlug: creator.slug, userId: input.userId, source: "purchase", packageId: pkg.id, packageName: pkg.name, days: pkg.days, amountCents: pkg.priceCents, currency: FEATURED_CURRENCY },
  });
  if (pkg.priceCents === 0) {
    const confirmed = await confirmFeaturedPayment({ placementId: row.id, gateway: "none", paymentRef: `free_${row.id}`, amountCents: 0, currency: FEATURED_CURRENCY });
    return confirmed.ok ? { ok: true, url: `${input.returnUrl}?featured=started` } : { ok: false, error: confirmed.error };
  }
  const title = `Influrios featured placement: ${pkg.name}`;
  const successUrl = `${input.returnUrl}?featured=paid`;
  let opened: Opened;
  if (input.open) {
    opened = await input.open({ id: row.id, amountCents: pkg.priceCents, title, successUrl, backUrl: input.returnUrl, countryCode: creator.locationCountry });
  } else {
    const { recordBlockedPayment, resolveGatewayFor } = await import("@/lib/payment-gateway-resolver");
    const choice = await resolveGatewayFor({ countryCode: creator.locationCountry, flow: "ONE_OFF" });
    if (!choice.ok) {
      await recordBlockedPayment({ countryCode: creator.locationCountry, flow: "ONE_OFF", error: choice.error, reference: `featured_${row.id}` });
      opened = { ok: false, error: choice.error };
    } else {
      const { gatewayFamily } = await import("@/lib/payment-flows");
      const family = gatewayFamily(choice.code);
      if (family === "stripe") opened = await openStripe({ id: row.id, amountCents: pkg.priceCents, title, email: input.email, successUrl, backUrl: input.returnUrl, userId: input.userId });
      else if (family === "airwallex") opened = await openAirwallex({ id: row.id, amountCents: pkg.priceCents, title, successUrl, backUrl: input.returnUrl });
      else opened = { ok: false, error: `${choice.name} can't take this payment yet. Nothing was charged.` };
    }
  }
  if (!opened.ok) {
    await prisma.featuredPlacement.update({ where: { id: row.id }, data: { status: "cancelled" } });
    return { ok: false, error: opened.error };
  }
  await prisma.featuredPlacement.update({ where: { id: row.id }, data: { gateway: opened.gateway, paymentRef: opened.ref } });
  await audit(input.userId, "featured_purchase_started", row.id, { creatorSlug: creator.slug, packageId: pkg.id, amountCents: pkg.priceCents, gateway: opened.gateway });
  return { ok: true, url: opened.url };
}

/**
 * The gateway confirmed a payment: book the run (once per placement). A payment below the price, or one
 * that lands after the checkout was closed, books nothing and is kept for a refund in the audit log.
 */
export async function confirmFeaturedPayment(input: {
  placementId: string;
  gateway: string;
  paymentRef: string;
  paymentId?: string;
  amountCents: number;
  currency: string;
  now?: Date;
}): Promise<{ ok: true; duplicate: boolean } | { ok: false; error: string }> {
  const now = input.now ?? new Date();
  const settings = await getFeaturedSettings();
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`featured_${input.placementId}`}))`;
    const row = await tx.featuredPlacement.findUnique({ where: { id: input.placementId } });
    if (!row) return { ok: false as const, error: "Featured placement not found." };
    if (row.status === "scheduled" || row.status === "refunded") return { ok: true as const, duplicate: true, row };
    if (row.status !== "pending") return { ok: false as const, error: "This checkout was closed; the payment is kept for a refund.", row };
    if (input.amountCents < row.amountCents || (row.amountCents > 0 && input.currency.toUpperCase() !== row.currency.toUpperCase())) {
      return { ok: false as const, error: "The payment is less than the package price; nothing was booked.", row };
    }
    const booked = await bookRun(tx, { creatorSlug: row.creatorSlug, days: row.days, now, slots: settings.maxSlots });
    const updated = await tx.featuredPlacement.update({
      where: { id: row.id },
      data: {
        status: "scheduled",
        startsAt: booked.startsAt,
        endsAt: booked.endsAt,
        paidAt: now,
        gateway: row.gateway || input.gateway,
        paymentRef: row.paymentRef || input.paymentRef,
        paymentId: input.paymentId ?? "",
      },
    });
    return { ok: true as const, duplicate: false, row: updated };
  });
  if (!result.ok) {
    await audit(input.gateway, "featured_payment_refused", input.placementId, { error: result.error, paymentRef: input.paymentRef, amountCents: input.amountCents });
    return { ok: false, error: result.error };
  }
  if (!result.duplicate) {
    const row = result.row;
    await audit(input.gateway, "featured_paid", row.id, { creatorSlug: row.creatorSlug, startsAt: row.startsAt, endsAt: row.endsAt, amountCents: row.amountCents });
    if (row.amountCents > 0 && row.gateway !== "none") {
      const { moveOneOffFee } = await import("@/lib/one-off-payments");
      await moveOneOffFee({ gateway: row.gateway, kind: "featured_placement", id: row.id, amountCents: row.amountCents, currency: row.currency, chargeId: row.paymentId || undefined }).catch(() => undefined);
    }
    if (row.userId) {
      const { syncAccountNotices } = await import("@/lib/account-notices");
      await syncAccountNotices(row.userId, [
        { kind: "featured_booked", sourceId: row.id, title: "Your featured placement is booked", detail: row.packageName || "Featured placement", href: "/creator" },
      ]).catch(() => undefined);
    }
  }
  return { ok: true, duplicate: result.duplicate };
}

/** Ask the gateway whether a pending checkout was paid (the payer came back, or the hourly sweep). */
export async function confirmFeaturedCheckout(placementId: string) {
  const row = await prisma.featuredPlacement.findUnique({ where: { id: placementId } });
  if (!row || row.status !== "pending" || !row.paymentRef) return { ok: true as const, result: row?.status ?? "unknown" };
  if (row.gateway === "stripe") {
    const { stripeCredentials, readStripeCheckoutSession } = await import("@/lib/stripe-admin");
    const creds = await stripeCredentials().catch(() => null);
    if (!creds?.ok) return { ok: false as const, result: "not_connected" };
    const session = await readStripeCheckoutSession(creds.secret, row.paymentRef);
    if (!session) return { ok: false as const, result: "unreadable" };
    if (session.paymentStatus !== "paid" || session.metadata.placementId !== row.id) return { ok: true as const, result: "unpaid" };
    const done = await confirmFeaturedPayment({ placementId: row.id, gateway: "stripe", paymentRef: session.id, amountCents: session.amountTotal ?? 0, currency: session.currency ?? FEATURED_CURRENCY });
    return { ok: done.ok, result: done.ok ? "paid" : "refused" };
  }
  if (row.gateway === "airwallex") {
    const session = await airwallexSession();
    if (!session.ok) return { ok: false as const, result: "not_connected" };
    const { getAirwallexCheckoutSession, getAirwallexPaymentIntent, captureAirwallexPaymentIntent } = await import("@/lib/providers/airwallex");
    const page = await getAirwallexCheckoutSession({ ...session, sessionId: row.paymentRef });
    if (!page.ok) return { ok: false as const, result: "unreadable" };
    if (!page.paymentIntentId) return { ok: true as const, result: "unpaid" };
    let intent = await getAirwallexPaymentIntent({ ...session, paymentIntentId: page.paymentIntentId });
    if (!intent.ok) return { ok: false as const, result: "unreadable" };
    if (intent.status === "REQUIRES_CAPTURE") {
      const captured = await captureAirwallexPaymentIntent({ ...session, paymentIntentId: intent.id, amountCents: row.amountCents, currency: row.currency, requestId: `featcap_${row.id}` });
      if (!captured.ok) return { ok: false as const, result: "capture_failed" };
      intent = await getAirwallexPaymentIntent({ ...session, paymentIntentId: intent.id });
      if (!intent.ok) return { ok: false as const, result: "unreadable" };
    }
    if (intent.status !== "SUCCEEDED") return { ok: true as const, result: "unpaid" };
    const done = await confirmFeaturedPayment({ placementId: row.id, gateway: "airwallex", paymentRef: row.paymentRef, paymentId: intent.id, amountCents: intent.amountCents, currency: intent.currency || row.currency });
    return { ok: done.ok, result: done.ok ? "paid" : "refused" };
  }
  return { ok: true as const, result: "not_supported" };
}

/** The member came back from the payment page: confirm their open checkouts. */
export async function confirmFeaturedCheckoutsFor(userId: string) {
  const open = await prisma.featuredPlacement.findMany({ where: { userId, status: "pending", paymentRef: { not: "" } }, select: { id: true }, take: 3, orderBy: { createdAt: "desc" } });
  for (const row of open) await confirmFeaturedCheckout(row.id).catch(() => undefined);
}

/** Hourly: confirm pending checkouts (backs up the webhook) and close ones left unpaid. */
export async function sweepFeaturedPayments(now = new Date()) {
  const cutoff = new Date(now.getTime() - PENDING_HOURS * 60 * 60 * 1000);
  const open = await prisma.featuredPlacement.findMany({ where: { status: "pending", paymentRef: { not: "" } }, select: { id: true, createdAt: true }, take: 50 });
  for (const row of open) {
    const checked = await confirmFeaturedCheckout(row.id).catch(() => ({ ok: false, result: "error" }));
    if (checked.result === "unpaid" && row.createdAt < cutoff) {
      await prisma.featuredPlacement.updateMany({ where: { id: row.id, status: "pending" }, data: { status: "cancelled" } });
    }
  }
  await prisma.featuredPlacement.updateMany({ where: { status: "pending", paymentRef: "", createdAt: { lt: cutoff } }, data: { status: "cancelled" } });
}

/** Airwallex webhook: a succeeded payment for a featured checkout (merchant order feat_<id>). */
export async function applyAirwallexFeaturedEvent(body: string) {
  let parsed: { id?: unknown; name?: unknown; data?: { object?: Record<string, unknown> } };
  try {
    parsed = JSON.parse(body);
  } catch {
    return { handled: false as const };
  }
  const object = parsed.data?.object ?? {};
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const order = String(object.merchant_order_id ?? "");
  const id = String(metadata.featuredPlacementId ?? (order.startsWith("feat_") ? order.slice(5) : ""));
  if (!id || !String(parsed.name ?? "").startsWith("payment_intent.")) return { handled: false as const };
  if (parsed.name !== "payment_intent.succeeded") return { handled: true as const, result: "ignored" };
  // The amount comes from Airwallex, read again, not from the event body alone.
  const checked = await confirmFeaturedCheckout(id).catch(() => ({ ok: false, result: "error" }));
  return { handled: true as const, result: checked.result };
}

// ---------- admin ----------

export async function adminAddFeatured(input: { creatorSlug: string; days: number; actor: string; now?: Date }) {
  const now = input.now ?? new Date();
  const slug = input.creatorSlug.trim();
  const { directoryHasCreator } = await import("@/lib/directory");
  if (!slug || !(await directoryHasCreator(slug))) return { ok: false as const, error: "That profile is not in the directory." };
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 365) return { ok: false as const, error: "Days must be a whole number from 1 to 365." };
  const settings = await getFeaturedSettings();
  const row = await prisma.$transaction(async (tx) => {
    const booked = await bookRun(tx, { creatorSlug: slug, days: input.days, now, slots: settings.maxSlots });
    return tx.featuredPlacement.create({ data: { creatorSlug: slug, source: "admin", status: "scheduled", days: input.days, startsAt: booked.startsAt, endsAt: booked.endsAt, paidAt: now } });
  });
  await audit(input.actor, "featured_admin_added", row.id, { creatorSlug: slug, days: input.days, startsAt: row.startsAt, endsAt: row.endsAt });
  return { ok: true as const, id: row.id };
}

/** End a run now. A queued run that has not started is removed from the schedule. */
export async function endFeatured(input: { id: string; actor: string; refunded?: boolean; now?: Date }) {
  const now = input.now ?? new Date();
  const row = await prisma.featuredPlacement.findUnique({ where: { id: input.id } });
  if (!row) return { ok: false as const, error: "Placement not found." };
  if (input.refunded && row.status !== "scheduled" && row.status !== "refunded") return { ok: false as const, error: "Only a paid placement can be marked refunded." };
  const endsAt = row.endsAt && row.endsAt < now ? row.endsAt : now;
  await prisma.featuredPlacement.update({
    where: { id: row.id },
    data: {
      status: input.refunded ? "refunded" : row.status === "pending" ? "cancelled" : row.status,
      endsAt: row.status === "scheduled" || input.refunded ? endsAt : row.endsAt,
      startsAt: row.startsAt && row.startsAt > endsAt ? endsAt : row.startsAt,
      endedBy: input.actor,
    },
  });
  await audit(input.actor, input.refunded ? "featured_refunded" : "featured_ended", row.id, { creatorSlug: row.creatorSlug, endedAt: endsAt });
  return { ok: true as const };
}

export async function listFeaturedForAdmin(now = new Date()) {
  const [running, queued, recent] = await Promise.all([
    prisma.featuredPlacement.findMany({ where: { status: "scheduled", startsAt: { lte: now }, endsAt: { gt: now } }, orderBy: { endsAt: "asc" } }),
    prisma.featuredPlacement.findMany({ where: { status: "scheduled", startsAt: { gt: now } }, orderBy: { startsAt: "asc" } }),
    prisma.featuredPlacement.findMany({
      where: { OR: [{ status: { in: ["pending", "cancelled", "refunded"] } }, { status: "scheduled", endsAt: { lte: now } }] },
      orderBy: { updatedAt: "desc" },
      take: 30,
    }),
  ]);
  return { running, queued, recent };
}
