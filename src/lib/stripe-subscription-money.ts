/**
 * Subscription money on Stripe, split per paid invoice: the amount before tax goes to the Subscription
 * account and the tax goes to the Tax account, each as its own transfer tied to the invoice's charge.
 *
 * New plan checkouts leave the payment in the platform balance and this split moves it. Subscriptions
 * started earlier sent the whole invoice to Subscription; for those only the tax is pulled back from that
 * transfer and sent to Tax. Every step is a tracked movement, so retries never move money twice.
 */
import { prisma } from "@/lib/db";
import { markMovementFailed, markMovementSent, movementDone, openMovement, type MovementInput } from "@/lib/money-movements";
import { platformAccountId } from "@/lib/platform-accounts";

const ACCOUNT = /^acct_[A-Za-z0-9]+$/;
const CHARGE = /^(ch|py)_[A-Za-z0-9]+$/;

export type InvoiceSplit = {
  invoiceId: string;
  invoiceNumber: string;
  subscriptionId: string;
  customerId: string;
  currency: string;
  paidCents: number;
  taxCents: number;
  /** To Subscription: the amount before tax less the passed-on fee and the Operations extras. */
  netCents: number;
  /** Named extras to Operations (Pricing table). */
  operationsCents: number;
  /** The passed-on gateway fee: stays in the platform balance. */
  feeCents: number;
  chargeId: string;
  /** Set when the invoice was a destination charge: the whole amount already went to Subscription. */
  destinationTransferId: string;
  destinationAccount: string;
  taxLines: { amountCents: number; taxRateId: string; inclusive: boolean; taxableAmountCents: number | null }[];
};

/** Read what a paid invoice owes Subscription and Tax. Null when it is not a paid subscription invoice with a charge. */
export function invoiceSplit(invoice: Record<string, unknown>): InvoiceSplit | null {
  if (invoice.status !== "paid") return null;
  const paid = Number(invoice.amount_paid);
  if (!Number.isInteger(paid) || paid <= 0) return null;
  const subscription = typeof invoice.subscription === "string" ? invoice.subscription : String((invoice.subscription as { id?: unknown } | null)?.id ?? "");
  if (!subscription) return null;
  const charge = invoice.charge as { id?: unknown; transfer?: unknown; destination?: unknown } | string | null;
  const chargeId = typeof charge === "string" ? charge : String(charge?.id ?? "");
  if (!CHARGE.test(chargeId)) return null;
  const transfer = charge && typeof charge === "object" ? charge.transfer : null;
  const destinationTransferId = typeof transfer === "string" ? transfer : String((transfer as { id?: unknown } | null)?.id ?? "");
  const destination = charge && typeof charge === "object" ? charge.destination : null;
  const destinationAccount = typeof destination === "string" ? destination : String((destination as { id?: unknown } | null)?.id ?? "");
  const rawTaxes = Array.isArray(invoice.total_tax_amounts) ? (invoice.total_tax_amounts as Record<string, unknown>[]) : [];
  const taxLines = rawTaxes
    .map((row) => ({
      amountCents: Number(row.amount),
      taxRateId: typeof row.tax_rate === "string" ? row.tax_rate : String((row.tax_rate as { id?: unknown } | null)?.id ?? ""),
      inclusive: row.inclusive === true,
      taxableAmountCents: Number.isInteger(row.taxable_amount) ? Number(row.taxable_amount) : null,
    }))
    .filter((row) => Number.isInteger(row.amountCents) && row.amountCents > 0);
  const fromLines = taxLines.reduce((sum, row) => sum + row.amountCents, 0);
  const tax = fromLines > 0 ? fromLines : Math.max(0, Number(invoice.tax) || 0);
  // Never move more tax than was paid (a discount can bring the paid total under the tax line).
  const taxCents = Math.min(tax, paid);
  // Pricing table parts kept on the subscription: the passed-on fee stays in the balance, extras go to Operations.
  const details = invoice.subscription_details as { metadata?: Record<string, unknown> } | null | undefined;
  const meta = details?.metadata ?? {};
  const shares = { feeCents: Math.max(0, Number(meta.pricingFeeCents) || 0), opsCents: Math.max(0, Number(meta.pricingOpsCents) || 0) };
  const net = paid - taxCents;
  const feeCents = Math.min(shares.feeCents, net);
  const opsCents = Math.min(shares.opsCents, net - feeCents);
  return {
    invoiceId: String(invoice.id ?? ""),
    invoiceNumber: String(invoice.number ?? ""),
    subscriptionId: subscription,
    customerId: typeof invoice.customer === "string" ? invoice.customer : String((invoice.customer as { id?: unknown } | null)?.id ?? ""),
    currency: String(invoice.currency ?? "usd").toUpperCase(),
    paidCents: paid,
    taxCents,
    netCents: net - feeCents - opsCents,
    operationsCents: opsCents,
    feeCents,
    chargeId,
    destinationTransferId: destinationTransferId.startsWith("tr_") ? destinationTransferId : "",
    destinationAccount: ACCOUNT.test(destinationAccount) ? destinationAccount : "",
    taxLines,
  };
}

/** Tax details stored on the movement for a subscription invoice. */
export function subscriptionTaxDetails(split: InvoiceSplit) {
  const taxable = split.taxLines.reduce((sum, row) => sum + (row.taxableAmountCents ?? 0), 0);
  return {
    taxType: "subscription_tax",
    liableParty: "subscriber",
    invoiceNumber: split.invoiceNumber,
    invoiceId: split.invoiceId,
    subscriptionId: split.subscriptionId,
    customerId: split.customerId,
    chargeId: split.chargeId,
    taxableBaseCents: taxable || split.netCents,
    taxCents: split.taxCents,
    rateBps: (taxable || split.netCents) > 0 ? Math.round((split.taxCents * 10_000) / (taxable || split.netCents)) : null,
    taxRateIds: split.taxLines.map((row) => row.taxRateId).filter(Boolean),
    inclusive: split.taxLines.some((row) => row.inclusive),
  };
}

async function tracked(
  movement: Omit<MovementInput, "gateway">,
  send: () => Promise<{ ok: true; id: string } | { ok: false; error: string }>,
) {
  const row = await openMovement({ ...movement, gateway: "stripe" });
  if (movementDone(row)) return { ok: true as const, id: row.externalRef };
  const sent = await send();
  if (!sent.ok) {
    await markMovementFailed(row.id, sent.error);
    return sent;
  }
  await markMovementSent(row.id, sent.id, true);
  return { ok: true as const, id: sent.id };
}

/**
 * Split one paid subscription invoice into Subscription and Tax. Safe to call repeatedly (webhook and the
 * hourly sweep both call it). A missing account leaves that part in the platform balance for a retry.
 */
export async function splitSubscriptionInvoice(invoiceId: string) {
  const { stripeApiRequest, stripeCredentials, stripeGet } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials().catch(() => null);
  if (!creds?.ok) return { ok: false as const, reason: "Stripe is not connected." };
  if (!/^in_[A-Za-z0-9]+$/.test(invoiceId)) return { ok: false as const, reason: "Not a Stripe invoice id." };
  const read = await stripeGet(`/v1/invoices/${invoiceId}?expand[]=charge`, creds.secret);
  if (!read.ok) return { ok: false as const, reason: read.error };
  const split = invoiceSplit(read.payload);
  if (!split) return { ok: true as const, skipped: "Not a paid subscription invoice." };
  const [collection, tax] = await Promise.all([platformAccountId("stripe", "SUBSCRIPTION"), platformAccountId("stripe", "TAX")]);
  const base = { subscriptionRef: split.invoiceId, currency: split.currency };
  const problems: string[] = [];

  if (split.destinationTransferId) {
    // Older subscription: the whole invoice already went to Subscription. Pull the tax back, then send it to Tax.
    if (split.taxCents > 0 && ACCOUNT.test(tax)) {
      const reversed = await tracked(
        {
          ...base,
          kind: "tax_reversal",
          fromRole: "SUBSCRIPTION",
          toRole: "PLATFORM",
          toAccountId: "",
          amountCents: split.taxCents,
          idempotencyKey: `stripe:subtax-rev:${split.invoiceId}`,
          details: { invoiceNumber: split.invoiceNumber, transferId: split.destinationTransferId, reason: "subscription tax sent to Subscription" },
        },
        async () => {
          const body = new URLSearchParams({ amount: String(split.taxCents) });
          body.set("metadata[purpose]", "subscription_tax_to_tax_account");
          body.set("metadata[invoiceId]", split.invoiceId);
          const res = await stripeApiRequest({
            method: "POST",
            path: `/v1/transfers/${split.destinationTransferId}/reversals`,
            secret: creds.secret,
            body,
            idempotencyKey: `subtax-rev-${split.invoiceId}`,
          });
          return res.ok ? { ok: true as const, id: res.id } : { ok: false as const, error: res.error };
        },
      );
      if (!reversed.ok) problems.push(reversed.error);
      else {
        const moved = await sendTax(creds.secret, split, tax, base, false);
        if (!moved.ok) problems.push(moved.error);
      }
    } else if (split.taxCents > 0) {
      problems.push("The Tax Stripe account is not set.");
    }
  } else {
    if (split.netCents > 0) {
      if (ACCOUNT.test(collection)) {
        const sent = await tracked(
          {
            ...base,
            kind: "subscription_transfer",
            fromRole: "PLATFORM",
            toRole: "SUBSCRIPTION",
            toAccountId: collection,
            amountCents: split.netCents,
            idempotencyKey: `stripe:subnet:${split.invoiceId}`,
            details: { invoiceNumber: split.invoiceNumber, subscriptionId: split.subscriptionId, chargeId: split.chargeId },
          },
          () => transferTo(creds.secret, collection, split, split.netCents, "subscription_net", `subnet-${split.invoiceId}`),
        );
        if (!sent.ok) problems.push(sent.error);
      }
    }
    if (split.operationsCents > 0) {
      const operations = await platformAccountId("stripe", "OPERATIONS");
      if (!ACCOUNT.test(operations)) problems.push("The Operations Stripe account is not set.");
      else {
        const sent = await tracked(
          {
            ...base,
            kind: "fee_transfer",
            fromRole: "PLATFORM",
            toRole: "OPERATIONS",
            toAccountId: operations,
            amountCents: split.operationsCents,
            idempotencyKey: `stripe:subops:${split.invoiceId}`,
            details: { invoiceNumber: split.invoiceNumber, subscriptionId: split.subscriptionId, chargeId: split.chargeId, reason: "subscription extras" },
          },
          () => transferTo(creds.secret, operations, split, split.operationsCents, "subscription_extras", `subops-${split.invoiceId}`),
        );
        if (!sent.ok) problems.push(sent.error);
      }
    }
    if (split.taxCents > 0) {
      if (!ACCOUNT.test(tax)) problems.push("The Tax Stripe account is not set.");
      else {
        const moved = await sendTax(creds.secret, split, tax, base, true);
        if (!moved.ok) problems.push(moved.error);
      }
    }
  }
  if (problems.length) {
    await prisma.auditLog
      .create({ data: { actor: "system", action: "subscription_split_incomplete", objectType: "StripeInvoice", objectId: split.invoiceId, after: { problems } as never } })
      .catch(() => undefined);
    return { ok: false as const, reason: problems.join(" ") };
  }
  return { ok: true as const, split };
}

async function sendTax(secret: string, split: InvoiceSplit, taxAccount: string, base: { subscriptionRef: string; currency: string }, tiedToCharge: boolean) {
  return tracked(
    {
      ...base,
      kind: "tax_transfer",
      fromRole: "PLATFORM",
      toRole: "TAX",
      toAccountId: taxAccount,
      amountCents: split.taxCents,
      idempotencyKey: `stripe:subtax:${split.invoiceId}`,
      details: subscriptionTaxDetails(split),
    },
    () => transferTo(secret, taxAccount, split, split.taxCents, "subscription_tax", `subtax-${split.invoiceId}`, tiedToCharge),
  );
}

async function transferTo(
  secret: string,
  destination: string,
  split: InvoiceSplit,
  amountCents: number,
  purpose: string,
  idempotencyKey: string,
  tiedToCharge = true,
) {
  const { stripeApiRequest } = await import("@/lib/stripe-admin");
  const body = new URLSearchParams();
  body.set("amount", String(amountCents));
  body.set("currency", split.currency.toLowerCase());
  body.set("destination", destination);
  // A reversed destination charge's tax is back in the platform balance, not on the charge.
  if (tiedToCharge) body.set("source_transaction", split.chargeId);
  body.set("transfer_group", split.invoiceId);
  body.set("metadata[purpose]", purpose);
  body.set("metadata[invoiceId]", split.invoiceId);
  body.set("metadata[invoiceNumber]", split.invoiceNumber);
  body.set("metadata[subscriptionId]", split.subscriptionId);
  if (purpose === "subscription_tax") {
    const details = subscriptionTaxDetails(split);
    if (details.rateBps != null) body.set("metadata[rateBps]", String(details.rateBps));
    body.set("metadata[taxableBaseCents]", String(details.taxableBaseCents));
  }
  const res = await stripeApiRequest({ method: "POST", path: "/v1/transfers", secret, body, idempotencyKey });
  return res.ok ? { ok: true as const, id: res.id } : { ok: false as const, error: res.error };
}

/** Hourly: split recent paid subscription invoices that have not fully moved yet. */
export async function sweepSubscriptionInvoices(days = 3, limit = 50) {
  const { stripeCredentials, stripeGet } = await import("@/lib/stripe-admin");
  const creds = await stripeCredentials().catch(() => null);
  if (!creds?.ok) return { checked: 0, split: 0 };
  const since = Math.floor((Date.now() - days * 86_400_000) / 1000);
  const list = await stripeGet(`/v1/invoices?status=paid&limit=${limit}&created[gte]=${since}`, creds.secret);
  if (!list.ok) return { checked: 0, split: 0 };
  const rows = Array.isArray(list.payload.data) ? (list.payload.data as Record<string, unknown>[]) : [];
  let split = 0;
  for (const row of rows) {
    const id = String(row.id ?? "");
    if (!row.subscription || !id) continue;
    const done = await prisma.moneyMovement.findMany({
      where: { subscriptionRef: id, status: { in: ["sent", "settled"] } },
      select: { kind: true },
    });
    const taxDue = Number(row.tax) > 0 || (Array.isArray(row.total_tax_amounts) && row.total_tax_amounts.some((t) => Number((t as { amount?: unknown }).amount) > 0));
    // Tax is the part that must always move; without tax, any finished movement means the invoice was split.
    if (taxDue ? done.some((m) => m.kind === "tax_transfer") : done.length > 0) continue;
    const result = await splitSubscriptionInvoice(id).catch(() => null);
    if (result?.ok) split += 1;
  }
  return { checked: rows.length, split };
}
