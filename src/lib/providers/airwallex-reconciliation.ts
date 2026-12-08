/**
 * Daily Airwallex reconciliation. For one UTC day, every balance change in each Influrios wallet (main/
 * Collaboration, Subscription, Tax, Operations) must match something Influrios recorded: a payment it took, a
 * transfer, payout or refund it sent, or an Airwallex fee or reserve. And every transfer Influrios recorded
 * that day must show up on Airwallex within two days. Anything else is listed for admin to explain.
 */
import { prisma } from "@/lib/db";
import { listPlatformAccounts } from "@/lib/platform-accounts";
import { airwallexToken, listAirwallexBalanceHistory, type AirwallexBalanceEntry } from "@/lib/providers/airwallex";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";

const DAY = 24 * 60 * 60 * 1000;

export function utcDayStart(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** What a balance change is, or null when Influrios has no record of it. */
export function classifyBalanceEntry(entry: AirwallexBalanceEntry, known: ReadonlyMap<string, string>): string | null {
  if (entry.source && known.has(entry.source)) return known.get(entry.source)!;
  if (entry.sourceType === "FEE" || entry.transactionType === "FEE") return "Airwallex fee";
  if (entry.sourceType === "PAYMENT_RESERVE" || entry.transactionType.startsWith("PAYMENT_RESERVE")) return "Airwallex payment reserve";
  return null;
}

/** Fees by currency: fee fields on entries plus fee entries themselves (as positive amounts). */
export function feesByCurrency(entries: AirwallexBalanceEntry[]) {
  const fees: Record<string, number> = {};
  for (const entry of entries) {
    const fee = Math.abs(entry.feeCents) + (entry.sourceType === "FEE" || entry.transactionType === "FEE" ? Math.abs(entry.amountCents) : 0);
    if (fee > 0) fees[entry.currency] = (fees[entry.currency] ?? 0) + fee;
  }
  return fees;
}

async function knownReferences(day: Date) {
  const from = new Date(day.getTime() - 45 * DAY);
  const to = new Date(day.getTime() + 3 * DAY);
  const known = new Map<string, string>();
  const movements = await prisma.moneyMovement.findMany({
    where: { gateway: "airwallex", externalRef: { not: "" }, createdAt: { gte: from, lt: to } },
    select: { externalRef: true, kind: true, fundingId: true, subscriptionRef: true },
  });
  for (const row of movements) known.set(row.externalRef, `${row.kind.replace(/_/g, " ")} ${row.fundingId || row.subscriptionRef}`.trim());
  const deals = await prisma.collaborationFunding.findMany({
    where: { providerCode: "airwallex", providerPaymentId: { not: null }, updatedAt: { gte: from } },
    select: { id: true, providerPaymentId: true },
  });
  for (const row of deals) if (row.providerPaymentId) known.set(row.providerPaymentId, `deal payment ${row.id}`);
  const charges = await prisma.subscriptionCharge.findMany({
    where: { gateway: "airwallex", paymentId: { not: "" }, paidAt: { gte: from, lt: to } },
    select: { id: true, paymentId: true },
  });
  for (const row of charges) known.set(row.paymentId, `subscription payment ${row.id}`);
  return known;
}

type Item = { kind: string; reference: string; amountCents: number; currency: string; description: string };

/** Reconcile one UTC day for every Airwallex wallet. Rerunning keeps admin's explanations. */
export async function reconcileAirwallexDay(dayInput: Date) {
  const day = utcDayStart(dayInput);
  const end = new Date(day.getTime() + DAY);
  const settings = await loadAirwallexConfig();
  if (!settings) return { ok: false as const, error: "Airwallex is not connected." };
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  if (!login.ok) return login;
  const session = { baseUrl: settings.baseUrl, token: login.token };
  const roles = (await listPlatformAccounts("airwallex")).filter((row) => row.role !== "COLLABORATION");
  const wallets = [{ wallet: "MAIN", accountId: "" }, ...roles.map((row) => ({ wallet: row.role, accountId: row.externalAccountId }))];
  const known = await knownReferences(day);
  const seen = new Set<string>();
  const results: { wallet: string; status: string; items: Item[]; entries: number; matched: number; fees: Record<string, number>; error: string }[] = [];
  for (const wallet of wallets) {
    // Two extra days so a transfer sent late in the day is still found when it posts.
    const { airwallexSessionFor } = await import("@/lib/providers/airwallex-config");
    const account = wallet.accountId ? await airwallexSessionFor(wallet.accountId) : { ok: true as const, ...session };
    const history = account.ok
      ? await listAirwallexBalanceHistory({ baseUrl: account.baseUrl, token: account.token, from: day, to: new Date(end.getTime() + 2 * DAY) })
      : account;
    if (!history.ok) {
      results.push({ wallet: wallet.wallet, status: "error", items: [], entries: 0, matched: 0, fees: {}, error: history.error });
      continue;
    }
    for (const entry of history.entries) if (entry.source) seen.add(entry.source);
    const today = history.entries.filter((entry) => entry.postedAt && entry.postedAt >= day && entry.postedAt < end);
    const items: Item[] = [];
    let matched = 0;
    for (const entry of today) {
      if (classifyBalanceEntry(entry, known)) {
        matched += 1;
        continue;
      }
      items.push({
        kind: "unmatched_entry",
        reference: entry.source || entry.id,
        amountCents: entry.amountCents,
        currency: entry.currency,
        description: [entry.transactionType, entry.sourceType, entry.description].filter(Boolean).join(" · ").slice(0, 300),
      });
    }
    results.push({ wallet: wallet.wallet, status: "", items, entries: today.length, matched, fees: feesByCurrency(today), error: "" });
  }
  // Recorded but not on Airwallex, and recorded as failed: listed on the main wallet's check.
  const recorded = await prisma.moneyMovement.findMany({ where: { gateway: "airwallex", createdAt: { gte: day, lt: end } } });
  const main = results.find((row) => row.wallet === "MAIN");
  if (main && main.status !== "error") {
    const allRead = results.every((row) => row.status !== "error");
    for (const row of recorded) {
      if (row.status === "failed") {
        main.items.push({ kind: "failed_movement", reference: row.idempotencyKey, amountCents: row.amountCents, currency: row.currency, description: `${row.kind} ${row.fromRole} → ${row.toRole}: ${row.failureReason}`.slice(0, 300) });
      } else if (allRead && row.externalRef && !row.externalRef.startsWith("same-account:") && (row.status === "sent" || row.status === "settled") && !seen.has(row.externalRef)) {
        main.items.push({ kind: "missing_movement", reference: row.externalRef, amountCents: row.amountCents, currency: row.currency, description: `${row.kind} ${row.fromRole} → ${row.toRole} recorded but not on Airwallex` });
      }
    }
  }
  for (const result of results) {
    const existing = await prisma.gatewayReconciliation.findUnique({
      where: { gateway_day_wallet: { gateway: "airwallex", day, wallet: result.wallet } },
      include: { items: true },
    });
    const explained = new Map((existing?.items ?? []).filter((item) => item.explainedAt).map((item) => [`${item.kind}:${item.reference}`, item]));
    const items = result.items.map((item) => {
      const before = explained.get(`${item.kind}:${item.reference}`);
      return { ...item, ...(before ? { explainedBy: before.explainedBy, explainedAt: before.explainedAt, note: before.note } : {}) };
    });
    const open = items.filter((item) => !("explainedAt" in item && item.explainedAt)).length;
    const status = result.status === "error" ? "error" : open > 0 ? "review" : "matched";
    const wallet = wallets.find((row) => row.wallet === result.wallet)!;
    await prisma.$transaction(async (tx) => {
      const row = await tx.gatewayReconciliation.upsert({
        where: { gateway_day_wallet: { gateway: "airwallex", day, wallet: result.wallet } },
        create: { gateway: "airwallex", day, wallet: result.wallet, accountId: wallet.accountId, entries: result.entries, matched: result.matched, feesJson: result.fees, status, error: result.error },
        update: { accountId: wallet.accountId, entries: result.entries, matched: result.matched, feesJson: result.fees, status, error: result.error },
      });
      await tx.gatewayReconciliationItem.deleteMany({ where: { reconciliationId: row.id } });
      if (items.length) await tx.gatewayReconciliationItem.createMany({ data: items.map((item) => ({ ...item, reconciliationId: row.id })) });
    });
  }
  const review = results.filter((row) => row.status !== "matched" && (row.status === "error" || row.items.length > 0));
  if (review.length) {
    await prisma.auditLog
      .create({ data: { actor: "system", action: "airwallex.reconciliation_review", objectType: "GatewayReconciliation", objectId: day.toISOString().slice(0, 10), after: { wallets: review.map((row) => ({ wallet: row.wallet, items: row.items.length, error: row.error })) } } })
      .catch(() => undefined);
  }
  return { ok: true as const, day, wallets: results.map((row) => ({ wallet: row.wallet, entries: row.entries, matched: row.matched, open: row.items.length, error: row.error })) };
}

/** Daily: reconcile the day before yesterday (so transfers have had time to post), once. */
export async function runDailyAirwallexReconciliation(now = new Date()) {
  const settings = await loadAirwallexConfig().catch(() => null);
  if (!settings) return null;
  const day = new Date(utcDayStart(now).getTime() - 2 * DAY);
  const done = await prisma.gatewayReconciliation.count({ where: { gateway: "airwallex", day } });
  if (done > 0) return null;
  return reconcileAirwallexDay(day);
}
