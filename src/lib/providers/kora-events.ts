/**
 * Signed Kora webhooks. Each event is checked against x-korapay-signature, applied once
 * (ProcessedWebhook keyed by event + reference), and handed to the handlers for charges, payouts and
 * refunds. Nothing is marked paid, paid out or refunded without a verified event.
 */
import { prisma } from "@/lib/db";
import { loadKoraConfig } from "@/lib/providers/kora-config";
import { parseKoraEvent, verifyKoraWebhook, type KoraEvent } from "@/lib/providers/kora";

export type KoraEventResult = { handled: false } | { handled: true; ok: true; result: string } | { handled: true; ok: false; error: string };

export type KoraEventHandler = (event: KoraEvent) => Promise<KoraEventResult>;

/** Handlers in order; the first that handles the event wins. Charges, payouts and refunds register here. */
async function koraEventHandlers(): Promise<KoraEventHandler[]> {
  const { koraChargeEventHandler } = await import("@/lib/providers/kora-checkout");
  const { koraTransferEventHandler } = await import("@/lib/providers/kora-payouts");
  const { koraRefundEventHandler } = await import("@/lib/providers/kora-refunds");
  return [koraChargeEventHandler, koraTransferEventHandler, koraRefundEventHandler];
}

export function koraEventId(event: KoraEvent) {
  return `${event.event}:${event.reference}`;
}

export async function handleKoraWebhook(input: {
  body: string;
  signature: string | null;
  /** Tests only. */
  secret?: string;
  handlers?: KoraEventHandler[];
}): Promise<{ status: number; json: Record<string, unknown> }> {
  const secret = input.secret ?? (await loadKoraConfig().catch(() => null))?.webhookSecret ?? "";
  if (!secret) return { status: 503, json: { error: "Kora is not ready." } };
  if (!verifyKoraWebhook({ body: input.body, signature: input.signature, secret })) {
    return { status: 401, json: { error: "Signature did not match." } };
  }
  const parsed = parseKoraEvent(input.body);
  if (!parsed.ok) return { status: 400, json: { error: parsed.error } };
  const event = parsed.event;
  const eventId = koraEventId(event);
  const seen = await prisma.processedWebhook.findUnique({
    where: { provider_eventId: { provider: "kora", eventId } },
  });
  // A correctly signed event proves the webhook works, even one Influrios has nothing to do with.
  const { markGatewayWebhook } = await import("@/lib/providers/regional-charge");
  await markGatewayWebhook("kora").catch(() => undefined);
  if (seen) return { status: 200, json: { ok: true, duplicate: true } };

  for (const handler of input.handlers ?? (await koraEventHandlers())) {
    const outcome = await handler(event);
    if (!outcome.handled) continue;
    // A failed apply is not recorded, so Kora's retry gets another chance.
    if (!outcome.ok) return { status: 400, json: { error: outcome.error } };
    await recordKoraEvent(eventId, event.event, outcome.result);
    return { status: 200, json: { ok: true, result: outcome.result } };
  }
  await recordKoraEvent(eventId, event.event, "ignored");
  return { status: 200, json: { ok: true, ignored: true } };
}

async function recordKoraEvent(eventId: string, eventType: string, result: string) {
  try {
    await prisma.processedWebhook.create({ data: { provider: "kora", eventId, eventType, result } });
  } catch (error) {
    const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
    if (code !== "P2002") throw error;
  }
}
