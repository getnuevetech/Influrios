/** PaymentProviderAdapter for deals whose money moves on Kora. */
import type { PaymentProviderAdapter } from "@/lib/payment-provider-adapter";
import { parseKoraEvent, verifyKoraWebhook } from "@/lib/providers/kora";

export function createKoraPaymentAdapter(): PaymentProviderAdapter {
  return {
    async getCapabilities() {
      return { code: "kora", funding: true, release: true, partialRefund: true, webhook: true };
    },
    async createFundingIntent() {
      return { ok: false, error: "Kora checkouts open from the deal's payment page." };
    },
    async getFundingStatus(reference) {
      const { readKoraCharge } = await import("@/lib/providers/kora-checkout");
      const read = await readKoraCharge(reference);
      if (!read.ok) return { error: read.result };
      return { status: read.paid ? "paid" : read.row.status };
    },
    async cancelFunding(reference) {
      const { prisma } = await import("@/lib/db");
      await prisma.koraCharge.updateMany({ where: { purpose: "funding", objectId: reference, status: "open" }, data: { status: "cancelled" } });
      return { ok: true, reference };
    },
    async createReleaseOrTransfer(input) {
      const { releaseMilestoneOnKora } = await import("@/lib/providers/kora-payouts");
      return releaseMilestoneOnKora(input);
    },
    async createPartialRefund(input) {
      const { refundDealOnKora } = await import("@/lib/providers/kora-refunds");
      return refundDealOnKora({ fundingId: input.fundingId, amountCents: input.amountCents, milestoneId: input.milestoneId });
    },
    async createFullRefund(input) {
      const { refundDealOnKora } = await import("@/lib/providers/kora-refunds");
      return refundDealOnKora({ fundingId: input.fundingId });
    },
    async getPayoutStatus(reference) {
      const { koraPayoutStatus } = await import("@/lib/providers/kora-payouts");
      return koraPayoutStatus(reference);
    },
    verifyWebhook(body, signature, secret) {
      return verifyKoraWebhook({ body, signature, secret });
    },
    parseWebhook(body) {
      const parsed = parseKoraEvent(body);
      if (!parsed.ok) return { error: parsed.error };
      return { provider: "kora", eventId: `${parsed.event.event}:${parsed.event.reference}`, eventType: parsed.event.event, fundingId: "", amountCents: Math.round(parsed.event.amount * 100) };
    },
    async reconcileTransaction(reference) {
      const { readKoraCharge } = await import("@/lib/providers/kora-checkout");
      const read = await readKoraCharge(reference);
      return read.ok ? { ok: true } : { ok: false, error: `Kora could not be read (${read.result}). Reconciliation stays unknown.` };
    },
  };
}
