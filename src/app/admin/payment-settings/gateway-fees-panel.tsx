import { getAdminSession, hasPermission } from "@/lib/admin-auth";
import { loadPricingCatalog } from "@/lib/pricing/store";
import { GatewayFeesClient } from "@/app/admin/payment-settings/gateway-fees-client";

/** Each gateway's transaction fee, stored once. Country prices pass the fee of the country's gateway to the customer. */
export async function GatewayFeesPanel() {
  const session = await getAdminSession();
  const canEdit = hasPermission(session, "gateways.edit");
  const catalog = await loadPricingCatalog();
  const usedBy: Record<string, number> = {};
  for (const family of Object.values(catalog.countryGateway)) usedBy[family] = (usedBy[family] ?? 0) + 1;
  return (
    <GatewayFeesClient
      canEdit={canEdit}
      defaultGateway={catalog.defaultGateway}
      gateways={catalog.gateways.map((g) => ({ ...g, countries: usedBy[g.code] ?? 0, rate: catalog.feeRates.find((r) => r.gateway === g.code) ?? null }))}
    />
  );
}
