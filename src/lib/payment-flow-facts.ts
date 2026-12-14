/** Reads each payment gateway's switch, keys and saved accounts, for the account-chain checks. */
import { prisma } from "@/lib/db";
import { chainMissing, gatewayFamily, PAYMENT_FLOWS, type GatewayFacts, type PaymentFlow } from "@/lib/payment-flows";
import { asPlatformRole, type PlatformRole } from "@/lib/platform-accounts";
import { readProviderExtra, subscriptionModesFor } from "@/lib/providers";

let testFacts: GatewayFacts[] | null = null;

/** Tests only: answer loadGatewayFacts from this list instead of the database. */
export function setGatewayFactsForTests(facts: GatewayFacts[] | null) {
  testFacts = facts;
}

export async function loadGatewayFacts(): Promise<Map<string, GatewayFacts>> {
  if (testFacts) return new Map(testFacts.map((row) => [row.code, row]));
  const [rows, accounts] = await Promise.all([
    prisma.integrationProvider.findMany({ where: { kind: "payment" } }),
    prisma.platformGatewayAccount.findMany().catch(() => []),
  ]);
  const envStripeWebhook = Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim());
  const envStripeKey = Boolean(process.env.STRIPE_SECRET_KEY?.trim());
  const out = new Map<string, GatewayFacts>();
  for (const row of rows) {
    const code = row.code.trim().toLowerCase();
    const family = gatewayFamily(code);
    const saved: Partial<Record<PlatformRole, string>> = {};
    for (const account of accounts) {
      if (gatewayFamily(account.gateway) !== family) continue;
      const role = asPlatformRole(account.role);
      if (role && account.externalAccountId.trim()) saved[role] = account.externalAccountId.trim();
    }
    // Older setups kept the main and Operations accounts on the gateway record itself.
    const extra = readProviderExtra(row.extraJson);
    if (!saved.COLLABORATION && family !== "stripe" && extra.holdingAccountId) saved.COLLABORATION = extra.holdingAccountId;
    if (!saved.OPERATIONS && family !== "stripe" && extra.operationsAccountId) saved.OPERATIONS = extra.operationsAccountId;
    out.set(code, {
      code,
      name: row.name,
      enabled: row.enabled,
      hasSecret: Boolean(row.secretCipher) || (family === "stripe" && envStripeKey),
      hasWebhook: Boolean(row.webhookCipher) || (family === "stripe" && envStripeWebhook),
      accounts: saved,
      takesSubscriptions: subscriptionModesFor(family).length > 0,
    });
  }
  return out;
}

export type GatewayFlowReadiness = {
  code: string;
  name: string;
  flows: Record<PaymentFlow, string[]>;
};

/** For each gateway, what (if anything) stops it from taking each flow. */
export async function gatewayFlowReadiness(): Promise<GatewayFlowReadiness[]> {
  const facts = await loadGatewayFacts();
  return [...facts.values()]
    .map((row) => ({
      code: row.code,
      name: row.name,
      flows: Object.fromEntries(PAYMENT_FLOWS.map((flow) => [flow, chainMissing(row, flow)])) as Record<PaymentFlow, string[]>,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
