/**
 * Plan payments for Billing & plan: Stripe checkouts and payments taken on any other gateway (a pay-link
 * period, a renewal or an upgrade), newest first.
 */
import { formatRenewalDate } from "@/lib/billing-interval";
import { prisma } from "@/lib/db";
import { pendingPayLinkPlan } from "@/lib/subscription-charges";

export type PlanPaymentRow = { id: string; when: string; name: string; status: string };

function day(date: Date) {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function money(cents: number, currency: string) {
  return `$${(cents / 100).toFixed(2)}${currency.toUpperCase() === "USD" ? "" : ` ${currency.toUpperCase()}`}`;
}

export async function planPaymentHistory(userId: string, names: Map<string, string>, take = 8): Promise<PlanPaymentRow[]> {
  const [attempts, charges] = await Promise.all([
    prisma.checkoutAttempt
      .findMany({ where: { userId, status: "completed" }, orderBy: { completedAt: "desc" }, take })
      .catch(() => []),
    prisma.subscriptionCharge
      .findMany({ where: { userId, status: "paid" }, orderBy: { paidAt: "desc" }, take })
      .catch(() => []),
  ]);
  const rows = [
    ...attempts.map((row) => ({
      at: row.completedAt ?? row.createdAt,
      row: { id: row.id, when: day(row.completedAt ?? row.createdAt), name: names.get(row.sku) ?? row.sku, status: row.status },
    })),
    ...charges.map((row) => {
      const at = row.paidAt ?? row.updatedAt;
      const what = row.kind === "change" ? "plan change" : row.kind === "renewal" ? "renewal" : "first period";
      return {
        at,
        row: {
          id: row.id,
          when: `${day(at)} · ${money(row.amountCents + row.taxCents, row.currency)} · ${what}`,
          name: names.get(row.sku) ?? row.sku,
          status: "paid",
        },
      };
    }),
  ];
  return rows.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, take).map((item) => item.row);
}

/** "Annual starts …" or "Plus starts …" for a change waiting for the next renewal, else null. */
export function scheduledChangeLabel(
  subscription: { sku: string; pendingInterval: string; pendingPriceId: string; pendingEffectiveAt: Date | null } | null,
  names: Map<string, string>,
) {
  if (!subscription?.pendingEffectiveAt) return null;
  const when = formatRenewalDate(subscription.pendingEffectiveAt.toISOString());
  const pending = pendingPayLinkPlan(subscription);
  if (pending && pending.sku !== subscription.sku) {
    return `${names.get(pending.sku) ?? pending.sku}${pending.interval === "year" ? " annual" : ""} starts ${when}`;
  }
  return subscription.pendingInterval === "year" ? `Annual starts ${when}` : null;
}
