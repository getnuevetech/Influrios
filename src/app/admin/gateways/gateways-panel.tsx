import Link from "next/link";
import { paymentSettingsHref, paymentSettingsParams } from "@/app/admin/payment-settings/owner";
import {
  actionSaveConnect,
  actionSaveGateway,
  actionSetDefaultBackupGateway,
  actionTestKora,
} from "@/app/admin/gateways/actions";
import { GatewayFeeEditor } from "@/app/admin/gateways/gateway-fee-editor";
import { RemoveGatewayButton } from "@/app/admin/gateways/remove-gateway-button";
import { requireAdminPage } from "@/app/admin/guard";
import { AdminCollapse } from "@/components/admin-collapse";
import { hasPermission } from "@/lib/admin-auth";
import { getAppOrigin } from "@/lib/billing";
import { productSwitch } from "@/lib/product-switches";
import { gatewayFamily } from "@/lib/payment-flows";
import { loadPricingCatalog } from "@/lib/pricing/store";
import { gatewayCredentialLabels, getDefaultBackupGateway, listProviders } from "@/lib/providers";

export const dynamic = "force-dynamic";
export const metadata = { title: "Payment gateways · Admin" };

const inputClass = "mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function AdminGatewaysPanel({ searchParams }: Props) {
  const session = await requireAdminPage("gateways");
  const canEdit = hasPermission(session, "gateways.edit");
  const params = paymentSettingsParams(await searchParams);
  let providers: Awaited<ReturnType<typeof listProviders>> = [];
  let connectProviders: Awaited<ReturnType<typeof listProviders>> = [];
  let defaultBackup: Awaited<ReturnType<typeof getDefaultBackupGateway>> = null;
  let connectOn = false;
  let dbError = false;
  let pricing: Awaited<ReturnType<typeof loadPricingCatalog>> | null = null;
  try {
    [providers, connectProviders, defaultBackup, connectOn] = await Promise.all([
      listProviders("payment"),
      listProviders("connect"),
      getDefaultBackupGateway(),
      productSwitch("stripe_connect"),
    ]);
  } catch (error) {
    console.error("admin gateways", error);
    dbError = true;
  }
  pricing = dbError ? null : await loadPricingCatalog().catch(() => null);
  const countriesOn: Record<string, number> = {};
  for (const family of Object.values(pricing?.countryGateway ?? {})) countriesOn[family] = (countriesOn[family] ?? 0) + 1;

  const savedMessage =
    params.saved === "removed"
      ? "Gateway removed."
      : params.saved === "default"
        ? "Default gateway saved."
        : params.saved && params.saved.startsWith("Kora ")
          ? params.saved
          : params.saved
            ? "Saved."
            : null;

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
        ← Admin
      </Link>
      <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Payment gateways</h1>
      <p className="mt-2 text-sm text-muted">
        Credentials live here. Country collection, holding, and conflicts are on{" "}
        <Link href={paymentSettingsHref("routes")} className="font-semibold text-violet hover:underline">
          Country routes
        </Link>
        .
      </p>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        Save each gateway&apos;s credentials and its transaction fee here. Each country&apos;s gateway, its groups and the default gateway are chosen on
        Country routes.
      </p>
      {savedMessage ? <p className="mt-4 text-sm font-semibold text-emerald-700">{savedMessage}</p> : null}
      {params.error ? <p className="mt-4 text-sm font-semibold text-amber-800">{params.error}</p> : null}
      {dbError ? <p className="mt-4 text-sm text-amber-800">The database is unavailable.</p> : null}
      {process.env.STRIPE_SECRET_KEY?.trim() && providers.some((row) => row.code === "stripe" && row.secret !== "missing") ? (
        <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
          The server&apos;s STRIPE_SECRET_KEY setting is used for Stripe instead of the key saved here. Remove it from the
          server&apos;s environment to use the saved key.
        </p>
      ) : null}

      <p className="mt-6 rounded-2xl border border-[#E4EBFF] bg-white p-4 text-sm text-muted">
        Default gateway:{" "}
        <span className="font-semibold text-indigo">{defaultBackup ? defaultBackup.name : "none"}</span>. It takes a new
        payment when a country has no gateway or its gateway can&apos;t take it. Choose it on{" "}
        <Link href={`${paymentSettingsHref("routes")}#default-gateway`} className="font-semibold text-violet hover:underline">
          Country routes
        </Link>
        .
      </p>

      <AdminCollapse title="Stripe Connect" subtitle={connectOn ? "Account links on" : "Account links off"}>
        <p className="text-sm text-muted">
          Account links open only when this switch is on and the Connect secret is saved. Nothing is paid out from
          this page.
        </p>
        <div className="mt-3 space-y-4">
          {connectProviders.map((provider) => (
            <form
              key={provider.id}
              action={actionSaveConnect}
              className="grid gap-3 rounded-2xl border border-[#E4EBFF] bg-[#F8FAFF] p-4 sm:grid-cols-2"
            >
              <input type="hidden" name="id" value={provider.id} />
              <input type="hidden" name="code" value={provider.code} />
              <label className="block text-sm font-semibold text-indigo">
                Name
                <input name="name" required defaultValue={provider.name} disabled={!canEdit} className={inputClass} />
              </label>
              <label className="block text-sm font-semibold text-indigo">
                Secret ({provider.secret})
                <input
                  name="secret"
                  type="password"
                  placeholder="Leave blank to keep"
                  disabled={!canEdit}
                  className={inputClass}
                />
              </label>
              <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
                <input type="checkbox" name="enabled" value="1" defaultChecked={provider.enabled} disabled={!canEdit} />
                Provider enabled
              </label>
              <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
                <input type="checkbox" name="stripe_connect" defaultChecked={connectOn} disabled={!canEdit} />
                Allow account links
              </label>
              {canEdit ? (
                <button type="submit" className="btn-primary w-fit">
                  Save Stripe Connect
                </button>
              ) : null}
            </form>
          ))}
        </div>
      </AdminCollapse>

      <section className="mt-8 space-y-4">
        <h2 className="font-display text-lg font-bold text-indigo">Gateway credentials</h2>
        {providers.map((provider) => (
          <AdminCollapse
            key={provider.id}
            title={provider.name}
            subtitle={`${provider.enabled ? "Enabled" : "Disabled"} · Secret ${provider.secret}${provider.isDefaultBackup ? " · Default gateway" : ""} · Last webhook ${provider.lastWebhookAt ? new Date(provider.lastWebhookAt).toLocaleString() : "never"} · ${provider.code}`}
          >
            <form action={actionSaveGateway} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="id" value={provider.id} />
              <input type="hidden" name="code" value={provider.code} />
              <label className="block text-sm font-semibold text-indigo">
                Name
                <input name="name" required defaultValue={provider.name} disabled={!canEdit} className={inputClass} />
              </label>
              <label className="block text-sm font-semibold text-indigo">
                {gatewayCredentialLabels(provider.code).publicKey}
                <input name="publicKey" defaultValue={provider.publicKey} disabled={!canEdit} className={inputClass} />
              </label>
              <label className="block text-sm font-semibold text-indigo sm:col-span-2">
                API base URL
                <input
                  name="baseUrl"
                  defaultValue={provider.baseUrl}
                  placeholder="https://"
                  disabled={!canEdit}
                  className={inputClass}
                />
              </label>
              {provider.code === "airwallex" ? (
                <>
                  <p className="text-sm text-muted sm:col-span-2">
                    The Collaboration, Subscription, Operations and Tax accounts are saved on{" "}
                    <Link href={paymentSettingsHref("roles")} className="font-semibold text-violet hover:underline">
                      Account roles
                    </Link>
                    .
                  </p>
                  <label className="block text-sm font-semibold text-indigo sm:col-span-2">
                    Hosted flow template id
                    <input
                      name="hostedFlowTemplate"
                      defaultValue={provider.hostedFlowTemplate}
                      placeholder="From Airwallex Account Manager"
                      disabled={!canEdit}
                      className={inputClass}
                    />
                  </label>
                  <label className="block text-sm font-semibold text-indigo">
                    Influrios legal entity id
                    <input
                      name="legalEntityId"
                      defaultValue={provider.legalEntityId}
                      placeholder="le_…"
                      disabled={!canEdit}
                      className={inputClass}
                    />
                  </label>
                  <label className="block text-sm font-semibold text-indigo">
                    Industry category code (influencer accounts)
                    <input
                      name="industryCategoryCode"
                      defaultValue={provider.industryCategoryCode}
                      placeholder="ICCV3_…"
                      disabled={!canEdit}
                      className={inputClass}
                    />
                  </label>
                  <input type="hidden" name="identityCheckField" value="1" />
                  <label className="flex items-center gap-2 text-sm font-semibold text-indigo sm:col-span-2">
                    <input type="checkbox" name="identityCheckOn" value="1" defaultChecked={provider.identityCheckOn} disabled={!canEdit} />
                    Airwallex identity check is set up and tested (countries where Airwallex verifies identity then use it instead of document upload)
                  </label>
                  <label className="block text-sm font-semibold text-indigo sm:col-span-2">
                    Subscriptions
                    <select name="subscriptionMode" defaultValue={provider.subscriptionMode || "pay_link"} disabled={!canEdit} className={inputClass}>
                      <option value="pay_link">Pay link each period (no card saved; Influrios sends a payment page before each renewal)</option>
                      <option value="gateway">Airwallex subscriptions (Airwallex saves the card and renews automatically)</option>
                    </select>
                    <span className="mt-1 block text-xs font-normal text-ink/70">
                      Applies to new subscriptions. Existing subscriptions keep the way they renew until they end.
                    </span>
                  </label>
                </>
              ) : null}
              <label className="block text-sm font-semibold text-indigo">
                {gatewayCredentialLabels(provider.code).secret} ({provider.secret})
                <input
                  name="secret"
                  type="password"
                  placeholder="Leave blank to keep"
                  disabled={!canEdit}
                  className={inputClass}
                />
              </label>
              <label className="block text-sm font-semibold text-indigo">
                Webhook secret ({provider.webhook})
                <input
                  name="webhook"
                  type="password"
                  placeholder="Leave blank to keep"
                  disabled={!canEdit}
                  className={inputClass}
                />
              </label>
              {provider.code === "kora" ? (
                <>
                  <p className="text-sm text-muted sm:col-span-2">
                    Kora keeps one balance per currency. The Subscription, Operations and Tax purposes are kept apart in the
                    Influrios ledger. To also move the money itself, set up a split rule on the Kora dashboard (to your own
                    bank accounts) and enter its reference. Deal payments are never split: they stay held until payout.
                  </p>
                  <input type="hidden" name="identityCheckField" value="1" />
                  <label className="flex items-center gap-2 text-sm font-semibold text-indigo sm:col-span-2">
                    <input type="checkbox" name="identityCheckOn" value="1" defaultChecked={provider.identityCheckOn} disabled={!canEdit} />
                    Kora Identity is approved and tested (Nigeria and Kenya then check IDs through Kora; other countries use the fallback ID check)
                  </label>
                  <label className="block text-sm font-semibold text-indigo">
                    Split rule for plan payments (optional)
                    <input name="splitSubscription" defaultValue={provider.splitSubscription} placeholder="Kora split reference" disabled={!canEdit} className={inputClass} />
                  </label>
                  <label className="block text-sm font-semibold text-indigo">
                    Split rule for one-off fees (optional)
                    <input name="splitOneOff" defaultValue={provider.splitOneOff} placeholder="Kora split reference" disabled={!canEdit} className={inputClass} />
                  </label>
                </>
              ) : null}
              {provider.code === "kora" ? (
                <p className="rounded-xl bg-[#F8FAFF] px-3 py-2 text-xs text-muted sm:col-span-2">
                  Webhook URL for the Kora dashboard:{" "}
                  <code className="text-indigo">{`${getAppOrigin()}/api/marketplace/webhook`}</code>
                </p>
              ) : null}
              {gatewayCredentialLabels(provider.code).note ? (
                <p className="text-xs text-muted sm:col-span-2">{gatewayCredentialLabels(provider.code).note}</p>
              ) : null}
              <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
                <input type="checkbox" name="enabled" value="1" defaultChecked={provider.enabled} disabled={!canEdit} />
                Enabled
              </label>
              {canEdit ? (
                <button type="submit" className="btn-primary w-fit">
                  Save gateway
                </button>
              ) : null}
            </form>
            {pricing && gatewayFamily(provider.code) ? (
              <GatewayFeeEditor
                gateway={gatewayFamily(provider.code)}
                name={provider.name}
                rate={pricing.feeRates.find((rate) => rate.gateway === gatewayFamily(provider.code)) ?? null}
                countries={countriesOn[gatewayFamily(provider.code)] ?? 0}
                canEdit={canEdit}
              />
            ) : null}
            {canEdit ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#E4EBFF] pt-3">
                {provider.code === "kora" ? (
                  <form action={actionTestKora}>
                    <button type="submit" className="text-xs font-semibold text-violet hover:underline">
                      Test the Kora key
                    </button>
                  </form>
                ) : null}
                {!provider.isDefaultBackup ? (
                  <form action={actionSetDefaultBackupGateway}>
                    <input type="hidden" name="providerId" value={provider.id} />
                    <button type="submit" className="text-xs font-semibold text-violet hover:underline">
                      Make this the default gateway
                    </button>
                  </form>
                ) : null}
                <RemoveGatewayButton
                  providerId={provider.id}
                  providerName={provider.name}
                  alternatives={providers.map((item) => ({
                    id: item.id,
                    name: item.name,
                    code: item.code,
                  }))}
                />
              </div>
            ) : null}
          </AdminCollapse>
        ))}
        {canEdit ? (
          <form
            action={actionSaveGateway}
            className="grid gap-3 rounded-2xl border border-dashed border-[#E4EBFF] bg-white p-4 sm:grid-cols-2"
          >
            <h3 className="font-semibold text-indigo sm:col-span-2">Add a gateway</h3>
            <label className="text-sm font-semibold text-indigo">
              Code
              <input name="code" required placeholder="paystack" className={inputClass} />
            </label>
            <label className="text-sm font-semibold text-indigo">
              Name
              <input name="name" required placeholder="Paystack" className={inputClass} />
            </label>
            <label className="text-sm font-semibold text-indigo sm:col-span-2">
              Secret
              <input name="secret" type="password" className={inputClass} />
            </label>
            <button type="submit" className="btn-secondary w-fit">
              Add gateway
            </button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
