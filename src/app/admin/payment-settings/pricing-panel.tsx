import { getAdminSession, hasPermission } from "@/lib/admin-auth";
import { loadPricingCatalog } from "@/lib/pricing/store";
import { loadCountryRules, loadTaxCatalog } from "@/lib/tax-settings";
import { PricingClient } from "@/app/admin/payment-settings/pricing-client";

export async function PricingPanel() {
  const session = await getAdminSession();
  const canEdit = hasPermission(session, "tax.edit");
  const [catalog, rules, tax] = await Promise.all([loadPricingCatalog(), loadCountryRules().catch(() => []), loadTaxCatalog()]);
  return (
    <PricingClient
      canEdit={canEdit}
      products={catalog.products}
      rows={catalog.rows.map((row) => ({ ...row, createdAt: undefined, updatedAt: undefined }))}
      settings={catalog.settings}
      feeRates={catalog.feeRates}
      countryGateway={catalog.countryGateway}
      defaultGateway={catalog.defaultGateway}
      rules={rules}
      countries={tax.countries}
    />
  );
}
