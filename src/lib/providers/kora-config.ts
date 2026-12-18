/** Kora settings saved in Admin → Payment gateways (code "kora"). */
import { prisma } from "@/lib/db";
import { decryptSecret } from "@/lib/provider-secrets";
import { readProviderExtra } from "@/lib/providers";
import { koraKeyEnvironment, normalizeKoraBaseUrl, type KoraEnvironment } from "@/lib/providers/kora";

export const KORA_CODE = "kora";

export type KoraSettings = {
  secretKey: string;
  publicKey: string;
  baseUrl: string;
  /** Kora signs webhooks with the secret key. A separately saved webhook secret wins if present. */
  webhookSecret: string;
  environment: KoraEnvironment;
  /** Admin confirmed Kora Identity is approved and tested; only then does Kora run the ID check. */
  identityCheckOn: boolean;
  /** Kora split rule references (Kora dashboard) for plan payments and one-off fees. Deals are never split. */
  splitSubscription: string;
  splitOneOff: string;
};

type KoraSource = {
  enabled?: boolean;
  secretKey?: string | null;
  publicKey?: string | null;
  webhookSecret?: string | null;
  baseUrl?: string | null;
  identityCheckOn?: boolean | null;
  splitSubscription?: string | null;
  splitOneOff?: string | null;
};

/** Settings only when the gateway is on and holds a valid secret key. */
export function koraSettingsFrom(row: KoraSource | null): KoraSettings | null {
  if (!row?.enabled) return null;
  const secretKey = (row.secretKey ?? "").trim();
  const environment = koraKeyEnvironment(secretKey);
  if (!secretKey || !environment || !secretKey.startsWith("sk_")) return null;
  return {
    secretKey,
    publicKey: (row.publicKey ?? "").trim(),
    baseUrl: normalizeKoraBaseUrl(row.baseUrl),
    webhookSecret: (row.webhookSecret ?? "").trim() || secretKey,
    environment,
    identityCheckOn: Boolean(row.identityCheckOn),
    splitSubscription: (row.splitSubscription ?? "").trim(),
    splitOneOff: (row.splitOneOff ?? "").trim(),
  };
}

export async function loadKoraRow() {
  return prisma.integrationProvider.findUnique({ where: { kind_code: { kind: "payment", code: KORA_CODE } } });
}

export async function loadKoraConfig(): Promise<KoraSettings | null> {
  const row = await loadKoraRow();
  if (!row) return null;
  const extra = readProviderExtra(row.extraJson);
  return koraSettingsFrom({
    enabled: row.enabled,
    secretKey: row.secretCipher ? decryptSecret(row.secretCipher) : "",
    publicKey: row.publicKey,
    webhookSecret: row.webhookCipher ? decryptSecret(row.webhookCipher) : "",
    baseUrl: row.baseUrl,
    identityCheckOn: extra.identityCheckOn === "on",
    splitSubscription: extra.splitSubscription,
    splitOneOff: extra.splitOneOff,
  });
}
