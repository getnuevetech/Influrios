/**
 * Fallback ID-check vendors: their saved settings, the per-country choice, and the adapter for each.
 * Settings live in IntegrationProvider (kind "kyc"); the API key is encrypted like every provider secret.
 */
import { prisma } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/provider-secrets";
import {
  SMILE_ID_DEFAULT_PRODUCT,
  SMILE_ID_DEFAULT_SCRIPT_URL,
  SMILE_ID_LIVE_URL,
  SMILE_ID_SANDBOX_URL,
  asSmileIdProduct,
  createSmileIdAdapter,
  type SmileIdSettings,
} from "@/lib/kyc-vendors/smile-id";
import { KYC_VENDOR_NAMES, asKycVendorCode, type KycVendorAdapter, type KycVendorCode } from "@/lib/kyc-vendors/types";

export const KYC_PROVIDER_KIND = "kyc";

export type SmileIdConfigView = {
  enabled: boolean;
  /** Partner ID and API key are both saved. */
  ready: boolean;
  partnerId: string;
  apiKeySaved: boolean;
  environment: "sandbox" | "live";
  scriptUrl: string;
  partnerName: string;
  defaultProduct: string;
};

function extraOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

async function smileIdRow() {
  return prisma.integrationProvider.findUnique({ where: { kind_code: { kind: KYC_PROVIDER_KIND, code: "smile_id" } } });
}

export async function loadSmileIdConfig(): Promise<SmileIdConfigView> {
  const row = await smileIdRow().catch(() => null);
  const extra = extraOf(row?.extraJson);
  const environment = row?.baseUrl === SMILE_ID_LIVE_URL ? "live" : "sandbox";
  const partnerId = (row?.publicKey ?? "").trim();
  const apiKeySaved = Boolean(row?.secretCipher);
  return {
    enabled: Boolean(row?.enabled),
    ready: Boolean(partnerId && apiKeySaved),
    partnerId,
    apiKeySaved,
    environment,
    scriptUrl: typeof extra.scriptUrl === "string" && extra.scriptUrl.trim() ? extra.scriptUrl.trim() : SMILE_ID_DEFAULT_SCRIPT_URL,
    partnerName: typeof extra.partnerName === "string" && extra.partnerName.trim() ? extra.partnerName.trim() : "Influrios",
    defaultProduct: asSmileIdProduct(typeof extra.defaultProduct === "string" ? extra.defaultProduct : "") ?? SMILE_ID_DEFAULT_PRODUCT,
  };
}

async function smileIdSettings(): Promise<SmileIdSettings | null> {
  const row = await smileIdRow().catch(() => null);
  if (!row?.enabled || !row.publicKey || !row.secretCipher) return null;
  const apiKey = decryptSecret(row.secretCipher);
  if (!apiKey) return null;
  const view = await loadSmileIdConfig();
  return { partnerId: view.partnerId, apiKey, environment: view.environment, scriptUrl: view.scriptUrl, partnerName: view.partnerName };
}

function validScriptUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function saveSmileIdConfig(input: {
  enabled: boolean;
  partnerId: string;
  /** Blank keeps the saved key. */
  apiKey: string;
  environment: string;
  scriptUrl: string;
  partnerName: string;
  defaultProduct: string;
}) {
  const partnerId = input.partnerId.trim().slice(0, 40);
  if (partnerId && !/^[A-Za-z0-9_-]+$/.test(partnerId)) throw new Error("The Smile ID partner ID has unexpected characters.");
  const environment = input.environment === "live" ? "live" : "sandbox";
  const scriptUrl = input.scriptUrl.trim() || SMILE_ID_DEFAULT_SCRIPT_URL;
  if (!validScriptUrl(scriptUrl)) throw new Error("The Smile ID script address must be an https address.");
  const product = asSmileIdProduct(input.defaultProduct) ?? SMILE_ID_DEFAULT_PRODUCT;
  const existing = await smileIdRow();
  const apiKey = input.apiKey.trim();
  const secretCipher = apiKey ? encryptSecret(apiKey) : existing?.secretCipher ?? null;
  if (input.enabled && (!partnerId || !secretCipher)) throw new Error("Save the Smile ID partner ID and API key before switching it on.");
  const data = {
    name: "Smile ID",
    enabled: input.enabled,
    publicKey: partnerId,
    secretCipher,
    baseUrl: environment === "live" ? SMILE_ID_LIVE_URL : SMILE_ID_SANDBOX_URL,
    extraJson: { scriptUrl, partnerName: input.partnerName.trim().slice(0, 80) || "Influrios", defaultProduct: product },
  };
  await prisma.integrationProvider.upsert({
    where: { kind_code: { kind: KYC_PROVIDER_KIND, code: "smile_id" } },
    update: data,
    create: { kind: KYC_PROVIDER_KIND, code: "smile_id", ...data },
  });
}

/** Vendors that are switched on and fully set up. */
export async function readyKycVendors(): Promise<KycVendorCode[]> {
  const smile = await loadSmileIdConfig().catch(() => null);
  return smile?.enabled && smile.ready ? ["smile_id"] : [];
}

export async function kycVendorAdapter(code: KycVendorCode, fetchImpl?: typeof fetch): Promise<KycVendorAdapter | null> {
  if (code === "smile_id") {
    const settings = await smileIdSettings();
    return settings ? createSmileIdAdapter(settings, fetchImpl) : null;
  }
  return null;
}

export type KycVendorChoice = { vendor: KycVendorCode; vendorName: string; product: string };

/** Every country's saved fallback vendor, ready or not (admin list). */
export async function listKycVendorCountries() {
  const rows = await prisma.kycVendorCountry.findMany({ orderBy: { countryCode: "asc" } });
  return rows
    .map((row) => {
      const vendor = asKycVendorCode(row.vendor);
      return vendor ? { countryCode: row.countryCode, vendor, vendorName: KYC_VENDOR_NAMES[vendor], product: row.product, updatedBy: row.updatedBy, updatedAt: row.updatedAt } : null;
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);
}

/** Fallback vendor per country, only where that vendor is switched on and set up. */
export async function readyKycVendorsByCountry(): Promise<Map<string, KycVendorChoice>> {
  const [rows, ready] = await Promise.all([listKycVendorCountries(), readyKycVendors()]);
  const smile = ready.includes("smile_id") ? await loadSmileIdConfig().catch(() => null) : null;
  const map = new Map<string, KycVendorChoice>();
  for (const row of rows) {
    if (!ready.includes(row.vendor)) continue;
    const product = row.product || (row.vendor === "smile_id" ? smile?.defaultProduct ?? "" : "");
    map.set(row.countryCode, { vendor: row.vendor, vendorName: row.vendorName, product });
  }
  return map;
}

/** Set or clear (vendor blank) a country's fallback ID-check vendor. */
export async function setKycVendorCountry(input: { countryCode: string; vendor: string; product: string; actor: string }) {
  const countryCode = input.countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error("Choose a country.");
  const vendor = asKycVendorCode(input.vendor);
  if (!vendor) {
    await prisma.kycVendorCountry.deleteMany({ where: { countryCode } });
    return null;
  }
  const product = vendor === "smile_id" ? asSmileIdProduct(input.product) ?? "" : "";
  return prisma.kycVendorCountry.upsert({
    where: { countryCode },
    update: { vendor, product, updatedBy: input.actor.slice(0, 120) },
    create: { countryCode, vendor, product, updatedBy: input.actor.slice(0, 120) },
  });
}
