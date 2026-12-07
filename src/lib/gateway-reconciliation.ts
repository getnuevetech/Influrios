/**
 * Gateway reconciliation results for admin, on any gateway: the latest daily checks and the items that
 * still need an explanation. Explaining an item records who and why; it never moves money.
 */
import { prisma } from "@/lib/db";

export async function loadGatewayReconciliation(gateway: string, days = 14) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return prisma.gatewayReconciliation.findMany({
    where: { gateway, day: { gte: since } },
    orderBy: [{ day: "desc" }, { wallet: "asc" }],
    include: { items: { orderBy: { createdAt: "asc" } } },
  });
}

export async function explainReconciliationItem(input: { itemId: string; note: string; actor: string }) {
  const note = input.note.trim();
  if (note.length < 8) return { ok: false as const, error: "Say what this is in a sentence." };
  const item = await prisma.gatewayReconciliationItem.findUnique({ where: { id: input.itemId } });
  if (!item) return { ok: false as const, error: "That item is gone. Reload the page." };
  await prisma.gatewayReconciliationItem.update({ where: { id: item.id }, data: { note: note.slice(0, 500), explainedBy: input.actor, explainedAt: new Date() } });
  const open = await prisma.gatewayReconciliationItem.count({ where: { reconciliationId: item.reconciliationId, explainedAt: null } });
  if (open === 0) {
    await prisma.gatewayReconciliation.updateMany({ where: { id: item.reconciliationId, status: "review" }, data: { status: "matched" } });
  }
  await prisma.auditLog
    .create({ data: { actor: input.actor, action: "reconciliation_item_explained", objectType: "GatewayReconciliationItem", objectId: item.id, after: { kind: item.kind, reference: item.reference, note } } })
    .catch(() => undefined);
  return { ok: true as const };
}
