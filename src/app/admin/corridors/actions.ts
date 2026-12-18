"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdminAction } from "@/app/admin/guard";
import {
  createCorridor,
  deleteCorridorGroup,
  saveCorridorGroup,
  setCorridorActive,
} from "@/lib/collab-control-plane";
import { PAYOUT_METHODS, savePayoutFallbackCurrency } from "@/lib/payout-readiness";

export async function actionToggleCorridor(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const countryCode = String(formData.get("countryCode") ?? "").trim().toUpperCase();
  const active = String(formData.get("active") ?? "") === "1";
  try {
    await setCorridorActive({ countryCode, active, actor: session.email });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update corridor.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  revalidatePath("/admin/collaboration-ops");
  redirect(`/admin/payment-settings?section=routes&saved=${active ? "activated" : "suspended"}`);
}

export async function actionCreateCorridor(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const methods = formData
    .getAll("payoutMethod")
    .map((value) => String(value))
    .filter((value) => (PAYOUT_METHODS as readonly string[]).includes(value));
  try {
    const countryCode = String(formData.get("countryCode") ?? "").trim().toUpperCase();
    await createCorridor({ countryCode, actor: session.email, collectionProviderCode: null, payoutMethods: methods });
    // A blank gateway follows the country's group (or none until it joins one).
    const { saveCountryGateway } = await import("@/lib/country-gateways");
    await saveCountryGateway({ countryCode, gatewayCode: String(formData.get("gatewayCode") ?? ""), actor: session.email });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not add that country.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=routes&saved=country");
}

export async function actionSaveCorridorGroup(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  try {
    await saveCorridorGroup({
      id: String(formData.get("id") ?? "") || undefined,
      name: String(formData.get("name") ?? ""),
      countryCodes: formData.getAll("countryCode").map((value) => String(value)),
      ...(formData.has("gatewayCode") ? { gatewayCode: String(formData.get("gatewayCode") ?? "") } : {}),
      actor: session.email,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save that country group.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=routes&saved=group");
}

export async function actionDeleteCorridorGroup(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  try {
    await deleteCorridorGroup({ id: String(formData.get("id") ?? ""), actor: session.email });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not remove that country group.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=routes&saved=group-removed");
}

export async function actionSavePayoutFallback(formData: FormData) {
  await requireAdminAction("collab_finance.manage");
  try {
    await savePayoutFallbackCurrency(String(formData.get("payoutFallbackCurrency") ?? ""));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the backup currency.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  redirect("/admin/payment-settings?section=routes&saved=backup");
}

/** Remove a country from the live list: out of its group, no gateway, route off. */
export async function actionRemoveCountryFromLive(formData: FormData) {
  const session = await requireAdminAction("collab_finance.manage");
  const countryCode = String(formData.get("countryCode") ?? "").trim().toUpperCase();
  let name = countryCode;
  try {
    const { removeCountryFromLive } = await import("@/lib/country-gateways");
    name = await removeCountryFromLive({ countryCode, actor: session.email });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not remove the country.";
    redirect(`/admin/payment-settings?section=routes&error=${encodeURIComponent(message)}`);
  }
  revalidatePath("/admin/payment-settings");
  revalidatePath("/admin/marketplace/settings");
  const back = String(formData.get("returnTo") ?? "") === "marketplace" ? "/admin/marketplace/settings?" : "/admin/payment-settings?section=routes&";
  redirect(`${back}saved=${encodeURIComponent(back.includes("marketplace") ? `removal of ${name} from Live` : `${name} removed from the live list`)}`);
}
