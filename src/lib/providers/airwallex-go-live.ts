/**
 * Airwallex go-live checks for admin: everything that must be true before real money runs through
 * Airwallex, each with what to do when it is not. Reads only; changes nothing.
 */
import { prisma } from "@/lib/db";
import { listPlatformAccounts } from "@/lib/platform-accounts";
import { AIRWALLEX_PRODUCTION_URL, airwallexToken, getAirwallexBalances } from "@/lib/providers/airwallex";
import { airwallexEnvironment, loadAirwallexConfig } from "@/lib/providers/airwallex-config";

export type GoLiveCheck = {
  key: string;
  label: string;
  /** pass: ready. fail: blocks go-live. info: worth knowing, does not block. */
  state: "pass" | "fail" | "info";
  detail: string;
};

const DAY = 24 * 60 * 60 * 1000;

export const AIRWALLEX_WEBHOOK_EVENTS = [
  "payment_intent.succeeded",
  "refund.accepted",
  "refund.settled",
  "refund.failed",
  "payout.transfer.paid",
  "payout.transfer.failed",
  "payout.transfer.cancelled",
  "connected_account_transfer.settled",
  "connected_account_transfer.failed",
  "connected_account_transfer.suspended",
  "checkout_session.completed",
  "subscription.active",
  "subscription.modified",
  "subscription.unpaid",
  "subscription.cancelled",
  "invoice.payment.paid",
] as const;

export async function airwallexGoLiveChecks(now = new Date()): Promise<GoLiveCheck[]> {
  const checks: GoLiveCheck[] = [];
  const settings = await loadAirwallexConfig().catch(() => null);
  if (!settings) {
    return [{ key: "keys", label: "Airwallex keys", state: "fail", detail: "Save the client id and API key on Payment gateways and turn Airwallex on." }];
  }
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  checks.push({ key: "keys", label: "Airwallex keys", state: login.ok ? "pass" : "fail", detail: login.ok ? "Airwallex accepted the saved keys." : `Airwallex refused the saved keys: ${login.error}` });
  const environment = airwallexEnvironment(settings.baseUrl);
  checks.push({
    key: "environment",
    label: "Live environment",
    state: environment === "production" ? "pass" : "fail",
    detail:
      environment === "production"
        ? "Real payments: the base URL is Airwallex production."
        : `Still on the sandbox. To go live, save production keys and set the base URL to ${AIRWALLEX_PRODUCTION_URL}.`,
  });
  checks.push({
    key: "webhook_secret",
    label: "Webhook secret",
    state: settings.webhookSecret ? "pass" : "fail",
    detail: settings.webhookSecret
      ? "Saved. Airwallex events are verified with it."
      : `Create a webhook to https://influrios.com/api/marketplace/webhook for: ${AIRWALLEX_WEBHOOK_EVENTS.join(", ")}; then save its secret.`,
  });
  const lastEvent = await prisma.processedWebhook
    .findFirst({ where: { provider: { in: ["marketplace:airwallex", "airwallex", "airwallex:received"] } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } })
    .catch(() => null);
  const recentMovement = await prisma.moneyMovement.findFirst({ where: { gateway: "airwallex", status: "settled" }, orderBy: { settledAt: "desc" }, select: { settledAt: true } }).catch(() => null);
  const lastSeen = [lastEvent?.createdAt, recentMovement?.settledAt].filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0];
  checks.push({
    key: "webhook_received",
    label: "Events arriving",
    state: lastSeen && now.getTime() - lastSeen.getTime() < 14 * DAY ? "pass" : "fail",
    detail: lastSeen
      ? `Last Airwallex event handled ${lastSeen.toISOString().slice(0, 16).replace("T", " ")} UTC.`
      : "No Airwallex event has been handled yet. Send a test event from Airwallex to confirm the webhook.",
  });
  checks.push({
    key: "main_account",
    label: "Main account id",
    state: settings.holdingAccountId ? "pass" : "info",
    detail: settings.holdingAccountId
      ? `${settings.holdingAccountId}. Influrios logs in as this account for payments and the main wallet.`
      : "Not saved. Needed when the API key is linked to several accounts: save the main account id as the Collaboration account on Account roles.",
  });
  let legalEntity = settings.legalEntityId;
  if (!legalEntity && login.ok) {
    const { getAirwallexLegalEntityId } = await import("@/lib/providers/airwallex");
    const read = await getAirwallexLegalEntityId({ baseUrl: settings.baseUrl, token: login.token });
    if (read.ok) legalEntity = read.legalEntityId;
  }
  checks.push({
    key: "legal_entity",
    label: "Influrios legal entity",
    state: legalEntity ? "pass" : "fail",
    detail: legalEntity
      ? `${legalEntity}${settings.legalEntityId ? " (saved)" : " (read from Airwallex)"}. Subscription, Tax and Operations are opened under it.`
      : "Airwallex did not return the legal entity of the main account.",
  });
  checks.push({
    key: "industry_code",
    label: "Industry code for influencer accounts",
    state: settings.industryCategoryCode ? "pass" : "fail",
    detail: settings.industryCategoryCode ? "Saved." : "Save the industry category code on Payment gateways (used when an influencer's account is opened).",
  });
  const roles = await listPlatformAccounts("airwallex").catch(() => []);
  const missing = (["SUBSCRIPTION", "TAX", "OPERATIONS"] as const).filter((role) => !roles.some((row) => row.role === role && row.externalAccountId));
  const ids = [settings.holdingAccountId, ...roles.filter((row) => row.role !== "COLLABORATION").map((row) => row.externalAccountId)].filter(Boolean);
  const shared = ids.length !== new Set(ids).size;
  checks.push({
    key: "separate_accounts",
    label: "Collaboration, Subscription, Operations and Tax are separate",
    state: shared ? "fail" : "pass",
    detail: shared
      ? "Two roles use the same Airwallex account. Influrios keeps deal money (Collaboration), subscriptions (Subscription), tax and fees in four separate accounts, as on Stripe. Create the missing account in Airwallex and save it."
      : "Each role has its own account.",
  });
  checks.push({
    key: "accounts",
    label: "Subscription, Tax and Operations accounts",
    state: missing.length === 0 ? "pass" : "fail",
    detail: missing.length === 0 ? "All three are saved." : `Create or save: ${missing.map((role) => role.charAt(0) + role.slice(1).toLowerCase()).join(", ")} (Account roles).`,
  });
  if (login.ok) {
    const unreadable: string[] = [];
    for (const wallet of [{ role: "Collaboration (main)", id: "" }, ...roles.filter((row) => row.role !== "COLLABORATION").map((row) => ({ role: row.role, id: row.externalAccountId }))]) {
      const { airwallexSessionFor } = await import("@/lib/providers/airwallex-config");
      const account = wallet.id ? await airwallexSessionFor(wallet.id) : { ok: true as const, baseUrl: settings.baseUrl, token: login.token };
      const read = account.ok ? await getAirwallexBalances({ baseUrl: account.baseUrl, token: account.token }) : account;
      if (!read.ok) unreadable.push(wallet.role);
    }
    checks.push({
      key: "balances",
      label: "Wallet balances readable",
      state: unreadable.length === 0 ? "pass" : "fail",
      detail: unreadable.length === 0 ? "Every wallet's balance can be read." : `Could not read: ${unreadable.join(", ")}. The API key needs access to every account in the Influrios organisation, and the saved account ids must be those accounts.`,
    });
  }
  const failed = await prisma.moneyMovement.count({ where: { gateway: "airwallex", status: "failed" } }).catch(() => 0);
  checks.push({
    key: "failed_movements",
    label: "No failed transfers",
    state: failed === 0 ? "pass" : "fail",
    detail: failed === 0 ? "Nothing failed." : `${failed} transfer${failed === 1 ? "" : "s"} failed. See the daily check below for each one and what to do.`,
  });
  const open = await prisma.gatewayReconciliationItem
    .count({ where: { explainedAt: null, reconciliation: { gateway: "airwallex", day: { gte: new Date(now.getTime() - 14 * DAY) } } } })
    .catch(() => 0);
  const lastCheck = await prisma.gatewayReconciliation.findFirst({ where: { gateway: "airwallex" }, orderBy: { day: "desc" }, select: { day: true } }).catch(() => null);
  checks.push({
    key: "reconciliation",
    label: "Daily balance check",
    state: !lastCheck ? "info" : open === 0 ? "pass" : "fail",
    detail: !lastCheck ? "No day checked yet. It runs daily, or run one below." : open === 0 ? "Every balance change in the last 14 days is explained." : `${open} item${open === 1 ? "" : "s"} to explain below.`,
  });
  checks.push({
    key: "identity",
    label: "Identity checks",
    state: "info",
    detail: settings.identityCheckOn && settings.hostedFlowTemplate ? "Airwallex verifies identity where it covers the country." : "Document upload KYC is used for Airwallex countries (Airwallex identity check is off).",
  });
  checks.push({
    key: "subscriptions",
    label: "Subscriptions",
    state: "info",
    detail: settings.subscriptionMode === "gateway" ? "Airwallex renews subscriptions and keeps the card." : "Pay link each period; no card is saved.",
  });
  const routed = await prisma.paymentCountryRoute.count({ where: { active: true, provider: { code: "airwallex" } } }).catch(() => 0);
  checks.push({ key: "countries", label: "Countries on Airwallex", state: "info", detail: routed ? `${routed} countr${routed === 1 ? "y routes" : "ies route"} to Airwallex.` : "No country routes to Airwallex yet (Country routes)." });
  return checks;
}
