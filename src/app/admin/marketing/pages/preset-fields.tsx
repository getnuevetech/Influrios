import { CountrySelect } from "@/components/country-select";
import type { LandingPresets } from "@/lib/marketing/landing-types";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";
const label = "block text-sm font-semibold text-indigo";

/** Starting choices for the page's form. A link that carries its own values still wins. */
export function PresetFields({ presets }: { presets: LandingPresets }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3 md:col-span-2">
      <p className="text-xs text-muted sm:col-span-3">
        Start the form with (optional). Visitors can still change these. On the Global page the country is the home country.
      </p>
      <label className={label}>
        Specialty
        <select name="preset_specialty" defaultValue={presets.specialty ?? ""} className={input}>
          <option value="">None</option>
          {SPECIALTY_TAXONOMY.map((row) => (
            <option key={row.slug} value={row.slug}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        Country
        <CountrySelect name="preset_country" valueKind="code" placeholder="None" defaultValue={presets.country ?? ""} className={input} />
      </label>
      <label className={label}>
        City
        <input name="preset_city" maxLength={60} defaultValue={presets.city ?? ""} placeholder="Lagos" className={input} />
      </label>
    </div>
  );
}
