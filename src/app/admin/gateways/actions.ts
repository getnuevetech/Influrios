"use server";

import { isAirwallexAccountId } from "@/lib/providers/airwallex";

import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import { setProductSwitch } from "@/lib/product-switches";
import {
  gatewayRemovalImpact,
  removePaymentGateway,
  saveProvider,
  clearDefaultBackupGateway,
  setDefaultBackupGateway,
} from "@/lib/providers";

function clean(value: FormDataEntryValue | null) {
  return String(value ?? "");
}

export async function actionSaveGateway(formData: FormData) {
  await requireAdminAction("gateways.edit");
  try {
    for (const field of ["holdingAccountId", "operationsAccountId"] as const) {
      const value = clean(formData.get(field));
      if (value && !isAirwallexAccountId(value)) {
        throw new Error(`${field === "holdingAccountId" ? "Collaboration" : "Operations"} account id must be an Airwallex account id starting with acct_ (Airwallex: Settings → Account details). Nothing was saved.`);
      }
    }
    const holding = clean(formData.get("holdingAccountId"));
    if (holding && clean(formData.get("code")) === "airwallex") {
      const { listPlatformAccounts } = await import("@/lib/platform-accounts");
      const clash = (await listPlatformAccounts("airwallex")).find((row) => row.role !== "COLLABORATION" && row.externalAccountId === holding);
      if (clash) {
        throw new Error(`That account is saved as ${clash.role.charAt(0) + clash.role.slice(1).toLowerCase()} on Account roles. The Collaboration account is the main account and every role needs its own account. Nothing was saved.`);
      }
    }
    await saveProvider({
      id: clean(formData.get("id")) || undefined,
      kind: "payment",
      code: clean(formData.get("code")),
      name: clean(formData.get("name")),
      enabled: formData.get("enabled") === "1",
      baseUrl: clean(formData.get("baseUrl")),
      publicKey: clean(formData.get("publicKey")),
      secret: clean(formData.get("secret")),
      webhook: clean(formData.get("webhook")),
      model: "",
      clearSecret: formData.get("clearSecret") === "1",
      clearWebhook: formData.get("clearWebhook") === "1",
      ...(formData.has("holdingAccountId") ? { holdingAccountId: clean(formData.get("holdingAccountId")) } : {}),
      ...(formData.has("operationsAccountId") ? { operationsAccountId: clean(formData.get("operationsAccountId")) } : {}),
      ...(formData.has("hostedFlowTemplate") ? { hostedFlowTemplate: clean(formData.get("hostedFlowTemplate")) } : {}),
      ...(formData.has("legalEntityId") ? { legalEntityId: clean(formData.get("legalEntityId")) } : {}),
      ...(formData.has("industryCategoryCode") ? { industryCategoryCode: clean(formData.get("industryCategoryCode")) } : {}),
      ...(formData.has("identityCheckField") ? { identityCheckOn: formData.get("identityCheckOn") === "1" } : {}),
      ...(formData.has("subscriptionMode") ? { subscriptionMode: clean(formData.get("subscriptionMode")) } : {}),
      ...(formData.has("splitSubscription") ? { splitSubscription: clean(formData.get("splitSubscription")) } : {}),
      ...(formData.has("splitOneOff") ? { splitOneOff: clean(formData.get("splitOneOff")) } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the gateway.";
    redirect(`/admin/payment-settings?section=providers&error=${encodeURIComponent(message)}`);
  }
  redirect("/admin/payment-settings?section=providers&saved=gateway");
}

export async function actionSaveConnect(formData: FormData) {
  await requireAdminAction("gateways.edit");
  try {
    await saveProvider({
      id: clean(formData.get("id")) || undefined,
      kind: "connect",
      code: clean(formData.get("code")),
      name: clean(formData.get("name")),
      enabled: formData.get("enabled") === "1",
      baseUrl: "",
      publicKey: "",
      secret: clean(formData.get("secret")),
      webhook: "",
      model: "",
      clearSecret: formData.get("clearSecret") === "1",
    });
    await setProductSwitch("stripe_connect", formData.get("stripe_connect") === "on");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save Stripe Connect.";
    redirect(`/admin/payment-settings?section=providers&error=${encodeURIComponent(message)}`);
  }
  redirect("/admin/payment-settings?section=providers&saved=connect");
}

export async function actionAssignCountryGateway(formData: FormData) {
  await requireAdminAction("gateways.edit");
  void formData;
  redirect(
    `/admin/payment-settings?section=routes&error=${encodeURIComponent("The payout gateway for a country is edited on Country routes.")}`,
  );
}

export async function actionSetDefaultBackupGateway(formData: FormData) {
  await requireAdminAction("gateways.edit");
  const section = clean(formData.get("returnTo")) === "routes" ? "routes" : "providers";
  const providerId = clean(formData.get("providerId"));
  try {
    if (providerId) await setDefaultBackupGateway(providerId);
    else await clearDefaultBackupGateway();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the default gateway.";
    redirect(`/admin/payment-settings?section=${section}&error=${encodeURIComponent(message)}`);
  }
  redirect(`/admin/payment-settings?section=${section}&saved=${encodeURIComponent("default gateway")}`);
}

export async function actionGatewayRemovalImpact(providerId: string) {
  await requireAdminAction("gateways.edit");
  return gatewayRemovalImpact(providerId);
}

export async function actionRemoveGateway(formData: FormData) {
  await requireAdminAction("gateways.edit");
  const providerId = clean(formData.get("providerId"));
  const newDefaultProviderId = clean(formData.get("newDefaultProviderId")) || null;
  const countryCodes = formData.getAll("countryCode").map((value) => clean(value)).filter(Boolean);
  const replacementProviderIds = formData.getAll("replacementProviderId").map((value) => clean(value));
  const replacements = countryCodes.map((countryCode, index) => ({
    countryCode,
    providerId: replacementProviderIds[index] ?? "",
  }));
  try {
    await removePaymentGateway({
      providerId,
      replacements: replacements.filter((row) => row.providerId),
      newDefaultProviderId,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not remove the gateway.";
    redirect(`/admin/payment-settings?section=providers&error=${encodeURIComponent(message)}`);
  }
  redirect("/admin/payment-settings?section=providers&saved=removed");
}


/** Reads Kora's balances with the saved secret key. Moves no money. */
export async function actionTestKora() {
  await requireAdminAction("gateways.edit");
  const { loadKoraConfig } = await import("@/lib/providers/kora-config");
  const { readKoraBalances } = await import("@/lib/providers/kora");
  const settings = await loadKoraConfig().catch(() => null);
  if (!settings) {
    redirect(`/admin/payment-settings?section=providers&error=${encodeURIComponent("Save a Kora secret key (sk_test_… or sk_live_…) and enable Kora first.")}`);
  }
  const result = await readKoraBalances({ baseUrl: settings.baseUrl, secret: settings.secretKey });
  if (!result.ok) {
    redirect(`/admin/payment-settings?section=providers&error=${encodeURIComponent(`Kora refused the key: ${result.error}`)}`);
  }
  const env = settings.environment === "sandbox" ? "test" : "live";
  const balances = result.data.length
    ? result.data.map((row) => `${row.currency} ${row.available.toLocaleString("en-US")}`).join(", ")
    : "no balances yet";
  redirect(`/admin/payment-settings?section=providers&saved=${encodeURIComponent(`Kora ${env} key works. Balances: ${balances}.`)}`);
}
