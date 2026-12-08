import { prisma } from "@/lib/db";
import { decryptSecret } from "@/lib/provider-secrets";
import { readProviderExtra } from "@/lib/providers";
import { AIRWALLEX_SANDBOX_URL, airwallexToken, normalizeAirwallexBaseUrl } from "@/lib/providers/airwallex";

export type AirwallexSettings = {
  clientId: string;
  apiKey: string;
  webhookSecret: string;
  baseUrl: string;
  holdingAccountId: string;
  operationsAccountId: string;
  /** Hosted KYC/onboarding template open id from Airwallex Account Manager. */
  hostedFlowTemplate: string;
  legalEntityId: string;
  industryCategoryCode: string;
  /** Admin confirmed the hosted identity check works; only then does Airwallex do KYC. */
  identityCheckOn: boolean;
  /** How new subscriptions renew: Airwallex's subscription service, or a pay link each period (default). */
  subscriptionMode: "gateway" | "pay_link";
};

type AirwallexSource = {
  enabled?: boolean;
  clientId?: string | null;
  apiKey?: string | null;
  webhookSecret?: string | null;
  baseUrl?: string | null;
  holdingAccountId?: string | null;
  operationsAccountId?: string | null;
  hostedFlowTemplate?: string | null;
  legalEntityId?: string | null;
  industryCategoryCode?: string | null;
  identityCheckOn?: string | null;
  subscriptionMode?: string | null;
};

/** Sandbox and production are different saved accounts. The event cannot choose this. */
export function airwallexEnvironment(baseUrl: string) {
  const host = baseUrl.trim().toLowerCase();
  if (host.includes("sandbox") || host.includes("api-demo") || host.includes("demo")) return "sandbox";
  return "production";
}

function filled(value: string | null | undefined) {
  return value?.trim() ?? "";
}

/** Admin row when it is enabled and has a client id, API key, and base URL. Otherwise the environment. */
export function airwallexSettingsFromSources(input: {
  row: AirwallexSource | null;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
}): AirwallexSettings | null {
  const env = (input.env ?? process.env) as Record<string, string | undefined>;
  const row = input.row;
  const fromRow =
    row?.enabled && filled(row.clientId) && filled(row.apiKey) && filled(row.baseUrl)
      ? {
          clientId: filled(row.clientId),
          apiKey: filled(row.apiKey),
          webhookSecret: filled(row.webhookSecret),
          baseUrl: normalizeAirwallexBaseUrl(filled(row.baseUrl)),
          holdingAccountId: filled(row.holdingAccountId),
          operationsAccountId: filled(row.operationsAccountId),
          hostedFlowTemplate: filled(row.hostedFlowTemplate),
          legalEntityId: filled(row.legalEntityId),
          industryCategoryCode: filled(row.industryCategoryCode),
          identityCheckOn: filled(row.identityCheckOn) === "on",
          subscriptionMode: filled(row.subscriptionMode) === "gateway" ? ("gateway" as const) : ("pay_link" as const),
        }
      : null;
  if (fromRow) {
    return {
      ...fromRow,
      webhookSecret: fromRow.webhookSecret || filled(env.AIRWALLEX_WEBHOOK_SECRET),
      holdingAccountId: fromRow.holdingAccountId || filled(env.AIRWALLEX_HOLDING_ACCOUNT_ID),
      operationsAccountId: fromRow.operationsAccountId || filled(env.AIRWALLEX_OPERATIONS_ACCOUNT_ID),
      hostedFlowTemplate: fromRow.hostedFlowTemplate || filled(env.AIRWALLEX_HOSTED_FLOW_TEMPLATE),
    };
  }
  const clientId = filled(env.AIRWALLEX_CLIENT_ID);
  const apiKey = filled(env.AIRWALLEX_API_KEY);
  const baseUrl = filled(env.AIRWALLEX_BASE_URL || AIRWALLEX_SANDBOX_URL);
  if (!clientId || !apiKey) return null;
  return {
    clientId,
    apiKey,
    webhookSecret: filled(env.AIRWALLEX_WEBHOOK_SECRET),
    baseUrl: normalizeAirwallexBaseUrl(baseUrl),
    holdingAccountId: filled(env.AIRWALLEX_HOLDING_ACCOUNT_ID),
    operationsAccountId: filled(env.AIRWALLEX_OPERATIONS_ACCOUNT_ID),
    hostedFlowTemplate: filled(env.AIRWALLEX_HOSTED_FLOW_TEMPLATE),
    legalEntityId: filled(env.AIRWALLEX_LEGAL_ENTITY_ID),
    industryCategoryCode: filled(env.AIRWALLEX_INDUSTRY_CATEGORY_CODE),
    identityCheckOn: false,
    subscriptionMode: filled(env.AIRWALLEX_SUBSCRIPTION_MODE) === "gateway" ? "gateway" : "pay_link",
  };
}

export async function loadAirwallexConfig(): Promise<AirwallexSettings | null> {
  try {
    const row = await prisma.integrationProvider.findUnique({
      where: { kind_code: { kind: "payment", code: "airwallex" } },
    });
    const extra = readProviderExtra(row?.extraJson);
    const apiKey = row?.secretCipher ? decryptSecret(row.secretCipher) : "";
    const webhookSecret = row?.webhookCipher ? decryptSecret(row.webhookCipher) : "";
    // The Collaboration account is saved on Account roles with the other three; older setups kept it here.
    const { platformAccountId } = await import("@/lib/platform-accounts");
    const collaboration = await platformAccountId("airwallex", "COLLABORATION").catch(() => "");
    const settings = airwallexSettingsFromSources({
      row: row
        ? {
            enabled: row.enabled,
            clientId: row.publicKey,
            apiKey,
            webhookSecret,
            baseUrl: row.baseUrl,
            holdingAccountId: extra.holdingAccountId,
            operationsAccountId: extra.operationsAccountId,
            hostedFlowTemplate: extra.hostedFlowTemplate,
            legalEntityId: extra.legalEntityId,
            industryCategoryCode: extra.industryCategoryCode,
            identityCheckOn: extra.identityCheckOn,
            subscriptionMode: extra.subscriptionMode,
          }
        : null,
    });
    return settings && collaboration ? { ...settings, holdingAccountId: collaboration } : settings;
  } catch {
    return airwallexSettingsFromSources({ row: null });
  }
}

/**
 * A session for one Influrios account. Subscription, Tax and Operations are other accounts in the same
 * Airwallex organisation, so Influrios logs in as that account (x-login-as) rather than acting on behalf
 * of a connected account. With no account id, the session is the main (Collaboration) account: its id is saved
 * on Account roles, because a key linked to several accounts only gets organisation-level access
 * unless the login names an account.
 */
export async function airwallexSessionFor(accountId?: string) {
  const settings = await loadAirwallexConfig();
  if (!settings) return { ok: false as const, error: "Airwallex is not connected." };
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: accountId || settings.holdingAccountId || undefined });
  if (!login.ok) return login;
  return { ok: true as const, baseUrl: settings.baseUrl, token: login.token };
}
