/**
 * Influencer payout setup on Airwallex, in steps:
 *   1. identity: where Airwallex runs the identity check (switched on by admin) the influencer gets a full
 *      account and Airwallex's hosted check; everywhere else Influrios document KYC must be verified first;
 *   2. terms: the influencer accepts Airwallex's terms themselves (time, IP address and browser recorded);
 *      a ledger account takes the Global Recipient agreement, a full account the full service terms;
 *   3. account: Airwallex opens a ledger account (named after the verified person) or a full account;
 *   4. bank: a form built from Airwallex's rules for the country and currency; Airwallex checks the
 *      account and the account name, then saves it as the influencer's beneficiary.
 */
import { prisma } from "@/lib/db";
import { getAppOrigin } from "@/lib/billing";
import { countryCodeFromLocation } from "@/lib/contract-wizard";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { resolveKycRoute } from "@/lib/kyc-routing";
import { GATEWAY_ACCOUNT_SELECT } from "@/lib/payout-gateway-accounts";
import {
  AIRWALLEX_RECIPIENT_TERMS_URL,
  airwallexToken,
  createAirwallexBeneficiary,
  createAirwallexConnectedAccount,
  createAirwallexHostedOnboarding,
  createAirwallexLedgerAccount,
  gatewayStatusFromAirwallex,
  getAirwallexAccount,
  getAirwallexBankForm,
  influencerBeneficiary,
  ledgerAccountBody,
  nameCheckFromVerification,
  verifyAirwallexBankAccount,
  bankFormErrors,
  type BankFormField,
  type RecipientTerms,
} from "@/lib/providers/airwallex";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";

export const AIRWALLEX_FULL_TERMS_URL = "https://www.airwallex.com/terms/scale-user-terms-global";

export type AirwallexOnboardingStep = "identity" | "terms" | "bank" | "done" | "unavailable";

export type AirwallexOnboarding = {
  step: AirwallexOnboardingStep;
  /** ledger: Airwallex pays the influencer's own bank from the Collaboration account; full: Airwallex verified them and they hold a wallet. */
  mode: "ledger" | "full";
  message: string;
  termsUrl: string;
  accountId: string;
  accountStatus: string;
  beneficiaryId: string;
  nameCheck: string;
  legalName: string;
  countryCode: string;
  countryName: string;
  currency: string;
};

/** Split a verified legal name into first and last name: the last word is the family name. */
export function splitLegalName(legalName: string) {
  const words = legalName.trim().replace(/\s+/g, " ").split(" ").filter(Boolean);
  if (words.length < 2) return null;
  return { firstName: words.slice(0, -1).join(" "), lastName: words.at(-1)! };
}

async function airwallexAuth() {
  const settings = await loadAirwallexConfig();
  if (!settings) return { ok: false as const, error: "Airwallex is not connected yet. Ask an admin to save it on Payment gateways." };
  const login = await airwallexToken({ baseUrl: settings.baseUrl, clientId: settings.clientId, apiKey: settings.apiKey, loginAs: settings.holdingAccountId || undefined });
  if (!login.ok) return login;
  return { ok: true as const, settings, token: login.token };
}

async function creatorContext(creatorId: string) {
  const creator = await prisma.creator.findUnique({
    where: { id: creatorId },
    select: {
      id: true,
      slug: true,
      displayName: true,
      locationCountry: true,
      payoutProfile: { select: { primaryCurrency: true } },
      payoutGatewayAccounts: { select: { ...GATEWAY_ACCOUNT_SELECT, beneficiaryId: true, nameCheck: true, accountType: true, termsJson: true } },
    },
  });
  if (!creator) return null;
  const countryCode = countryCodeFromLocation(creator.locationCountry ?? null) ?? "";
  const corridor = countryCode ? await prisma.countryActivationCorridor.findUnique({ where: { countryCode }, select: { currency: true } }) : null;
  const currency = (creator.payoutProfile?.primaryCurrency || corridor?.currency || "USD").toUpperCase();
  const kyc = await prisma.creatorKycSubmission.findUnique({ where: { creatorSlug: creator.slug } });
  const route = await resolveKycRoute(countryCode || null);
  const link = creator.payoutGatewayAccounts.find((row) => row.gateway === "airwallex") ?? null;
  return { creator, countryCode, currency, kyc, route, link };
}

export async function airwallexOnboardingState(creatorId: string): Promise<AirwallexOnboarding> {
  const context = await creatorContext(creatorId);
  const blank = { accountId: "", accountStatus: "", beneficiaryId: "", nameCheck: "unchecked", legalName: "", countryCode: "", countryName: "", currency: "" };
  if (!context) return { ...blank, step: "unavailable", mode: "ledger", message: "Create your Influencer Card first.", termsUrl: "" };
  const mode: "ledger" | "full" = context.route.type === "gateway" && context.route.gateway === "airwallex" ? "full" : "ledger";
  const base = {
    ...blank,
    mode,
    termsUrl: mode === "full" ? AIRWALLEX_FULL_TERMS_URL : AIRWALLEX_RECIPIENT_TERMS_URL,
    accountId: context.link?.externalAccountId ?? "",
    accountStatus: context.link?.status ?? "",
    beneficiaryId: context.link?.beneficiaryId ?? "",
    nameCheck: context.link?.nameCheck ?? "unchecked",
    legalName: context.kyc?.legalName ?? "",
    countryCode: context.countryCode,
    countryName: corridorCountryByCode(context.countryCode)?.name ?? context.countryCode,
    currency: context.currency,
  };
  if (!context.countryCode) return { ...base, step: "unavailable", message: "Add your country to your profile first." };
  if (mode === "ledger" && (context.kyc?.status !== "verified" || !context.kyc.legalName || !context.kyc.dateOfBirth)) {
    return { ...base, step: "identity", message: "Finish Identity KYC first. Your payout account is opened in your verified name." };
  }
  if (!context.link) return { ...base, step: "terms", message: "Accept Airwallex's terms to open your payout account." };
  if (mode === "full" && context.link.status !== "VERIFIED") {
    return { ...base, step: "identity", message: "Finish Airwallex's identity check. This page updates once Airwallex approves it." };
  }
  if (!context.link.beneficiaryId) return { ...base, step: "bank", message: "Add the bank account in your own name that payouts go to." };
  return { ...base, step: "done", message: "Your Airwallex payout account is set up." };
}

/** Accept the terms and open the Airwallex account. Safe to repeat: Airwallex treats the same request id as one request. */
export async function acceptAirwallexTerms(input: { creatorId: string; email: string; terms: RecipientTerms }) {
  const context = await creatorContext(input.creatorId);
  if (!context) return { ok: false as const, error: "Create your Influencer Card first." };
  const state = await airwallexOnboardingState(input.creatorId);
  if (state.step !== "terms") return { ok: false as const, error: state.message };
  const auth = await airwallexAuth();
  if (!auth.ok) return auth;
  if (state.mode === "ledger") {
    if (!auth.settings.industryCategoryCode) return { ok: false as const, error: "Airwallex payout accounts are not ready yet. Ask an admin to finish the Airwallex settings." };
    const names = splitLegalName(context.kyc?.legalName ?? "");
    if (!names) return { ok: false as const, error: "Your verified legal name needs a first and last name." };
    const created = await createAirwallexLedgerAccount({
      baseUrl: auth.settings.baseUrl,
      token: auth.token,
      body: ledgerAccountBody({
        identifier: context.creator.id,
        email: input.email,
        firstName: names.firstName,
        lastName: names.lastName,
        dateOfBirth: context.kyc!.dateOfBirth,
        countryCode: context.countryCode,
        industryCategoryCode: auth.settings.industryCategoryCode,
        profileUrl: `${getAppOrigin()}/creators/${context.creator.slug}`,
        terms: input.terms,
      }),
    });
    if (!created.ok) return created;
    await saveAirwallexLink(context.creator.id, created.accountId, "ledger", created.status, input.terms, "RECIPIENT");
    return { ok: true as const };
  }
  const created = await createAirwallexConnectedAccount({
    baseUrl: auth.settings.baseUrl,
    token: auth.token,
    email: input.email,
    requestId: `connect_${context.creator.id}`,
    terms: input.terms,
    name: context.kyc?.legalName || context.creator.displayName,
    countryCode: context.countryCode,
  });
  if (!created.ok) return created;
  await saveAirwallexLink(context.creator.id, created.accountId, "full", "", input.terms, "FULL");
  const origin = getAppOrigin();
  const hosted = await createAirwallexHostedOnboarding({
    baseUrl: auth.settings.baseUrl,
    token: auth.token,
    accountId: created.accountId,
    template: auth.settings.hostedFlowTemplate,
    returnUrl: `${origin}/creator/earnings/airwallex?returned=1`,
    errorUrl: `${origin}/creator/earnings/airwallex`,
  });
  if (!hosted.ok) return hosted;
  return { ok: true as const, url: hosted.url };
}

async function saveAirwallexLink(creatorId: string, accountId: string, accountType: string, airwallexStatus: string, terms: RecipientTerms, agreement: string) {
  const status = gatewayStatusFromAirwallex(airwallexStatus);
  await prisma.payoutGatewayAccount.upsert({
    where: { creatorId_gateway: { creatorId, gateway: "airwallex" } },
    create: { creatorId, gateway: "airwallex", externalAccountId: accountId, accountType, status, termsJson: { ...terms, agreement } as never },
    update: { externalAccountId: accountId, accountType, status, termsJson: { ...terms, agreement } as never },
  });
}

/** The bank form for the influencer's country and payout currency, built from Airwallex's rules. */
export async function airwallexBankForm(creatorId: string): Promise<{ ok: true; fields: BankFormField[] } | { ok: false; error: string }> {
  const state = await airwallexOnboardingState(creatorId);
  if (state.step !== "bank" && state.step !== "done") return { ok: false, error: state.message };
  const auth = await airwallexAuth();
  if (!auth.ok) return auth;
  return getAirwallexBankForm({ baseUrl: auth.settings.baseUrl, token: auth.token, countryCode: state.countryCode, currency: state.currency });
}

/**
 * Check and save the influencer's bank account. The account name is always their verified legal name;
 * Airwallex's name check is stored and a mismatch stops payouts until it is fixed or overridden.
 */
export async function saveAirwallexBankAccount(input: { creatorId: string; values: Record<string, string> }) {
  const context = await creatorContext(input.creatorId);
  if (!context?.link) return { ok: false as const, error: "Open your Airwallex payout account first." };
  if (context.link.beneficiaryId) return { ok: false as const, error: "A bank account is already saved. Contact support to change it." };
  const legalName = context.kyc?.legalName ?? "";
  const names = splitLegalName(legalName);
  if (!names) return { ok: false as const, error: "Your verified legal name needs a first and last name." };
  const form = await airwallexBankForm(input.creatorId);
  if (!form.ok) return form;
  const errors = bankFormErrors(form.fields, input.values);
  if (errors.length) return { ok: false as const, error: errors.join(" ") };
  const auth = await airwallexAuth();
  if (!auth.ok) return auth;
  const { beneficiary } = influencerBeneficiary({
    fields: form.fields,
    values: input.values,
    legalName,
    firstName: names.firstName,
    lastName: names.lastName,
    countryCode: context.countryCode,
    currency: context.currency,
    ledgerAccountId: context.link.accountType === "ledger" ? context.link.externalAccountId : "",
  });
  if (context.link.accountType !== "ledger") delete (beneficiary.additional_info as Record<string, unknown> | undefined)?.recipient_account_id;
  const verified = await verifyAirwallexBankAccount({ baseUrl: auth.settings.baseUrl, token: auth.token, beneficiary });
  const nameCheck = verified.ok ? nameCheckFromVerification(verified.check) : "cannot_verify";
  if (nameCheck === "invalid") return { ok: false as const, error: "Airwallex says this bank account does not exist or is closed. Check the details." };
  const created = await createAirwallexBeneficiary({
    baseUrl: auth.settings.baseUrl,
    token: auth.token,
    beneficiary,
    nickname: legalName,
  });
  if (!created.ok) return created;
  const holderName = verified.ok && verified.check.resolvedName ? verified.check.resolvedName : legalName;
  await prisma.payoutGatewayAccount.update({
    where: { creatorId_gateway: { creatorId: input.creatorId, gateway: "airwallex" } },
    data: { beneficiaryId: created.beneficiaryId, holderName, nameCheck },
  });
  await prisma.auditLog
    .create({
      data: {
        actor: "influencer",
        action: "airwallex.beneficiary_saved",
        objectType: "PayoutGatewayAccount",
        objectId: input.creatorId,
        after: { nameCheck, code: verified.ok ? verified.check.code : "unchecked", nameMatch: verified.ok ? verified.check.nameMatch : "" },
      },
    })
    .catch(() => undefined);
  return { ok: true as const, nameCheck };
}

/** Read the account status from Airwallex and store it (used on return from the hosted check and by the sweep). */
export async function refreshAirwallexAccountStatus(creatorId: string) {
  const link = await prisma.payoutGatewayAccount.findUnique({ where: { creatorId_gateway: { creatorId, gateway: "airwallex" } } });
  if (!link) return null;
  const auth = await airwallexAuth();
  if (!auth.ok) return null;
  const read = await getAirwallexAccount({ baseUrl: auth.settings.baseUrl, token: auth.token, accountId: link.externalAccountId });
  if (!read.ok) return null;
  const status = gatewayStatusFromAirwallex(read.status);
  if (status !== link.status) {
    await prisma.payoutGatewayAccount.update({
      where: { id: link.id },
      data: { status, ...(status === "VERIFIED" ? { verifiedAt: new Date() } : {}) },
    });
  }
  // A full account verified by Airwallex completes KYC for countries where Airwallex is the KYC gateway.
  if (status === "VERIFIED" && link.accountType === "full") {
    const creator = await prisma.creator.findUnique({ where: { id: creatorId }, select: { slug: true, locationCountry: true } });
    const route = await resolveKycRoute(countryCodeFromLocation(creator?.locationCountry ?? null));
    if (creator && route.type === "gateway" && route.gateway === "airwallex") {
      const existing = await prisma.creatorKycSubmission.findUnique({ where: { creatorSlug: creator.slug } });
      if (existing?.status !== "verified") {
        await prisma.creatorKycSubmission.upsert({
          where: { creatorSlug: creator.slug },
          update: { creatorId, kycModel: "gateway", gatewaySessionId: link.externalAccountId, status: "pending_gateway" },
          create: { creatorSlug: creator.slug, creatorId, countryCode: "", kycModel: "gateway", gatewaySessionId: link.externalAccountId, status: "pending_gateway", detailsJson: { source: "airwallex_account" } },
        });
        const { completeGatewayKyc } = await import("@/lib/kyc-document");
        await completeGatewayKyc({ creatorSlug: creator.slug, decision: "verified", provider: "airwallex" });
      }
    }
  }
  return status;
}

/** Open Airwallex's hosted identity check again for a full account that is not verified yet. */
export async function reopenAirwallexIdentityCheck(creatorId: string) {
  const link = await prisma.payoutGatewayAccount.findUnique({ where: { creatorId_gateway: { creatorId, gateway: "airwallex" } } });
  if (!link || link.accountType !== "full") return { ok: false as const, error: "There is no Airwallex identity check to continue." };
  const auth = await airwallexAuth();
  if (!auth.ok) return auth;
  const origin = getAppOrigin();
  return createAirwallexHostedOnboarding({
    baseUrl: auth.settings.baseUrl,
    token: auth.token,
    accountId: link.externalAccountId,
    template: auth.settings.hostedFlowTemplate,
    returnUrl: `${origin}/creator/earnings/airwallex?returned=1`,
    errorUrl: `${origin}/creator/earnings/airwallex`,
  });
}

/** Background: read Airwallex accounts still waiting for review, so approvals show up without a page visit. */
export async function refreshPendingAirwallexAccounts(limit = 25) {
  const rows = await prisma.payoutGatewayAccount.findMany({
    where: { gateway: "airwallex", status: { in: ["UNVERIFIED", "PENDING"] } },
    select: { creatorId: true },
    orderBy: { updatedAt: "asc" },
    take: limit,
  });
  let verified = 0;
  for (const row of rows) if ((await refreshAirwallexAccountStatus(row.creatorId).catch(() => null)) === "VERIFIED") verified += 1;
  return { checked: rows.length, verified };
}
