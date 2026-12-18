import { actionSaveSmileIdConfig, actionSetKycVendorCountry } from "@/app/admin/kyc/actions";
import { AdminCollapse } from "@/components/admin-collapse";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { listKycVendorCountries, loadSmileIdConfig } from "@/lib/kyc-vendors";
import { SMILE_ID_PRODUCTS } from "@/lib/kyc-vendors/smile-id";
import { KYC_VENDOR_CODES, KYC_VENDOR_NAMES } from "@/lib/kyc-vendors/types";

const inputClass = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo";

/**
 * Fallback ID-check vendors: used in a country only where its payment gateway cannot check identity.
 * Smile ID settings, then the vendor chosen per country.
 */
export async function KycVendorsPanel({
  canManage,
  canEditKeys,
  countryOptions,
}: {
  canManage: boolean;
  canEditKeys: boolean;
  countryOptions: string[];
}) {
  const [smile, countries] = await Promise.all([loadSmileIdConfig(), listKycVendorCountries().catch(() => [])]);
  const countryName = (code: string) => corridorCountryByCode(code)?.name ?? code;
  const productLabel = (code: string) => SMILE_ID_PRODUCTS.find((row) => row.code === code)?.label ?? "Smile ID default check";
  const status = !smile.ready ? "Not set up" : smile.enabled ? `On (${smile.environment})` : "Off";

  return (
    <div id="kyc-vendors">
      <AdminCollapse title="Fallback ID check (Smile ID)" subtitle={`Smile ID: ${status} · ${countries.length} countr${countries.length === 1 ? "y" : "ies"} chosen`}>
        <p className="max-w-3xl text-sm text-muted">
          Where a country&apos;s payment gateway cannot check identity, influencers in a country listed below do Smile
          ID&apos;s ID photo and live selfie check instead of uploading documents. A pass marks KYC complete and is
          screened against the sanctions lists. Countries not listed keep document upload. The bank account is still
          checked separately before payouts.
        </p>

        <h3 className="mt-4 font-display text-base font-bold text-indigo">Smile ID settings</h3>
        {canEditKeys ? (
          <form action={actionSaveSmileIdConfig} className="mt-2 grid gap-3 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-sm font-semibold text-indigo sm:col-span-2">
              <input type="checkbox" name="enabled" defaultChecked={smile.enabled} />
              Smile ID is switched on
            </label>
            <label className="block text-xs font-semibold text-muted">
              Partner ID
              <input name="partnerId" defaultValue={smile.partnerId} autoComplete="off" className={inputClass} />
            </label>
            <label className="block text-xs font-semibold text-muted">
              API key {smile.apiKeySaved ? "(saved; leave blank to keep it)" : ""}
              <input name="apiKey" type="password" autoComplete="new-password" className={inputClass} />
            </label>
            <label className="block text-xs font-semibold text-muted">
              Environment
              <select name="environment" defaultValue={smile.environment} className={inputClass}>
                <option value="sandbox">Sandbox (test)</option>
                <option value="live">Live</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-muted">
              Default check
              <select name="defaultProduct" defaultValue={smile.defaultProduct} className={inputClass}>
                {SMILE_ID_PRODUCTS.map((product) => (
                  <option key={product.code} value={product.code}>
                    {product.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-muted">
              Name shown on Smile ID&apos;s screen
              <input name="partnerName" defaultValue={smile.partnerName} className={inputClass} />
            </label>
            <label className="block text-xs font-semibold text-muted">
              Smile ID web script address
              <input name="scriptUrl" type="url" defaultValue={smile.scriptUrl} className={inputClass} />
            </label>
            <p className="text-xs text-muted sm:col-span-2">
              Give Smile ID this result address: <code>/api/kyc/smile-id/callback</code> on the live site. Results are
              accepted only with Smile ID&apos;s signature, and are then confirmed with Smile ID directly.
            </p>
            <div className="sm:col-span-2">
              <button type="submit" className="btn-primary !px-4 !py-2 text-sm">
                Save Smile ID
              </button>
            </div>
          </form>
        ) : (
          <p className="mt-2 text-sm text-muted">
            Smile ID is {status.toLowerCase()}. Changing its keys needs the payment gateways permission.
          </p>
        )}

        <h3 className="mt-6 font-display text-base font-bold text-indigo">Countries using the fallback check</h3>
        {countries.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No country uses a fallback ID check yet.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="py-2 pr-4">Country</th>
                  <th className="py-2 pr-4">Vendor</th>
                  <th className="py-2 pr-4">Check</th>
                  <th className="py-2 pr-4">Changed by</th>
                  {canManage ? <th className="py-2" /> : null}
                </tr>
              </thead>
              <tbody>
                {countries.map((row) => (
                  <tr key={row.countryCode} className="border-t border-[#f0f3fa] align-top">
                    <td className="py-2 pr-4 font-semibold text-indigo">{countryName(row.countryCode)}</td>
                    <td className="py-2 pr-4">{row.vendorName}</td>
                    <td className="py-2 pr-4">{row.product ? productLabel(row.product) : `Default: ${productLabel(smile.defaultProduct)}`}</td>
                    <td className="py-2 pr-4 text-muted">
                      {row.updatedBy || "—"} · {row.updatedAt.toISOString().slice(0, 10)}
                    </td>
                    {canManage ? (
                      <td className="py-2">
                        <form action={actionSetKycVendorCountry}>
                          <input type="hidden" name="countryCode" value={row.countryCode} />
                          <input type="hidden" name="vendor" value="" />
                          <button type="submit" className="text-xs font-semibold text-violet hover:underline">
                            Remove
                          </button>
                        </form>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canManage ? (
          <form action={actionSetKycVendorCountry} className="mt-3 grid gap-3 sm:grid-cols-4 sm:items-end">
            <label className="block text-xs font-semibold text-muted">
              Country (code)
              <input name="countryCode" list="kyc-vendor-countries" required maxLength={2} placeholder="CM" className={inputClass} />
              <datalist id="kyc-vendor-countries">
                {countryOptions.map((code) => (
                  <option key={code} value={code}>
                    {countryName(code)}
                  </option>
                ))}
              </datalist>
            </label>
            <label className="block text-xs font-semibold text-muted">
              Vendor
              <select name="vendor" className={inputClass}>
                {KYC_VENDOR_CODES.map((code) => (
                  <option key={code} value={code}>
                    {KYC_VENDOR_NAMES[code]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-muted">
              Check
              <select name="product" defaultValue="" className={inputClass}>
                <option value="">Use the default check</option>
                {SMILE_ID_PRODUCTS.map((product) => (
                  <option key={product.code} value={product.code}>
                    {product.label}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="btn-secondary !px-4 !py-2 text-sm">
              Save country
            </button>
          </form>
        ) : null}
        <p className="mt-2 text-xs text-muted">
          A country uses the fallback only while Smile ID is switched on and its gateway cannot check identity there.
        </p>
      </AdminCollapse>
    </div>
  );
}
