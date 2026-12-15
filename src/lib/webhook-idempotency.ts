import { prisma } from "@/lib/db";
import { getProduct } from "@/lib/billing";

/** Gateway-neutral subscription events (any gateway, either mode). */
export const GATEWAY_SUBSCRIPTION_EVENTS: readonly string[] = [
  "subscription.active",
  "subscription.renewed",
  "subscription.unpaid",
  "subscription.cancelled",
  "subscription.lapsed",
];

export type WebhookDisposition = "skip" | "apply" | "ignore";

/** Duplicate event ids never apply again. Unknown event types are stored and ignored. */
export function webhookDisposition(input: {
  duplicate: boolean;
  eventType: string;
}): WebhookDisposition {
  if (input.duplicate) return "skip";
  if (
    input.eventType === "checkout.session.completed" ||
    input.eventType === "checkout.session.async_payment_succeeded" ||
    input.eventType === "checkout.session.async_payment_failed" ||
    input.eventType === "customer.subscription.deleted" ||
    input.eventType === "customer.subscription.updated" ||
    input.eventType === "invoice.payment_failed" ||
    input.eventType === "invoice.paid" ||
    input.eventType === "identity.verification_session.verified" ||
    input.eventType === "identity.verification_session.requires_input" ||
    input.eventType === "identity.verification_session.canceled" ||
    GATEWAY_SUBSCRIPTION_EVENTS.includes(input.eventType)
  ) {
    return "apply";
  }
  return "ignore";
}

export function subscriptionStatusForEvent(eventType: string, providerStatus?: string | null): "active" | "canceled" | "past_due" | null {
  if (eventType === "customer.subscription.updated" || eventType === "customer.subscription.created") {
    if (providerStatus === "active" || providerStatus === "trialing") return "active";
    if (providerStatus === "past_due" || providerStatus === "unpaid") return "past_due";
    if (providerStatus === "canceled" || providerStatus === "incomplete_expired") return "canceled";
    return null;
  }
  if (eventType === "checkout.session.completed") return "active";
  if (eventType === "subscription.active" || eventType === "subscription.renewed") return "active";
  if (eventType === "subscription.unpaid") return "past_due";
  if (eventType === "subscription.cancelled" || eventType === "subscription.lapsed") return "canceled";
  if (eventType === "customer.subscription.deleted") return "canceled";
  if (eventType === "invoice.payment_failed") return "past_due";
  return null;
}

function isUnique(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && String(error.code) === "P2002";
}

/** Local checkout and the Stripe event use different ids. Setting the same plan twice is a no-op write. */
export function checkoutEventId(sessionId: string) {
  return `checkout:${sessionId}`;
}

/** Store an event we do not apply. A second delivery hits the unique key. */
export async function noteWebhook(input: {
  provider: string;
  eventId: string;
  eventType: string;
  result: string;
}): Promise<{ stored: boolean }> {
  try {
    await prisma.processedWebhook.create({ data: input });
    return { stored: true };
  } catch (error) {
    if (isUnique(error)) return { stored: false };
    throw error;
  }
}

/**
 * Insert the provider event id, then set the plan. A second delivery hits the unique
 * key and leaves the user plan untouched.
 */
export async function applyPlanOnce(input: {
  provider: string;
  eventId: string;
  eventType: string;
  sku: string;
  userId?: string | null;
  creatorSlug?: string | null;
  externalId?: string | null;
  billingInterval?: "month" | "year" | null;
  currentPeriodStart?: Date | null;
  currentPeriodEnd?: Date | null;
  cancelAtPeriodEnd?: boolean;
  providerStatus?: string | null;
}): Promise<{ applied: boolean }> {
  const disposition = webhookDisposition({ duplicate: false, eventType: input.eventType });
  const product = getProduct(input.sku);
  const status = subscriptionStatusForEvent(input.eventType, input.providerStatus);
  const stored = product
    ? null
    : await prisma.entitlementPlan.findUnique({ where: { code: input.sku } });
  if ((!product && !stored) || !status || disposition !== "apply") return { applied: false };

  const creatorPlan = product?.creatorPlan ?? (stored && stored.audience !== "business" ? stored.code : undefined);
  const businessPlan = product?.businessPlan ?? (stored && stored.audience === "business" ? stored.code : undefined);
  const plan = creatorPlan || businessPlan;
  const before = await prisma.subscriptionState
    .findUnique({ where: { provider_externalId: { provider: input.provider, externalId: input.externalId || input.eventId } }, select: { status: true } })
    .catch(() => null);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.processedWebhook.create({
        data: {
          provider: input.provider,
          eventId: input.eventId,
          eventType: input.eventType,
          result: status,
        },
      });
      if (status === "active" && plan && input.userId) {
        await tx.user.update({ where: { id: input.userId }, data: { planTier: plan } });
      }
      if (status === "canceled" && plan && input.userId) {
        // The plan ends with its subscription, unless the account has since moved to another plan.
        await tx.user.updateMany({ where: { id: input.userId, planTier: plan }, data: { planTier: "STARTER" } });
      }
      if (status === "canceled" && creatorPlan && input.creatorSlug) {
        await tx.creator.updateMany({ where: { slug: input.creatorSlug, planTier: creatorPlan }, data: { planTier: "STARTER" } });
      }
      if (status === "active" && creatorPlan && input.creatorSlug) {
        await tx.creator.updateMany({
          where: { slug: input.creatorSlug },
          data: { planTier: creatorPlan },
        });
      }
      await tx.subscriptionState.upsert({
        where: {
          provider_externalId: {
            provider: input.provider,
            externalId: input.externalId || input.eventId,
          },
        },
        create: {
          provider: input.provider,
          externalId: input.externalId || input.eventId,
          sku: input.sku,
          status,
          userId: input.userId || null,
          creatorSlug: input.creatorSlug || null,
          billingInterval: input.billingInterval === "year" ? "year" : "month",
          ...(input.currentPeriodStart ? { currentPeriodStart: input.currentPeriodStart } : {}),
          ...(input.currentPeriodEnd ? { currentPeriodEnd: input.currentPeriodEnd } : {}),
          ...(typeof input.cancelAtPeriodEnd === "boolean" ? { cancelAtPeriodEnd: input.cancelAtPeriodEnd } : {}),
        },
        update: {
          sku: input.sku,
          status,
          userId: input.userId || undefined,
          creatorSlug: input.creatorSlug || undefined,
          ...(input.billingInterval ? { billingInterval: input.billingInterval } : {}),
          ...(input.currentPeriodStart ? { currentPeriodStart: input.currentPeriodStart } : {}),
          ...(input.currentPeriodEnd ? { currentPeriodEnd: input.currentPeriodEnd } : {}),
          ...(typeof input.cancelAtPeriodEnd === "boolean" ? { cancelAtPeriodEnd: input.cancelAtPeriodEnd } : {}),
          ...(input.billingInterval === "year"
            ? { pendingInterval: "", pendingPriceId: "", pendingEffectiveAt: null, scheduleId: "" }
            : {}),
        },
      });
    });
    if (status === "active" && input.creatorSlug) {
      const { syncCreatorSearch } = await import("@/lib/creator-search");
      await syncCreatorSearch(input.creatorSlug);
    }
    if (input.userId) {
      const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { email: true, role: true } });
      // Receipts go out once per payment from the payment itself (plan-receipts.ts). Here only a change to
      // past due or ended is told, once, when the status actually changes.
      if (user?.email && (status === "past_due" || status === "canceled") && before?.status !== status) {
        const { sendBillingNotice } = await import("@/lib/email-live");
        const { planDisplayName } = await import("@/lib/plan-receipts");
        await sendBillingNotice({
          email: user.email,
          templateId: status === "past_due" ? "billing.failed" : "billing.ended",
          planName: await planDisplayName(input.sku),
          business: user.role === "BUSINESS",
        }).catch(() => undefined);
      }
    }
    return { applied: true };
  } catch (error) {
    if (isUnique(error)) return { applied: false };
    throw error;
  }
}
