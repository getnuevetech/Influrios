/**
 * Kora collections: a hosted checkout (card, bank transfer, mobile money) for deals, plans, featured
 * placements, paired-collaboration fees and mentorship.
 *
 * Influrios prices in USD; Kora charges the payer's local currency. The USD amount is converted with the
 * admin FX rate (Admin → FX rates) and both are stored on a KoraCharge row with the rate used. A charge is
 * applied only from a signed Kora event or a read-back from Kora, and only when the local amount and
 * currency match what was asked.
 */
import { randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { quoteFx } from "@/lib/fx-share";
import { KORA_CURRENCY_BY_COUNTRY, koraRequest, type KoraEvent } from "@/lib/providers/kora";
import { loadKoraConfig } from "@/lib/providers/kora-config";
import type { KoraEventResult } from "@/lib/providers/kora-events";

export const KORA_PURPOSES = ["funding", "subscription", "featured", "peer", "mentorship", "intro_fee", "campaign_credit"] as const;
export type KoraPurpose = (typeof KORA_PURPOSES)[number];

/** An open checkout is reused for this long before a fresh one is opened. */
const REUSE_MINUTES = 30;
/** Open checkouts are read back from Kora for this long, then closed. */
const OPEN_HOURS = 72;

export function koraLocalCurrency(countryCode: string | null | undefined): string | null {
  const code = (countryCode ?? "").trim().toUpperCase() as keyof typeof KORA_CURRENCY_BY_COUNTRY;
  return KORA_CURRENCY_BY_COUNTRY[code] ?? null;
}

/** The local amount for an app amount. Same currency: unchanged. USD: the admin FX rate. Otherwise refused. */
export function koraLocalAmount(input: { amountCents: number; currency: string; localCurrency: string; minorPerUsd: number | null }):
  | { ok: true; localMinor: number; minorPerUsd: number }
  | { ok: false; error: string } {
  const currency = input.currency.trim().toUpperCase();
  const local = input.localCurrency.trim().toUpperCase();
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) return { ok: false, error: "Nothing to charge." };
  if (currency === local) return { ok: true, localMinor: input.amountCents, minorPerUsd: 100 };
  if (currency !== "USD") return { ok: false, error: `Kora can't convert ${currency} to ${local}. Nothing was charged.` };
  const quote = quoteFx({ usdCents: input.amountCents, currency: local, minorPerUsd: input.minorPerUsd });
  if (!quote.ok) return { ok: false, error: quote.error.replace("Nothing was funded.", "Nothing was charged.") };
  return { ok: true, localMinor: quote.convertedMinor, minorPerUsd: quote.minorPerUsd };
}

/** True when a Kora payment covers the charge: same local currency and at least the local amount. */
export function koraPaymentCovers(row: { localCurrency: string; localMinor: number }, paid: { amount: number; currency: string }) {
  if (paid.currency.trim().toUpperCase() !== row.localCurrency.trim().toUpperCase()) return false;
  return Math.round(paid.amount * 100) >= row.localMinor;
}

/** The admin's split rule for this kind of payment. Deal money is never split: it stays held until payout. */
export function koraSplitFor(purpose: KoraPurpose, settings: { splitSubscription: string; splitOneOff: string }) {
  if (purpose === "funding") return "";
  if (purpose === "subscription") return settings.splitSubscription;
  return settings.splitOneOff;
}

function newReference(purpose: KoraPurpose) {
  return `inf_${purpose.slice(0, 4)}_${randomBytes(9).toString("hex")}`;
}

function appOrigin() {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "http://localhost:3000").trim().replace(/\/$/, "");
}

export type KoraCheckoutInput = {
  purpose: KoraPurpose;
  objectId: string;
  userId?: string;
  /** In the app's currency (normally USD). */
  amountCents: number;
  currency: string;
  /** The payer's country decides the local currency. */
  countryCode: string | null | undefined;
  title: string;
  email: string;
  name?: string;
  redirectUrl: string;
  fetchImpl?: typeof fetch;
};

/** Opens (or reuses) Kora's hosted checkout. Marks nothing paid. */
export async function openKoraCheckout(
  input: KoraCheckoutInput,
): Promise<{ ok: true; reference: string; url: string; localCurrency: string; localMinor: number } | { ok: false; error: string }> {
  const settings = await loadKoraConfig().catch(() => null);
  if (!settings) return { ok: false, error: "Kora is not connected. Nothing was charged." };
  const email = input.email.trim();
  if (!email) return { ok: false, error: "Kora needs the payer's email. Nothing was charged." };
  const localCurrency = koraLocalCurrency(input.countryCode);
  if (!localCurrency) return { ok: false, error: "Kora takes payments in Nigeria, Ghana, Kenya and South Africa. Nothing was charged." };
  const currency = input.currency.trim().toUpperCase();

  const reusable = await prisma.koraCharge.findFirst({
    where: {
      purpose: input.purpose,
      objectId: input.objectId,
      status: "open",
      amountCents: input.amountCents,
      currency,
      localCurrency,
      checkoutUrl: { not: "" },
      createdAt: { gt: new Date(Date.now() - REUSE_MINUTES * 60_000) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (reusable) {
    return { ok: true, reference: reusable.reference, url: reusable.checkoutUrl, localCurrency, localMinor: reusable.localMinor };
  }

  const { savedOrMarketMinorPerUsd } = await import("@/lib/wise-quote");
  const minorPerUsd = currency === "USD" ? await savedOrMarketMinorPerUsd(localCurrency) : null;
  const local = koraLocalAmount({
    amountCents: input.amountCents,
    currency,
    localCurrency,
    minorPerUsd,
  });
  if (!local.ok) return local;

  const reference = newReference(input.purpose);
  const split = koraSplitFor(input.purpose, settings);
  await prisma.koraCharge.create({
    data: {
      reference,
      purpose: input.purpose,
      objectId: input.objectId,
      userId: input.userId ?? "",
      amountCents: input.amountCents,
      currency,
      localCurrency,
      localMinor: local.localMinor,
      minorPerUsd: local.minorPerUsd,
    },
  });
  const opened = await koraRequest<{ checkout_url?: string; reference?: string }>({
    baseUrl: settings.baseUrl,
    key: settings.secretKey,
    method: "POST",
    path: "charges/initialize",
    fetchImpl: input.fetchImpl,
    body: {
      reference,
      amount: local.localMinor / 100,
      currency: localCurrency,
      narration: input.title.slice(0, 100),
      redirect_url: input.redirectUrl,
      notification_url: `${appOrigin()}/api/marketplace/webhook`,
      customer: { email, ...(input.name?.trim() ? { name: input.name.trim().slice(0, 80) } : {}) },
      metadata: { purpose: input.purpose, object_id: input.objectId.slice(0, 50) },
      ...(split ? { split_reference: split } : {}),
    },
  });
  const url = opened.ok ? (opened.data?.checkout_url ?? "").trim() : "";
  if (!opened.ok || !url.startsWith("https://")) {
    const error = opened.ok ? "Kora did not return a checkout page." : opened.error;
    await prisma.koraCharge.update({ where: { reference }, data: { status: "failed", failureReason: error.slice(0, 300) } }).catch(() => undefined);
    return { ok: false, error: `${error} Nothing was charged.` };
  }
  await prisma.koraCharge.update({ where: { reference }, data: { checkoutUrl: url } });
  return { ok: true, reference, url, localCurrency, localMinor: local.localMinor };
}

/** Ask Kora about one charge. Paid only when Kora says success and the amount and currency cover it. */
export async function readKoraCharge(reference: string, fetchImpl?: typeof fetch) {
  const row = await prisma.koraCharge.findUnique({ where: { reference } });
  if (!row) return { ok: false as const, result: "unknown_charge" };
  const settings = await loadKoraConfig().catch(() => null);
  if (!settings) return { ok: false as const, result: "not_connected" };
  const read = await koraRequest<{ status?: string; amount?: number | string; amount_paid?: number | string; currency?: string; payment_reference?: string }>({
    baseUrl: settings.baseUrl,
    key: settings.secretKey,
    method: "GET",
    path: `charges/${encodeURIComponent(reference)}`,
    fetchImpl,
  });
  if (!read.ok) return { ok: false as const, result: "unreadable" };
  const status = String(read.data?.status ?? "").toLowerCase();
  if (status === "failed") return { ok: true as const, row, paid: false as const, failed: true };
  if (status !== "success") return { ok: true as const, row, paid: false as const, failed: false };
  const amount = Number(read.data?.amount_paid ?? read.data?.amount ?? 0);
  const currency = String(read.data?.currency ?? "");
  if (!koraPaymentCovers(row, { amount, currency })) return { ok: true as const, row, paid: false as const, failed: false, short: true };
  return { ok: true as const, row, paid: true as const, koraReference: String(read.data?.payment_reference ?? "") };
}

type ChargeRow = NonNullable<Awaited<ReturnType<typeof prisma.koraCharge.findUnique>>>;

/** Apply a covered payment to what it paid for. Every target is idempotent, so a repeat is harmless. */
export async function applyKoraChargePaid(row: ChargeRow, koraReference: string): Promise<{ ok: true; result: string } | { ok: false; error: string }> {
  const applied = await applyToPurpose(row, koraReference);
  if (!applied.ok) {
    await prisma.auditLog
      .create({ data: { actor: "kora", action: "kora_charge_not_applied", objectType: "KoraCharge", objectId: row.reference, after: { error: applied.error } } })
      .catch(() => undefined);
    return applied;
  }
  await prisma.koraCharge.updateMany({
    where: { reference: row.reference, status: { not: "paid" } },
    data: { status: "paid", paidAt: new Date(), koraReference: koraReference.slice(0, 120) },
  });
  return applied;
}

async function applyToPurpose(row: ChargeRow, koraReference: string): Promise<{ ok: true; result: string } | { ok: false; error: string }> {
  const paymentId = koraReference || row.reference;
  switch (row.purpose) {
    case "funding": {
      const { applyMarketplaceEvent } = await import("@/lib/marketplace-ledger");
      const held = await applyMarketplaceEvent({
        provider: "kora",
        eventId: `kora:charge:${row.reference}`,
        eventType: "funding.held",
        fundingId: row.objectId,
        amountCents: row.amountCents,
      });
      if (!held.applied && held.result !== "duplicate") return { ok: false, error: "The deal payment was not held." };
      await prisma.collaborationFunding
        .updateMany({ where: { id: row.objectId, providerPaymentId: null }, data: { providerPaymentId: row.reference } })
        .catch(() => undefined);
      return { ok: true, result: held.result === "duplicate" ? "duplicate" : "held" };
    }
    case "subscription": {
      const { chargePaid } = await import("@/lib/subscription-charges");
      const paid = await chargePaid({ chargeId: row.objectId, eventId: `kora:${row.reference}`, paymentId, totalCents: row.amountCents, currency: row.currency });
      return paid.ok ? { ok: true, result: paid.result } : { ok: false, error: `Plan payment not applied (${paid.result}).` };
    }
    case "featured": {
      const { confirmFeaturedPayment } = await import("@/lib/featured-placement");
      const done = await confirmFeaturedPayment({ placementId: row.objectId, gateway: "kora", paymentRef: row.reference, paymentId, amountCents: row.amountCents, currency: row.currency });
      return done.ok ? { ok: true, result: done.duplicate ? "duplicate" : "booked" } : { ok: false, error: done.error };
    }
    case "peer": {
      const { confirmPeerPayment } = await import("@/lib/peer-collaboration");
      const done = await confirmPeerPayment({ memberId: row.objectId, gateway: "kora", paymentRef: row.reference, chargeId: paymentId });
      return done.ok ? { ok: true, result: "paid" } : { ok: false, error: done.error };
    }
    case "mentorship": {
      const { confirmMentorshipPayment } = await import("@/lib/mentorship");
      const done = await confirmMentorshipPayment({ requestId: row.objectId, checkoutRef: row.reference, provider: "kora" });
      return done.ok ? { ok: true, result: "paid" } : { ok: false, error: done.error };
    }
    case "intro_fee": {
      const { applyIntroFeeFromWebhook } = await import("@/lib/managed-matching");
      const intro = await prisma.managedIntro.findUnique({ where: { id: row.objectId }, select: { feeIntentRef: true } });
      if (!intro?.feeIntentRef) return { ok: false, error: "This intro fee has no quote." };
      const done = await applyIntroFeeFromWebhook({ intentRef: intro.feeIntentRef, paymentId: row.reference, eventId: `kora:${row.reference}` });
      return done.ok ? { ok: true, result: done.duplicate ? "duplicate" : "paid" } : { ok: false, error: done.error };
    }
    case "campaign_credit": {
      const { confirmPendingCampaignCredit } = await import("@/lib/campaign-pages/purchase");
      const done = await confirmPendingCampaignCredit({ creditId: row.objectId, paymentRef: row.reference, amountCents: row.amountCents, currency: row.currency });
      return done.ok ? { ok: true, result: done.duplicate ? "duplicate" : "paid" } : { ok: false, error: done.error };
    }
    default:
      return { ok: false, error: `Unknown Kora charge purpose ${row.purpose}.` };
  }
}

/** Signed charge.* events. The event amount must cover the stored local amount. */
export async function koraChargeEventHandler(event: KoraEvent): Promise<KoraEventResult> {
  if (!event.event.startsWith("charge.")) return { handled: false };
  const refs = [event.reference, event.merchantReference].filter(Boolean);
  const row = await prisma.koraCharge.findFirst({ where: { reference: { in: refs } } });
  if (!row) return { handled: false };
  if (event.event === "charge.failed" || event.status === "failed") {
    await prisma.koraCharge.updateMany({ where: { reference: row.reference, status: "open" }, data: { status: "failed", failureReason: "Kora reported the payment failed." } });
    return { handled: true, ok: true, result: "failed" };
  }
  if (event.event !== "charge.success" && event.status !== "success") return { handled: true, ok: true, result: "ignored" };
  if (!koraPaymentCovers(row, { amount: event.amount, currency: event.currency })) {
    await prisma.auditLog
      .create({ data: { actor: "kora", action: "kora_payment_mismatch", objectType: "KoraCharge", objectId: row.reference, after: { amount: event.amount, currency: event.currency } } })
      .catch(() => undefined);
    return { handled: true, ok: true, result: "mismatch" };
  }
  const koraRef = event.reference !== row.reference ? event.reference : event.merchantReference;
  const applied = await applyKoraChargePaid(row, koraRef);
  return applied.ok ? { handled: true, ok: true, result: applied.result } : { handled: true, ok: false, error: applied.error };
}

/** Read one open charge back from Kora and apply it if paid. */
export async function confirmKoraCharge(reference: string) {
  const read = await readKoraCharge(reference);
  if (!read.ok) return { ok: false as const, result: read.result };
  if (read.row.status === "paid") return { ok: true as const, result: "duplicate" };
  if (!read.paid) {
    if (read.failed) await prisma.koraCharge.updateMany({ where: { reference, status: "open" }, data: { status: "failed" } });
    return { ok: true as const, result: read.failed ? "failed" : "unpaid" };
  }
  const applied = await applyKoraChargePaid(read.row, read.koraReference);
  return applied.ok ? { ok: true as const, result: applied.result } : { ok: false as const, result: "not_applied" };
}

/** The payer came back from Kora's page: confirm their open charges. */
export async function confirmKoraChargesFor(userId: string) {
  if (!userId) return;
  const open = await prisma.koraCharge.findMany({ where: { userId, status: "open" }, select: { reference: true }, take: 5, orderBy: { createdAt: "desc" } });
  for (const row of open) await confirmKoraCharge(row.reference).catch(() => undefined);
}

/** Hourly: back up the webhook for open charges, and close ones left unpaid. */
export async function sweepKoraCharges(now = new Date()) {
  const cutoff = new Date(now.getTime() - OPEN_HOURS * 3_600_000);
  const open = await prisma.koraCharge.findMany({
    where: { status: "open", checkoutUrl: { not: "" }, createdAt: { gt: cutoff, lt: new Date(now.getTime() - 5 * 60_000) } },
    select: { reference: true },
    take: 50,
  });
  for (const row of open) await confirmKoraCharge(row.reference).catch(() => undefined);
  await prisma.koraCharge.updateMany({ where: { status: "open", createdAt: { lt: cutoff } }, data: { status: "cancelled" } });
}
