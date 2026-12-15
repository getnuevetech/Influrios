/**
 * One receipt email per plan payment, on any gateway, with the real amount, reference and period.
 * Plan status changes (activated, renewed, updated) never send a receipt by themselves: every gateway
 * reports one payment with several events, and only the payment itself is receipted.
 */
import { prisma } from "@/lib/db";

function money(cents: number, currency: string) {
  const code = currency.toUpperCase();
  return `$${(cents / 100).toFixed(2)}${code === "USD" ? "" : ` ${code}`}`;
}

function day(date: Date) {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** The plan's display name (e.g. "Influencer Plus") for a plan code or checkout sku. */
export async function planDisplayName(sku: string) {
  const { getProduct } = await import("@/lib/billing");
  const product = getProduct(sku);
  if (product) {
    const code = product.creatorPlan ?? product.businessPlan;
    const saved = code ? await prisma.entitlementPlan.findUnique({ where: { code }, select: { name: true } }).catch(() => null) : null;
    return saved?.name || product.name;
  }
  const plan = await prisma.entitlementPlan.findUnique({ where: { code: sku }, select: { name: true } }).catch(() => null);
  return plan?.name || sku;
}

/** The email values for a plan receipt. */
export function receiptFacts(input: { reference: string; totalCents: number; currency: string; periodStart: Date | null; periodEnd: Date | null }) {
  return {
    invoice_number: input.reference,
    invoice_paid: money(input.totalCents, input.currency),
    billing_period: input.periodStart && input.periodEnd ? `${day(input.periodStart)} to ${day(input.periodEnd)}` : "This billing period",
  };
}

/** Send the receipt for one payment once, however many times its events arrive. */
export async function sendPlanReceipt(input: {
  userId: string | null | undefined;
  sku: string;
  /** The payment's own reference (charge id or invoice id): a second call with it sends nothing. */
  reference: string;
  totalCents: number;
  currency: string;
  periodStart: Date | null;
  periodEnd: Date | null;
}) {
  if (!input.userId || !input.reference || input.totalCents <= 0) return { sent: false as const };
  const key = `receipt:${input.reference}`;
  // The audit row is the send-once lock: a second delivery finds it and stops.
  const already = await prisma.auditLog.findFirst({ where: { action: "plan_receipt_sent", objectId: key } }).catch(() => null);
  if (already) return { sent: false as const };
  await prisma.auditLog
    .create({ data: { actor: "billing", action: "plan_receipt_sent", objectType: "PlanPayment", objectId: key, after: { userId: input.userId, sku: input.sku, totalCents: input.totalCents } } })
    .catch(() => undefined);
  const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { email: true, role: true } });
  if (!user?.email) return { sent: false as const };
  const { sendBillingNotice } = await import("@/lib/email-live");
  await sendBillingNotice({
    email: user.email,
    templateId: "billing.paid",
    planName: await planDisplayName(input.sku),
    business: user.role === "BUSINESS",
    facts: receiptFacts(input),
  }).catch(() => undefined);
  return { sent: true as const };
}
