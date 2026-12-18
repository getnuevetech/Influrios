"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { actionApplyPricesToExisting, actionSaveCountryPrices, actionSavePriceExtras } from "@/app/admin/payment-settings/pricing-actions";
import { CenteredPopup, SearchableSelect } from "@/app/admin/payment-settings/tax-settings-client";
import { calculateCountryTax, type CountryTaxRule } from "@/lib/country-tax";
import { DEFAULT_COUNTRY, quotePrice, taxFamilyFor, type FeeRate, type PriceQuote, type PriceRow, type PriceSettings } from "@/lib/pricing/quote";
import { PRICING_COPY, entryFromRow, pricingRows, type PriceEntry, type PricingProduct } from "@/lib/pricing/table";

type Props = {
  canEdit: boolean;
  products: PricingProduct[];
  rows: PriceRow[];
  settings: PriceSettings;
  feeRates: FeeRate[];
  countryGateway: Record<string, string>;
  defaultGateway: string;
  rules: CountryTaxRule[];
  countries: { code: string; name: string }[];
};

const GROUPS = ["Subscriptions", "Add-ons"] as const;

function usd(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

function nameOf(countries: Props["countries"], code: string) {
  if (code === DEFAULT_COUNTRY) return PRICING_COPY.defaultRow;
  return countries.find((c) => c.code === code)?.name ?? code;
}

/** Quote one product in one country from what is saved (or drafted), the same way checkout will. */
function preview(input: {
  product: PricingProduct;
  countryCode: string;
  rows: PriceRow[];
  settings: PriceSettings;
  feeRates: FeeRate[];
  countryGateway: Record<string, string>;
  defaultGateway: string;
  rules: CountryTaxRule[];
}): PriceQuote | { ok: false; reason: string } {
  const gateway = (input.countryCode !== DEFAULT_COUNTRY ? input.countryGateway[input.countryCode] : "") || input.defaultGateway;
  const feeRate = input.feeRates.find((r) => r.gateway === gateway) ?? null;
  const tax = (taxableCents: number) => {
    if (input.countryCode === DEFAULT_COUNTRY || taxableCents <= 0) return { ok: true as const, taxCents: 0, reason: "Tax depends on the country." };
    const calc = calculateCountryTax({
      rules: input.rules,
      chargeId: input.product.chargeId,
      chargeKeys: input.product.chargeKeys,
      family: taxFamilyFor(input.product.productKey),
      countryCode: input.countryCode,
      baseCents: taxableCents,
      currency: "USD",
      at: new Date().toISOString(),
    });
    if (calc.ok) return { ok: true as const, taxCents: calc.taxCents ?? 0, reason: calc.reason };
    if (calc.status === "missing_rule") return { ok: true as const, taxCents: 0, reason: "No tax rate." };
    if (calc.status === "missing_location") return { ok: true as const, taxCents: 0, reason: "By location: worked out at checkout." };
    return { ok: false as const, reason: calc.reason };
  };
  return quotePrice({
    rows: input.rows,
    settings: input.settings,
    countryCode: input.countryCode,
    productKey: input.product.productKey,
    period: input.product.period,
    productPriceCents: input.product.productPriceCents,
    feeRate,
    tax,
    baseAccount: input.product.group === "Subscriptions" ? "SUBSCRIPTION" : "OPERATIONS",
  });
}

export function PricingClient(props: Props) {
  const router = useRouter();
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("Subscriptions");
  const [detail, setDetail] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const table = useMemo(() => pricingRows(props.rows), [props.rows]);
  const columns = props.products.filter((p) => p.group === group);
  const needle = query.trim().toLowerCase();
  const shown = table.filter((row) => !needle || row.countryCode === DEFAULT_COUNTRY || nameOf(props.countries, row.countryCode).toLowerCase().includes(needle) || row.countryCode.toLowerCase() === needle);

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-muted">Payment settings / Pricing</p>
          <h2 className="font-display text-3xl font-bold text-indigo">Country prices</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Every price is in USD. A country without its own row uses the “{PRICING_COPY.defaultRow}” row. The final price is the base price, any extra
            charges, tax (always shown) and the transaction fee of the country&apos;s gateway. A hidden element is added into the price line, never dropped.
          </p>
        </div>
        {props.canEdit ? (
          <button type="button" onClick={() => { setNotice(""); setEditing(""); }} className="rounded-full bg-violet px-4 py-2 text-sm font-semibold text-white">Add country price</button>
        ) : null}
      </div>
      {notice ? <p className="rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">{notice}</p> : null}

      <ExtrasCard settings={props.settings} canEdit={props.canEdit} onSaved={(message) => { setNotice(message); router.refresh(); }} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex gap-2" aria-label="Product groups">
          {GROUPS.map((name) => (
            <button key={name} type="button" onClick={() => setGroup(name)} className={`rounded-full px-4 py-1.5 text-sm font-bold ${name === group ? "bg-[#5836D6] text-white" : "bg-white text-indigo"}`}>{name}</button>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a country" aria-label="Find a country" className="rounded-full border border-[#E6ECF7] bg-white px-3 py-1.5 text-sm" />
          <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
            <input type="checkbox" checked={detail} onChange={(e) => setDetail(e.target.checked)} className="h-4 w-4 accent-[#633cff]" />
            Show breakdown in cells
          </label>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-[#E6ECF7] bg-white">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="bg-[#F7F7FC] text-left text-xs font-bold uppercase tracking-wide text-muted">
              <th className="sticky left-0 bg-[#F7F7FC] px-3 py-2">Country</th>
              {columns.map((p) => <th key={p.column} className="px-3 py-2 normal-case tracking-normal">{p.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.countryCode} className="border-t border-[#EEF2F7] align-top">
                <th className="sticky left-0 bg-white px-3 py-2 text-left font-semibold text-indigo">
                  <button type="button" onClick={() => { setNotice(""); setEditing(row.countryCode); }} className="text-left hover:underline">
                    {nameOf(props.countries, row.countryCode)}
                  </button>
                </th>
                {columns.map((product) => {
                  const own = row.cells[product.column];
                  const rows = props.rows.filter((r) => r.countryCode === row.countryCode || r.countryCode === DEFAULT_COUNTRY);
                  const q = preview({ ...props, product, countryCode: row.countryCode, rows });
                  return (
                    <td key={product.column} className={`px-3 py-2 ${own?.basePriceCents != null || row.countryCode === DEFAULT_COUNTRY ? "" : "text-[#8A90A8]"}`}>
                      <button type="button" onClick={() => { setNotice(""); setEditing(row.countryCode); }} className="w-full text-left">
                        {q.ok ? (
                          <>
                            <span className="font-semibold">{usd(q.totalCents)}</span>
                            {row.countryCode === DEFAULT_COUNTRY ? <span className="block text-[11px]">before tax</span> : null}
                            {own?.basePriceCents == null && row.countryCode !== DEFAULT_COUNTRY ? <span className="block text-[11px]">{PRICING_COPY.useDefault}</span> : null}
                            {detail ? (
                              <span className="mt-1 block space-y-0.5 text-[11px] text-muted">
                                {q.elements.map((e) => (
                                  <span key={e.key} className="block">{e.label}: {usd(e.amountCents)}{e.shown ? "" : " (in price)"}</span>
                                ))}
                              </span>
                            ) : null}
                          </>
                        ) : <span className="text-xs text-amber-800">{q.reason}</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing !== null ? (
        <CountryPriceDialog
          {...props}
          initialCountry={editing}
          onClose={() => setEditing(null)}
          onSaved={(message) => { setEditing(null); setNotice(message); router.refresh(); }}
        />
      ) : null}
    </div>
  );
}

function ExtrasCard({ settings, canEdit, onSaved }: { settings: PriceSettings; canEdit: boolean; onSaved: (message: string) => void }) {
  const [draft, setDraft] = useState(settings);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const changed = JSON.stringify(draft) !== JSON.stringify(settings);

  async function save() {
    setPending(true);
    setError("");
    try {
      const data = new FormData();
      for (const [key, value] of Object.entries(draft)) data.set(key, String(value));
      const result = await actionSavePriceExtras(data);
      if (!result.ok) setError(result.error);
      else onSaved(result.message);
    } catch {
      setError("The extra charges could not be saved.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="rounded-2xl border border-[#E6ECF7] bg-white p-4">
      <h3 className="font-semibold text-indigo">Extra charges</h3>
      <p className="text-xs text-muted">Two optional charges you name, like Insurance. Each is a percent of the base price or a fixed amount, set per country below, and is taxed like the base price.</p>
      {error ? <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">{error}</p> : null}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {([1, 2] as const).map((n) => {
          const enabled = n === 1 ? draft.extra1Enabled : draft.extra2Enabled;
          const name = n === 1 ? draft.extra1Name : draft.extra2Name;
          const account = n === 1 ? draft.extra1Account : draft.extra2Account;
          const set = (patch: Partial<{ enabled: boolean; name: string; account: string }>) =>
            setDraft((d) => ({
              ...d,
              ...(patch.enabled !== undefined ? { [`extra${n}Enabled`]: patch.enabled } : {}),
              ...(patch.name !== undefined ? { [`extra${n}Name`]: patch.name } : {}),
              ...(patch.account !== undefined ? { [`extra${n}Account`]: patch.account } : {}),
            }));
          return (
            <div key={n} className={`flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 ${enabled ? "bg-[#F7F4FF]" : "bg-[#F7F7FC]"}`}>
              <input type="checkbox" checked={enabled} disabled={!canEdit} onChange={(e) => set({ enabled: e.target.checked })} aria-label={`Use extra charge ${n}`} className="h-4 w-4 accent-[#633cff]" />
              <input value={name} disabled={!canEdit} onChange={(e) => set({ name: e.target.value })} placeholder={`Extra charge ${n} name`} aria-label={`Extra charge ${n} name`} className="min-w-0 flex-1 rounded-lg border border-[#E6ECF7] bg-white px-2 py-1 text-sm" />
              <select value={account} disabled={!canEdit} onChange={(e) => set({ account: e.target.value })} aria-label={`Extra charge ${n} account`} className="rounded-lg border border-[#E6ECF7] bg-white px-2 py-1 text-sm">
                <option value="OPERATIONS">To Operations</option>
                <option value="SUBSCRIPTION">To Subscription</option>
              </select>
            </div>
          );
        })}
      </div>
      {canEdit ? (
        <div className="mt-3 flex justify-end">
          <button type="button" disabled={!changed || pending} onClick={() => void save()} className="rounded-full bg-violet px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50">{pending ? "Saving…" : "Save extra charges"}</button>
        </div>
      ) : null}
    </section>
  );
}

function CountryPriceDialog(props: Props & { initialCountry: string; onClose: () => void; onSaved: (message: string) => void }) {
  const [countryCode, setCountryCode] = useState(props.initialCountry);
  const draftsFor = (code: string) => Object.fromEntries(props.products.map((p) => [p.column, entryFromRow(p.column, props.rows.find((r) => r.countryCode === code && `${r.productKey}|${r.period}` === p.column))]));
  const [drafts, setDrafts] = useState<Record<string, PriceEntry>>(() => draftsFor(props.initialCountry));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const existing = props.rows.some((r) => r.countryCode === countryCode);
  const isDefault = countryCode === DEFAULT_COUNTRY;
  const editingExisting = props.initialCountry !== "";
  const s = props.settings;
  const extra1On = s.extra1Enabled && s.extra1Name.trim();
  const extra2On = s.extra2Enabled && s.extra2Name.trim();

  function pick(code: string) {
    setCountryCode(code);
    setDrafts(draftsFor(code));
    setError("");
  }

  function update(column: string, patch: Partial<PriceEntry>) {
    setDrafts((d) => ({ ...d, [column]: { ...d[column], ...patch } }));
  }

  /** Draft rows for the live preview: the drafted country rows plus saved default rows. */
  function draftRow(p: PricingProduct): PriceRow | null {
    const e = drafts[p.column];
    const money = (t: string) => (/^\d+(\.\d{1,2})?$/.test(t.trim()) ? Math.round(Number(t.trim()) * 100) : null);
    const value = (m: string, t: string) => (m === "percent" ? Math.round(Number(t || 0) * 100) : m === "fixed" ? money(t) ?? 0 : 0);
    const fallbackBase = isDefault ? null : props.rows.find((r) => r.countryCode === DEFAULT_COUNTRY && r.productKey === p.productKey && r.period === p.period)?.basePriceCents ?? p.productPriceCents;
    return {
      id: "draft",
      countryCode,
      productKey: p.productKey,
      period: p.period,
      basePriceCents: money(e.base) ?? (isDefault ? p.productPriceCents : fallbackBase),
      extra1Method: e.extra1Method,
      extra1Value: value(e.extra1Method, e.extra1Value),
      extra2Method: e.extra2Method,
      extra2Value: value(e.extra2Method, e.extra2Value),
      showFee: e.showFee,
      showExtra1: e.showExtra1,
      showExtra2: e.showExtra2,
      version: 0,
    };
  }

  async function submit(entries: PriceEntry[]) {
    setPending(true);
    setError("");
    try {
      const data = new FormData();
      data.set("countryCode", countryCode);
      data.set("entries", JSON.stringify(entries));
      const result = await actionSaveCountryPrices(data);
      if (!result.ok) setError(result.error);
      else props.onSaved(`${nameOf(props.countries, countryCode)}: ${result.message}`);
    } catch {
      setError("The prices could not be saved.");
    } finally {
      setPending(false);
    }
  }

  async function applyExisting() {
    setPending(true);
    setError("");
    try {
      const data = new FormData();
      data.set("countryCode", countryCode);
      const result = await actionApplyPricesToExisting(data);
      if (!result.ok) setError(result.error);
      else props.onSaved(`${nameOf(props.countries, countryCode)}: ${result.message}`);
    } catch {
      setError("Existing subscribers could not be moved.");
    } finally {
      setPending(false);
    }
  }

  const choices = props.countries.map((c) => ({ value: c.code, label: c.name }));

  return (
    <CenteredPopup title={editingExisting ? `Prices · ${nameOf(props.countries, countryCode)}` : "Add country price"} onClose={props.onClose} wide>
      <div className="space-y-3">
        {error ? <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">{error}</p> : null}
        {!editingExisting ? <SearchableSelect label="Country" value={countryCode} options={choices} placeholder="Select a country" onChange={pick} /> : null}
        {!editingExisting && existing ? <p className="text-xs font-medium text-muted">This country already has prices. They are loaded below, so saving updates them.</p> : null}
        {countryCode ? (
          <>
            <p className="text-xs text-muted">
              {isDefault
                ? "Leave a base price empty to use the product's own price from its settings."
                : `Leave a base price empty to use ${PRICING_COPY.defaultRow}. The preview uses this country's tax rate and its gateway's fee.`}
            </p>
            {GROUPS.map((group) => (
              <div key={group}>
                <p className="mt-2 text-[11px] font-bold uppercase tracking-wide text-muted">{group}</p>
                <ul className="mt-1 space-y-2">
                  {props.products.filter((p) => p.group === group).map((p) => {
                    const e = drafts[p.column];
                    const row = draftRow(p);
                    const q = row ? preview({ ...props, product: p, countryCode, rows: [row] }) : null;
                    return (
                      <li key={p.column} className="rounded-xl border border-[#EEF2F7] px-3 py-2">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="min-w-[10rem] flex-1 font-medium text-indigo">{p.label}</span>
                          <label className="flex items-center gap-1 text-xs text-muted">
                            {PRICING_COPY.base} $
                            <input value={e.base} disabled={!props.canEdit} onChange={(ev) => update(p.column, { base: ev.target.value })} inputMode="decimal" aria-label={`${p.label} ${PRICING_COPY.base}`}
                              placeholder={row?.basePriceCents != null ? (row.basePriceCents / 100).toFixed(2) : "—"} className="w-24 rounded-lg border border-[#E6ECF7] bg-white px-2 py-1 text-right text-sm text-indigo" />
                          </label>
                          <label className="flex items-center gap-1 text-xs text-muted">
                            <input type="checkbox" checked={e.showFee} disabled={!props.canEdit} onChange={(ev) => update(p.column, { showFee: ev.target.checked })} className="h-4 w-4 accent-[#633cff]" />
                            Show {PRICING_COPY.fee.toLowerCase()}
                          </label>
                        </div>
                        {([1, 2] as const).filter((n) => (n === 1 ? extra1On : extra2On)).map((n) => {
                          const method = n === 1 ? e.extra1Method : e.extra2Method;
                          const value = n === 1 ? e.extra1Value : e.extra2Value;
                          const showIt = n === 1 ? e.showExtra1 : e.showExtra2;
                          const label = n === 1 ? s.extra1Name : s.extra2Name;
                          return (
                            <div key={n} className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                              <span className="w-28 font-semibold text-indigo">{label}</span>
                              <select value={method} disabled={!props.canEdit} onChange={(ev) => update(p.column, n === 1 ? { extra1Method: ev.target.value } : { extra2Method: ev.target.value })} aria-label={`${p.label} ${label}`} className="rounded-lg border border-[#E6ECF7] bg-white px-2 py-1 text-sm">
                                <option value="off">{PRICING_COPY.extraOff}</option>
                                <option value="percent">{PRICING_COPY.extraPercent}</option>
                                <option value="fixed">{PRICING_COPY.extraFixed}</option>
                              </select>
                              {method !== "off" ? (
                                <>
                                  <input value={value} disabled={!props.canEdit} onChange={(ev) => update(p.column, n === 1 ? { extra1Value: ev.target.value } : { extra2Value: ev.target.value })} inputMode="decimal" aria-label={`${p.label} ${label} value`} placeholder={method === "percent" ? "%" : "$"} className="w-20 rounded-lg border border-[#E6ECF7] bg-white px-2 py-1 text-right text-sm text-indigo" />
                                  <label className="flex items-center gap-1">
                                    <input type="checkbox" checked={showIt} disabled={!props.canEdit} onChange={(ev) => update(p.column, n === 1 ? { showExtra1: ev.target.checked } : { showExtra2: ev.target.checked })} className="h-4 w-4 accent-[#633cff]" />
                                    {PRICING_COPY.show}
                                  </label>
                                </>
                              ) : null}
                            </div>
                          );
                        })}
                        {q ? (
                          q.ok ? (
                            <p className="mt-1 text-xs text-muted">
                              Customer sees: {q.lines.map((l) => `${l.label} ${usd(l.amountCents)}`).join(" · ")} = <span className="font-semibold text-indigo">{usd(q.totalCents)}</span>
                            </p>
                          ) : <p className="mt-1 text-xs text-amber-800">{q.reason}</p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </>
        ) : null}
        <div className="sticky -bottom-4 -mx-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF2F7] bg-white px-5 py-3">
          {props.canEdit && existing && editingExisting ? (
            confirmDelete ? (
              <span className="flex items-center gap-2 text-sm">
                {isDefault ? "Clear every default price setting?" : "Delete this country's prices? It will use the default row."}
                <button type="button" disabled={pending} onClick={() => void submit([])} className="rounded-full bg-rose-700 px-3 py-1 text-xs font-semibold text-white">Delete</button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="text-xs font-semibold text-muted">Keep</button>
              </span>
            ) : (
              <button type="button" className="rounded-full px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50" onClick={() => setConfirmDelete(true)}>{isDefault ? "Clear defaults" : "Delete country prices"}</button>
            )
          ) : <span />}
          <div className="flex flex-wrap gap-2">
            {props.canEdit && existing && editingExisting && !isDefault ? (
              <button type="button" disabled={pending} title="Subscribers in this country renew at these prices from their next renewal" className="rounded-full border px-4 py-2 text-sm font-semibold text-indigo disabled:opacity-50" onClick={() => void applyExisting()}>Apply to existing subscribers</button>
            ) : null}
            <button type="button" className="rounded-full border px-4 py-2 text-sm font-semibold" onClick={props.onClose}>Cancel</button>
            {props.canEdit ? (
              <button type="button" disabled={pending || !countryCode} className="rounded-full bg-violet px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void submit(Object.values(drafts))}>{pending ? "Saving…" : "Save prices"}</button>
            ) : null}
          </div>
        </div>
      </div>
    </CenteredPopup>
  );
}
