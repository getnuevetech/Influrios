/**
 * Collab OS P7 — Influencer Mentorship (acquisition-adjacent).
 * Community mentoring by default. Paid mentoring is feature-flagged and must never
 * mix into the Collaboration account unless explicitly enabled.
 */
import { getCollabControlPlane, mentorshipEligibilityOk } from "@/lib/collab-control-plane";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { productSwitch } from "@/lib/product-switches";
import { computePayoutReadiness } from "@/lib/payout-readiness";
import {
  createAirwallexMentorshipIntent,
  airwallexToken,
  parseAirwallexMentorshipWebhook,
  verifyAirwallexWebhook,
} from "@/lib/providers/airwallex";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";
import { openStripeOneTimeCheckout, stripeCredentials } from "@/lib/stripe-admin";

export const MENTORSHIP_STATUSES = ["pending", "accepted", "declined", "cancelled"] as const;
export type MentorshipRequestStatus = (typeof MENTORSHIP_STATUSES)[number];

export const MENTORSHIP_AVAILABILITY = ["open", "paused", "closed"] as const;
export type MentorshipAvailability = (typeof MENTORSHIP_AVAILABILITY)[number];

/** Display band for acquisition copy (Terminology / Collab OS §2.4). */
export type InfluencerExperienceBand = "emerging" | "experienced";

export const EXPERIENCE_BAND_LABELS: Record<InfluencerExperienceBand, string> = {
  emerging: "Emerging Influencer",
  experienced: "Experienced Influencer",
};

/** Followers at or above this count read as Experienced in mentorship UI. */
export const EXPERIENCED_FOLLOWERS_THRESHOLD = 10_000;

export function experienceBandFromFollowers(followers: number): InfluencerExperienceBand {
  const n = Number.isFinite(followers) ? Math.max(0, Math.floor(followers)) : 0;
  return n >= EXPERIENCED_FOLLOWERS_THRESHOLD ? "experienced" : "emerging";
}

export function totalFollowersFromSocials(socials: { followers?: number | null }[]): number {
  return socials.reduce((sum, row) => sum + (Number.isFinite(row.followers) ? Math.max(0, Number(row.followers)) : 0), 0);
}

/** Availability and mentee cap are stored only when they were entered. */
export function mentorProfileFields(input: {
  headline?: string;
  boundaries?: string;
  niches?: string[];
  availability?: string | null;
  maxActiveMentees?: number | string | null;
}):
  | {
      ok: true;
      headline: string;
      boundaries: string;
      niches: string[];
      availability: MentorshipAvailability;
      maxActiveMentees: number;
    }
  | { ok: false; error: string } {
  const availability = (input.availability ?? "").trim();
  if (!(MENTORSHIP_AVAILABILITY as readonly string[]).includes(availability)) {
    return { ok: false, error: "Choose availability." };
  }
  const maxText = input.maxActiveMentees == null ? "" : String(input.maxActiveMentees).trim();
  if (!/^[1-9]\d*$/.test(maxText)) {
    return { ok: false, error: "Enter a maximum number of active mentees." };
  }
  const maxActive = Number(maxText);
  if (maxActive < 1 || maxActive > 20) {
    return { ok: false, error: "Enter a maximum number of active mentees." };
  }
  return {
    ok: true,
    headline: (input.headline ?? "").trim().slice(0, 160),
    boundaries: (input.boundaries ?? "").trim().slice(0, 800),
    niches: (input.niches ?? []).map((n) => n.trim()).filter(Boolean).slice(0, 12),
    availability: availability as MentorshipAvailability,
    maxActiveMentees: maxActive,
  };
}

/**
 * Hard invariant: mentorship money never enters the Collaboration account unless paid mentoring is on.
 * Community mentoring always returns isolated.
 */
export function mentorshipFundsIsolated(input: {
  paidMentoringEnabled: boolean;
  paidRequested: boolean;
}): { ok: true; usesCollaborationHolding: false } | { ok: false; error: string } {
  if (input.paidRequested && !input.paidMentoringEnabled) {
    return {
      ok: false,
      error: "Paid mentoring is off. Community mentorship cannot request paid sessions.",
    };
  }
  // Even when paid mentoring is enabled, this module does not route into collab holding.
  return { ok: true, usesCollaborationHolding: false };
}

export async function paidMentoringEnabled() {
  return productSwitch("paid_mentoring");
}

/**
 * Fallback price of one paid session, used only if the Pricing table has no mentorship row.
 * The live price is the Pricing table's mentorship row (country, else default). Confirmed only by the payment webhook.
 */
export const MENTORSHIP_SESSION_CENTS = 4900;

/** The paid session price for a mentee's country, from the Pricing table. */
export async function mentorshipSessionCents(countryCode?: string | null): Promise<number> {
  const { basePriceCents } = await import("@/lib/pricing/store");
  return basePriceCents({ productKey: "mentorship", period: "once", countryCode, fallbackCents: MENTORSHIP_SESSION_CENTS }).catch(() => MENTORSHIP_SESSION_CENTS);
}

function appOrigin() {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
    process.env.APP_URL?.replace(/\/$/, "") ||
    "http://localhost:3000"
  );
}

export async function confirmMentorshipPayment(input: {
  requestId: string;
  checkoutRef: string;
  provider: string;
}) {
  const refs = [input.checkoutRef, input.requestId].map((value) => value.trim()).filter(Boolean);
  const clash = await prisma.collaborationFunding.findFirst({ where: { id: { in: refs } } });
  if (clash) {
    return { ok: false as const, error: "Mentorship checkout cannot confirm a collaboration funding." };
  }
  const row = await prisma.mentorshipRequest.findUnique({ where: { id: input.requestId } });
  if (!row) return { ok: false as const, error: "Mentorship request not found." };
  if (row.checkoutRef && input.checkoutRef && row.checkoutRef !== input.checkoutRef) {
    return { ok: false as const, error: "Checkout reference does not match this mentorship request." };
  }
  if (row.paymentStatus === "paid") return { ok: true as const, duplicate: true };
  await prisma.mentorshipRequest.update({
    where: { id: row.id },
    data: {
      paymentStatus: "paid",
      paymentProvider: input.provider,
      checkoutRef: row.checkoutRef || input.checkoutRef,
    },
  });
  // The fee moves to Operations and the tax to Tax; if they can't yet, they stay listed as owing on Payment settings.
  const { moveOneOffFee } = await import("@/lib/one-off-payments");
  await moveOneOffFee({ gateway: input.provider, kind: "mentorship", id: row.id, amountCents: row.amountCents + row.extraCents, taxCents: row.taxCents, currency: "USD" }).catch(
    () => undefined,
  );
  return { ok: true as const, duplicate: false };
}

async function airwallexMentorshipCredentials() {
  const settings = await loadAirwallexConfig();
  if (!settings) return { ok: false as const, error: "Paid mentorship checkout is not configured. Nothing was charged." };
  const login = await airwallexToken({
    baseUrl: settings.baseUrl,
    clientId: settings.clientId,
    apiKey: settings.apiKey,
    loginAs: settings.holdingAccountId || undefined,
  });
  if (!login.ok) return login;
  return { ok: true as const, token: login.token, baseUrl: settings.baseUrl };
}

async function openPaidMentorshipCheckout(input: {
  requestId: string;
  /** Everything the buyer pays: base, extras, tax and the passed-on fee. */
  amountCents: number;
  /** The lines the buyer sees, for the checkout item name. */
  linesText?: string;
  customerEmail?: string;
  userId?: string;
  countryCode?: string | null;
}) {
  const origin = appOrigin();
  const { recordBlockedPayment, resolveGatewayFor } = await import("@/lib/payment-gateway-resolver");
  const choice = await resolveGatewayFor({ countryCode: input.countryCode, flow: "ONE_OFF" });
  if (!choice.ok) {
    await recordBlockedPayment({ countryCode: input.countryCode, flow: "ONE_OFF", error: choice.error, reference: `mentorship:${input.requestId}` });
    return { ok: false as const, error: choice.error };
  }
  const { gatewayFamily } = await import("@/lib/payment-flows");
  const family = gatewayFamily(choice.code);
  const successUrl = `${origin}/mentorship?returned=1&request=${input.requestId}`;
  const cancelUrl = `${origin}/mentorship?error=${encodeURIComponent("Checkout was cancelled. Nothing was confirmed.")}`;
  const creds =
    family === "stripe"
      ? await stripeCredentials().catch(() => ({ ok: false as const, reason: "missing" as const }))
      : ({ ok: false as const, reason: "missing" as const });
  if (family === "stripe" && !creds.ok) return { ok: false as const, error: "Stripe is not connected. Nothing was charged." };
  if (creds.ok) {
    const opened = await openStripeOneTimeCheckout({
      secret: creds.secret,
      mode: creds.mode,
      amountCents: input.amountCents,
      name: `Influrios mentorship session${input.linesText ? ` (${input.linesText})` : ""}`.slice(0, 250),
      successUrl,
      cancelUrl,
      customerEmail: input.customerEmail,
      metadata: {
        purpose: "mentorship",
        requestId: input.requestId,
        userId: input.userId ?? "",
      },
    });
    if (!opened.ok) return opened;
    return { ok: true as const, provider: "stripe", checkoutRef: opened.id, url: opened.url };
  }
  if (family === "kora") {
    if (!input.customerEmail) return { ok: false as const, error: "An email is needed to pay with Kora. Nothing was charged." };
    const { openKoraCheckout } = await import("@/lib/providers/kora-checkout");
    const opened = await openKoraCheckout({
      purpose: "mentorship",
      objectId: input.requestId,
      userId: input.userId,
      amountCents: input.amountCents,
      currency: "USD",
      countryCode: input.countryCode,
      title: `Influrios mentorship session${input.linesText ? ` (${input.linesText})` : ""}`.slice(0, 250),
      email: input.customerEmail,
      redirectUrl: successUrl,
    });
    if (!opened.ok) return opened;
    return { ok: true as const, provider: "kora", checkoutRef: opened.reference, url: opened.url };
  }
  if (family !== "airwallex") return { ok: false as const, error: `${choice.name} can't take a mentorship payment yet. Nothing was charged.` };
  const airwallex = await airwallexMentorshipCredentials();
  if (airwallex.ok) {
    const opened = await createAirwallexMentorshipIntent({
      baseUrl: airwallex.baseUrl,
      token: airwallex.token,
      requestId: input.requestId,
      amountCents: input.amountCents,
      currency: "USD",
    });
    if (opened.ok) {
      return {
        ok: true as const,
        provider: "airwallex",
        checkoutRef: opened.paymentId,
        url: `${origin}/mentorship?returned=1&request=${input.requestId}`,
      };
    }
    return opened;
  }
  return airwallex;
}

export async function applyAirwallexMentorshipWebhook(
  body: string,
  signature: string | null,
  timestamp?: string | null,
): Promise<
  | { ok: true; paid: boolean; fallThrough?: false }
  | { ok: false; error: string; status: number; fallThrough: boolean }
> {
  const parsed = parseAirwallexMentorshipWebhook(body);
  if (!parsed.ok && parsed.error === "not_mentorship") {
    return { ok: false, error: parsed.error, status: 400, fallThrough: true };
  }
  const settings = await loadAirwallexConfig();
  if (!settings?.webhookSecret) {
    return { ok: false, error: "Airwallex is not ready.", status: 503, fallThrough: false };
  }
  // Airwallex signs x-timestamp + body; a body-only signature is refused.
  const verified = verifyAirwallexWebhook({
    body,
    signature,
    timestamp: (timestamp ?? "").trim(),
    secret: settings.webhookSecret,
  }).ok;
  if (!verified) {
    return { ok: false, error: "Signature did not match.", status: 401, fallThrough: false };
  }
  if (!parsed.ok) return { ok: false, error: parsed.error, status: 400, fallThrough: false };
  if (!parsed.paid) return { ok: true, paid: false };
  const confirmed = await confirmMentorshipPayment({
    requestId: parsed.requestId,
    checkoutRef: parsed.paymentId,
    provider: "airwallex",
  });
  if (!confirmed.ok) return { ok: false, error: confirmed.error, status: 409, fallThrough: false };
  return { ok: true, paid: true };
}

export async function evaluateCreatorMentorshipEligibility(creatorId: string) {
  const plane = await getCollabControlPlane();
  const creator = await prisma.creator.findUnique({
    where: { id: creatorId },
    include: { socialAccounts: true, payoutProfile: true },
  });
  if (!creator) return { ok: false as const, blockers: ["Influencer profile not found."] };
  const followers = totalFollowersFromSocials(creator.socialAccounts);
  const identityVerified = creator.identityVerified === "VERIFIED";
  let globalPayoutReady = creator.payoutProfile?.globalPayoutReady ?? false;
  if (plane.mentorship.requireGlobalPayoutReady) {
    const readiness = await computePayoutReadiness({
      creatorId,
      identityVerified,
      locationCountry: creator.locationCountry,
    }).catch(() => null);
    globalPayoutReady = readiness?.globalPayoutReady ?? false;
  }
  const check = mentorshipEligibilityOk({
    settings: plane.mentorship,
    followers,
    identityVerified,
    globalPayoutReady,
  });
  return {
    ...check,
    followers,
    identityVerified,
    globalPayoutReady,
    band: experienceBandFromFollowers(followers),
    settings: plane.mentorship,
  };
}

export async function upsertMentorProfile(input: {
  creatorId: string;
  headline?: string;
  boundaries?: string;
  niches?: string[];
  availability?: string | null;
  maxActiveMentees?: number | string | null;
}) {
  const eligibility = await evaluateCreatorMentorshipEligibility(input.creatorId);
  if (!eligibility.ok) {
    return { ok: false as const, error: eligibility.blockers[0] ?? "Not eligible to mentor." };
  }
  const fields = mentorProfileFields(input);
  if (!fields.ok) return fields;
  const profile = await prisma.mentorshipProfile.upsert({
    where: { creatorId: input.creatorId },
    create: {
      creatorId: input.creatorId,
      eligible: true,
      availability: fields.availability,
      headline: fields.headline,
      boundaries: fields.boundaries,
      nichesJson: fields.niches,
      maxActiveMentees: fields.maxActiveMentees,
    },
    update: {
      eligible: true,
      availability: fields.availability,
      headline: fields.headline,
      boundaries: fields.boundaries,
      nichesJson: fields.niches,
      maxActiveMentees: fields.maxActiveMentees,
    },
  });
  return { ok: true as const, profile, band: eligibility.band };
}

export async function listOpenMentors(input?: { niche?: string; country?: string; limit?: number }) {
  const plane = await getCollabControlPlane();
  if (!plane.mentorship.enabled) return [];
  const niche = input?.niche?.trim().toLowerCase() ?? "";
  const country = input?.country?.trim().toLowerCase() ?? "";
  const limit = Math.min(40, Math.max(1, input?.limit ?? 24));
  const rows = await prisma.mentorshipProfile.findMany({
    where: { eligible: true, availability: "open" },
    include: {
      creator: {
        include: { socialAccounts: true, specialties: { include: { specialty: true } } },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: 80,
  });
  return rows
    .filter((row) => {
      if (country) {
        const loc = (row.creator.locationCountry ?? "").toLowerCase();
        if (!loc.includes(country)) return false;
      }
      if (niche) {
        const niches = Array.isArray(row.nichesJson) ? (row.nichesJson as string[]) : [];
        const specialties = row.creator.specialties.map((s) => s.specialty.slug);
        const hay = [...niches, ...specialties].join(" ").toLowerCase();
        if (!hay.includes(niche)) return false;
      }
      return true;
    })
    .slice(0, limit)
    .map((row) => {
      const followers = totalFollowersFromSocials(row.creator.socialAccounts);
      return {
        profileId: row.id,
        creatorId: row.creatorId,
        slug: row.creator.slug,
        displayName: row.creator.displayName,
        title: row.creator.title,
        locationCountry: row.creator.locationCountry,
        headline: row.headline,
        boundaries: row.boundaries,
        niches: Array.isArray(row.nichesJson) ? (row.nichesJson as string[]) : [],
        followers,
        band: experienceBandFromFollowers(followers),
        maxActiveMentees: row.maxActiveMentees,
        avatarUrl: row.creator.avatarUrl,
      };
    });
}

export async function requestMentorship(input: {
  menteeCreatorId: string;
  mentorCreatorId: string;
  message?: string;
  paidRequested?: boolean;
  customerEmail?: string;
  userId?: string;
}) {
  if (input.menteeCreatorId === input.mentorCreatorId) {
    return { ok: false as const, error: "You cannot request mentorship from yourself." };
  }
  const paidOn = await paidMentoringEnabled();
  const isolation = mentorshipFundsIsolated({
    paidMentoringEnabled: paidOn,
    paidRequested: Boolean(input.paidRequested),
  });
  if (!isolation.ok) return isolation;

  const mentorProfile = await prisma.mentorshipProfile.findUnique({
    where: { creatorId: input.mentorCreatorId },
  });
  if (!mentorProfile?.eligible || mentorProfile.availability !== "open") {
    return { ok: false as const, error: "That Influencer Mentor is not accepting requests." };
  }

  const activeCount = await prisma.mentorshipRequest.count({
    where: { mentorCreatorId: input.mentorCreatorId, status: "accepted" },
  });
  if (activeCount >= mentorProfile.maxActiveMentees) {
    return { ok: false as const, error: "That mentor has reached their active mentee limit." };
  }

  const existing = await prisma.mentorshipRequest.findFirst({
    where: {
      mentorCreatorId: input.mentorCreatorId,
      menteeCreatorId: input.menteeCreatorId,
      status: { in: ["pending", "accepted"] },
    },
  });
  if (existing) {
    return { ok: false as const, error: "You already have an open request with this mentor." };
  }

  const paid = Boolean(input.paidRequested) && paidOn;
  const mentee = paid
    ? await prisma.creator.findUnique({ where: { id: input.menteeCreatorId }, select: { locationCountry: true, userId: true } }).catch(() => null)
    : null;
  // The full price by the buyer's country, from the Pricing table: base, named extras, tax (the Paid mentorship
  // rate, else that country's Others rate, else none) and the passed-on fee of the country's gateway.
  let price: Extract<Awaited<ReturnType<typeof import("@/lib/one-off-payments").oneOffPrice>>, { ok: true }> | null = null;
  let linesText = "";
  // The mentee pays, so their country sets both the price and the gateway that takes it.
  const { userPayerCountry } = await import("@/lib/payer-country");
  const { resolveCountry } = await import("@/lib/countries");
  const country = paid ? (await userPayerCountry(mentee?.userId ?? input.userId)) || (resolveCountry(mentee?.locationCountry ?? "")?.code ?? "") : "";
  if (paid) {
    const { oneOffPrice, priceLinesText } = await import("@/lib/one-off-payments");
    const quoted = await oneOffPrice({ kind: "mentorship", countryCode: country, productPriceCents: MENTORSHIP_SESSION_CENTS });
    if (!quoted.ok) return { ok: false as const, error: quoted.error };
    price = quoted;
    linesText = priceLinesText(quoted.lines);
  }
  const row = await prisma.mentorshipRequest.create({
    data: {
      mentorCreatorId: input.mentorCreatorId,
      menteeCreatorId: input.menteeCreatorId,
      message: (input.message ?? "").trim().slice(0, 800),
      paidRequested: paid,
      status: "pending",
      paymentStatus: "unpaid",
      amountCents: price?.baseCents ?? 0,
      taxCents: price?.taxCents ?? 0,
      extraCents: price?.extraCents ?? 0,
      feeCents: price?.feeCents ?? 0,
      priceQuote: price ? (JSON.parse(JSON.stringify({ lines: price.lines, elements: price.quote.elements })) as Prisma.InputJsonValue) : undefined,
    },
  });
  if (!paid) return { ok: true as const, request: row, usesCollaborationHolding: false as const, checkoutUrl: null };
  const opened = await openPaidMentorshipCheckout({
    requestId: row.id,
    amountCents: price?.totalCents ?? 0,
    linesText,
    customerEmail: input.customerEmail,
    userId: input.userId,
    countryCode: country || null,
  });
  if (!opened.ok) {
    await prisma.mentorshipRequest.delete({ where: { id: row.id } }).catch(() => undefined);
    return opened;
  }
  const request = await prisma.mentorshipRequest.update({
    where: { id: row.id },
    data: { paymentStatus: "open", paymentProvider: opened.provider, checkoutRef: opened.checkoutRef },
  });
  return { ok: true as const, request, usesCollaborationHolding: false as const, checkoutUrl: opened.url };
}

export async function respondToMentorshipRequest(input: {
  requestId: string;
  mentorCreatorId: string;
  decision: "accepted" | "declined";
  responseNote?: string;
}) {
  const row = await prisma.mentorshipRequest.findUnique({ where: { id: input.requestId } });
  if (!row || row.mentorCreatorId !== input.mentorCreatorId) {
    return { ok: false as const, error: "Request not found." };
  }
  if (row.status !== "pending") {
    return { ok: false as const, error: "Only pending requests can be accepted or declined." };
  }
  if (input.decision === "accepted" && row.paidRequested && row.paymentStatus !== "paid") {
    return { ok: false as const, error: "Paid mentorship is confirmed only after the payment webhook." };
  }
  if (input.decision === "accepted") {
    const profile = await prisma.mentorshipProfile.findUnique({
      where: { creatorId: input.mentorCreatorId },
    });
    const activeCount = await prisma.mentorshipRequest.count({
      where: { mentorCreatorId: input.mentorCreatorId, status: "accepted" },
    });
    if (profile && activeCount >= profile.maxActiveMentees) {
      return { ok: false as const, error: "Active mentee limit reached." };
    }
  }
  const updated = await prisma.mentorshipRequest.update({
    where: { id: input.requestId },
    data: {
      status: input.decision,
      responseNote: (input.responseNote ?? "").trim().slice(0, 500),
    },
  });
  return { ok: true as const, request: updated };
}

export async function cancelMentorshipRequest(input: { requestId: string; menteeCreatorId: string }) {
  const row = await prisma.mentorshipRequest.findUnique({ where: { id: input.requestId } });
  if (!row || row.menteeCreatorId !== input.menteeCreatorId) {
    return { ok: false as const, error: "Request not found." };
  }
  if (row.status !== "pending") {
    return { ok: false as const, error: "Only pending requests can be cancelled." };
  }
  const updated = await prisma.mentorshipRequest.update({
    where: { id: input.requestId },
    data: { status: "cancelled" },
  });
  return { ok: true as const, request: updated };
}

export async function listMentorshipInbox(creatorId: string) {
  const [incoming, outgoing, profile] = await Promise.all([
    prisma.mentorshipRequest.findMany({
      where: { mentorCreatorId: creatorId },
      include: { mentee: { select: { slug: true, displayName: true, avatarUrl: true } } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.mentorshipRequest.findMany({
      where: { menteeCreatorId: creatorId },
      include: { mentor: { select: { slug: true, displayName: true, avatarUrl: true } } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.mentorshipProfile.findUnique({ where: { creatorId } }),
  ]);
  return { incoming, outgoing, profile };
}
