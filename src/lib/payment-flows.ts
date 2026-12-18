/**
 * Money flows and the account chain each one needs. On every gateway, money comes in to the main
 * (Collaboration) account and moves to the sub-account for its purpose. A gateway can take a flow only
 * when it holds every account in that flow's chain. See docs/payments/INFLURIOS_ACCOUNT_STANDARD.md.
 */
import { PLATFORM_ROLE_LABELS, type PlatformRole } from "@/lib/platform-accounts";

export const PAYMENT_FLOWS = ["DEAL", "SUBSCRIPTION", "ONE_OFF"] as const;
export type PaymentFlow = (typeof PAYMENT_FLOWS)[number];

export const PAYMENT_FLOW_LABELS: Record<PaymentFlow, string> = {
  DEAL: "Deal money",
  SUBSCRIPTION: "Subscriptions",
  ONE_OFF: "One-off fees",
};

export const PAYMENT_FLOW_HELP: Record<PaymentFlow, string> = {
  DEAL: "Deal payments, milestone releases, influencer payouts and deal refunds.",
  SUBSCRIPTION: "Plan subscriptions and their refunds.",
  ONE_OFF: "Paired collaboration fees, mentorship sessions and extra campaign pages.",
};

/** The accounts each flow uses on a gateway. COLLABORATION is the main account. */
export const FLOW_ACCOUNTS: Record<PaymentFlow, readonly PlatformRole[]> = {
  DEAL: ["COLLABORATION", "OPERATIONS", "TAX"],
  SUBSCRIPTION: ["COLLABORATION", "SUBSCRIPTION", "TAX"],
  ONE_OFF: ["COLLABORATION", "OPERATIONS", "TAX"],
};

/** Gateways that carry the Influrios account structure. Others (for example Flutterwave, M-Pesa) have no chain. */
export const CHAIN_GATEWAYS = ["stripe", "airwallex"] as const;

/**
 * Full gateways with one balance per currency and no sub-accounts (Kora). The Collaboration, Subscription,
 * Operations and Tax purposes are kept apart in the Influrios ledger instead of in separate gateway
 * accounts, so no account ids are needed. Kora signs webhooks with the secret key, so no separate webhook
 * secret is needed either.
 */
export const LEDGER_GATEWAYS = ["kora"] as const;

/** Every gateway that can take a whole country: collections, payouts, refunds and its purposes. */
export const FULL_GATEWAYS = [...CHAIN_GATEWAYS, ...LEDGER_GATEWAYS] as const;

export function isLedgerGateway(code: string | null | undefined): boolean {
  return (LEDGER_GATEWAYS as readonly string[]).includes(gatewayFamily(code));
}

/** "stripe_collab" → "stripe". The family decides which account structure applies. */
export function gatewayFamily(code: string | null | undefined): string {
  return (code ?? "").trim().toLowerCase().split(/[_-]/)[0] ?? "";
}

export function hasAccountChain(code: string | null | undefined): boolean {
  return (FULL_GATEWAYS as readonly string[]).includes(gatewayFamily(code));
}

export type GatewayFacts = {
  code: string;
  name: string;
  enabled: boolean;
  hasSecret: boolean;
  hasWebhook: boolean;
  /** Saved account id per role. On Stripe the main account is the platform balance and needs no id. */
  accounts: Partial<Record<PlatformRole, string>>;
  takesSubscriptions: boolean;
};

/**
 * What stops this gateway from taking the flow, in plain words. Empty means it holds the full chain.
 */
export function chainMissing(facts: GatewayFacts | null | undefined, flow: PaymentFlow): string[] {
  if (!facts) return ["gateway not added"];
  const family = gatewayFamily(facts.code);
  if (!hasAccountChain(family)) return [`${facts.name} has no Influrios account structure`];
  const missing: string[] = [];
  // Money moves only through the gateway saved under the family's own code ("stripe", "airwallex").
  if (facts.code.trim().toLowerCase() !== family) missing.push(`payments run only through the gateway with code "${family}"`);
  if (!facts.enabled) missing.push("gateway is off");
  if (!facts.hasSecret) missing.push("API key not saved");
  if (!facts.hasWebhook && !isLedgerGateway(family)) missing.push("webhook secret not saved");
  if (flow === "SUBSCRIPTION" && !facts.takesSubscriptions) missing.push("does not take subscriptions");
  // Ledger gateways keep each purpose in the Influrios ledger: no gateway account ids to check.
  if (isLedgerGateway(family)) return missing;
  const roles = FLOW_ACCOUNTS[flow];
  const idFor = (role: PlatformRole) => (facts.accounts[role] ?? "").trim();
  for (const role of roles) {
    if (role === "COLLABORATION" && family === "stripe") continue;
    if (!idFor(role)) missing.push(`${PLATFORM_ROLE_LABELS[role]} account not set`);
  }
  // One account never holds two roles.
  const seen = new Map<string, PlatformRole>();
  for (const role of ["COLLABORATION", "SUBSCRIPTION", "OPERATIONS", "TAX"] as const) {
    const id = idFor(role);
    if (!id) continue;
    const other = seen.get(id);
    if (other && (roles.includes(role) || roles.includes(other))) {
      missing.push(`${PLATFORM_ROLE_LABELS[other]} and ${PLATFORM_ROLE_LABELS[role]} share one account`);
    }
    seen.set(id, role);
  }
  return missing;
}

export function chainReady(facts: GatewayFacts | null | undefined, flow: PaymentFlow): boolean {
  return chainMissing(facts, flow).length === 0;
}
