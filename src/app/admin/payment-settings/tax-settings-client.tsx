"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { actionSaveCountryTaxRules } from "@/app/admin/payment-standard/actions";
import { useAccountDialogBehavior } from "@/components/account-dialog";
import {
  COUNTRY_TAX_FIELDS,
  cellLabel,
  countryProductOptions,
  countryTaxMatrix,
  flagRuleConflicts,
  inheritedCell,
  mapStoredPolicy,
  type CountryTaxCell,
  type CountryTaxColumn,
  type CountryTaxRow,
  type CountryTaxRule,
} from "@/lib/country-tax";

type Catalog = {
  plans: { id: string; name: string; keys?: string[] }[];
  feeRules: { id: string; label: string; purpose: string }[];
  services: { id: string; label: string }[];
  countries: { code: string; name: string }[];
};

type ListedRule = CountryTaxRule & { linkedIds: string[] };

type RecordRow = {
  id: string;
  version?: number;
  appliesTo: string;
  linkedIds: string[];
  countryCode: string;
  calculationMethod: string;
  rateBps?: number | null;
  ratePercent?: string;
  inclusive?: boolean;
  status?: string;
  name?: string;
};

type Choice = { value: string; label: string; group?: string };

function countryName(countries: { code: string; name: string }[], code: string) {
  return countries.find((country) => country.code === code)?.name ?? code;
}

export function CenteredPopup({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useAccountDialogBehavior(panelRef, onClose);
  useEffect(() => {
    const y = window.scrollY;
    return () => {
      requestAnimationFrame(() => window.scrollTo(0, y));
    };
  }, []);

  return (
    <div data-account-dialog-root className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-[#111a5a]/45" onClick={onClose} />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`relative z-10 flex max-h-[min(90vh,760px)] w-full ${wide ? "max-w-2xl" : "max-w-md"} flex-col overflow-hidden rounded-2xl bg-white shadow-[0_24px_80px_rgba(17,26,90,0.28)] outline-none`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#EEF2F7] px-5 py-4">
          <h2 id={titleId} className="font-display text-xl font-bold text-indigo">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="inline-flex h-9 w-9 items-center justify-center rounded-full text-xl leading-none text-indigo hover:bg-lavender">×</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

export function SearchableSelect({
  label,
  value,
  options,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  options: Choice[];
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const listId = useId();
  const selected = options.find((option) => option.value === value);
  const needle = query.trim().toLowerCase();
  const shown = options.filter((option) => {
    if (!needle) return true;
    return option.label.toLowerCase().includes(needle) || (option.group ?? "").toLowerCase().includes(needle);
  });
  const groups = [...new Set(shown.map((option) => option.group ?? ""))];

  return (
    <label className="relative block text-sm font-semibold text-indigo">
      {label}
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        value={open ? query : (selected?.label ?? "")}
        placeholder={selected ? selected.label : placeholder}
        onFocus={() => {
          setQuery("");
          setOpen(true);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        className="mt-1 w-full rounded-xl border border-[#E6ECF7] bg-white px-3 py-2 font-medium"
      />
      {open ? (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-[#E6ECF7] bg-white py-1 shadow-lg">
          {groups.map((group) => (
            <li key={group || "items"}>
              {group ? <p className="px-3 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted">{group}</p> : null}
              <ul>
                {shown.filter((option) => (option.group ?? "") === group).map((option) => (
                  <li key={option.value}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={option.value === value}
                      className="block w-full px-3 py-2 text-left text-sm font-medium hover:bg-lavender"
                      onMouseDown={(event) => {
                        event.preventDefault();
                        onChange(option.value);
                        setQuery("");
                        setOpen(false);
                      }}
                    >
                      {option.label}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
          {shown.length === 0 ? <li className="px-3 py-2 text-sm text-muted">No matches</li> : null}
        </ul>
      ) : null}
    </label>
  );
}

export function TaxSettingsClient({
  records,
  catalog,
  canEdit,
}: {
  records: RecordRow[];
  catalog: Catalog;
  canEdit: boolean;
}) {
  const router = useRouter();
  const matrix = useMemo(() => {
    const mapped = records
      .filter((record) => record.status !== "replaced")
      .map((record) => {
        const rule = mapStoredPolicy(record);
        if (!rule) return null;
        return { ...rule, linkedIds: record.linkedIds };
      })
      .filter((rule): rule is ListedRule => Boolean(rule));
    const flagged = flagRuleConflicts(mapped).map((rule, index) => ({ ...rule, linkedIds: mapped[index].linkedIds }));
    return countryTaxMatrix({ rules: flagged, plans: catalog.plans, fees: catalog.feeRules });
  }, [records, catalog.plans, catalog.feeRules]);
  const [query, setQuery] = useState("");
  const [editingCountry, setEditingCountry] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<CountryTaxRow | null>(null);
  const [pendingDelete, setPendingDelete] = useState(false);
  const deleting = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const needle = query.trim().toLowerCase();
  const rows = matrix.rows
    .map((row) => ({ row, name: countryName(catalog.countries, row.countryCode) }))
    .filter(({ row, name }) => !needle || name.toLowerCase().includes(needle) || row.countryCode.toLowerCase() === needle)
    .sort((a, b) => a.name.localeCompare(b.name));
  const groups = groupColumns(matrix.columns);

  function startCreate() {
    setError("");
    setEditingCountry("");
  }

  function startEdit(code: string) {
    setError("");
    setConfirming(null);
    setEditingCountry(code);
  }

  async function removeCountry(row: CountryTaxRow) {
    if (deleting.current) return;
    deleting.current = true;
    setPendingDelete(true);
    setError("");
    try {
      const data = new FormData();
      data.set("countryCode", row.countryCode);
      data.set("entries", "[]");
      const result = await actionSaveCountryTaxRules(data);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice(`Deleted every tax rule for ${countryName(catalog.countries, row.countryCode)}. They will not apply to new calculations.`);
      setConfirming(null);
      setEditingCountry(null);
      router.refresh();
    } catch {
      setError("That country's tax rules could not be deleted.");
    } finally {
      deleting.current = false;
      setPendingDelete(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-muted">Payment settings / Pricing</p>
          <h2 className="font-display text-3xl font-bold text-indigo">Tax rates</h2>
        </div>
        {canEdit ? (
          <button type="button" onClick={startCreate} className="rounded-full bg-violet px-4 py-2.5 text-sm font-semibold text-white">+ {COUNTRY_TAX_FIELDS.add}</button>
        ) : null}
      </div>
      {notice ? <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{notice}</p> : null}
      {error && !editingCountry && !confirming ? <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-3 text-sm font-semibold text-indigo">
        <label className="flex items-center gap-3">
          Find country
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search countries" className="w-60 rounded-xl border border-[#E6ECF7] bg-white px-3 py-2 font-medium" />
        </label>
        <p className="ml-auto flex flex-wrap items-center gap-3 text-xs font-medium text-muted">
          <span><span className="rounded-lg bg-[#F3EEFF] px-2 py-1 font-semibold text-violet">5%</span> set for this product</span>
          <span><span className="italic">5%</span> from {COUNTRY_TAX_FIELDS.allPlans}</span>
          <span>— no tax rule</span>
        </p>
      </div>
      <div className="overflow-x-auto rounded-2xl border bg-white">
        <table className="min-w-full border-separate border-spacing-0 text-center text-sm">
          <thead className="bg-[#F4F1FF] text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="sticky left-0 z-10 bg-[#F4F1FF]" />
              {groups.map((group) => (
                <th key={group.name} colSpan={group.columns.length} className="px-3 pt-3 text-[10px] font-bold text-violet">{group.name}</th>
              ))}
            </tr>
            <tr>
              <th className="sticky left-0 z-10 border-b border-r border-[#EEF2F7] bg-[#F4F1FF] px-4 py-3 text-left font-semibold">{COUNTRY_TAX_FIELDS.country}</th>
              {matrix.columns.map((column) => (
                <th key={column.key} scope="col" className="whitespace-nowrap border-b border-[#EEF2F7] px-3 py-3 font-semibold">{column.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ row, name }) => (
              <tr key={row.countryCode}>
                <th scope="row" className="sticky left-0 z-10 whitespace-nowrap border-b border-r border-[#EEF2F7] bg-white px-4 py-2 text-left">
                  <span className="block font-semibold text-indigo">{name}</span>
                  <span className="mt-1 flex gap-2">
                    <button type="button" onClick={() => startEdit(row.countryCode)} className="rounded-lg bg-[#F3EEFF] px-2.5 py-1 text-xs font-semibold text-violet">{canEdit ? COUNTRY_TAX_FIELDS.edit : "View"}</button>
                    {canEdit ? <button type="button" onClick={() => { setError(""); setConfirming(row); }} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-rose-700">{COUNTRY_TAX_FIELDS.delete}</button> : null}
                  </span>
                </th>
                {matrix.columns.map((column) => (
                  <td key={column.key} className="whitespace-nowrap border-b border-[#EEF2F7] px-3 py-2">
                    <MatrixCell cell={row.cells[column.key] ?? null} inherited={inheritedCell(row, column.key)} onClick={canEdit ? () => startEdit(row.countryCode) : undefined} />
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr><td colSpan={matrix.columns.length + 1} className="px-4 py-8 text-center text-muted">{matrix.rows.length === 0 ? "No country tax rules yet. Use Add rule to set a country's rates." : "No country matches that search."}</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">One row per country and one column per product or charge. Edit a row to change, add, or remove that country&apos;s rates. Delete removes every rule for that country.</p>
      {editingCountry != null ? (
        <CountryRulesDialog
          catalog={catalog}
          columns={matrix.columns}
          rows={matrix.rows}
          initialCountry={editingCountry}
          canEdit={canEdit}
          onClose={() => setEditingCountry(null)}
          onDeleteCountry={(row) => { setError(""); setConfirming(row); }}
          onSaved={(message) => {
            setNotice(message);
            setEditingCountry(null);
            router.refresh();
          }}
        />
      ) : null}
      {confirming ? (
        <DeleteRuleConfirm
          summary={`${countryName(catalog.countries, confirming.countryCode)} · ${Object.keys(confirming.cells).length} ${Object.keys(confirming.cells).length === 1 ? "rule" : "rules"}`}
          error={error}
          pending={pendingDelete}
          onCancel={() => { setConfirming(null); setError(""); }}
          onConfirm={() => void removeCountry(confirming)}
        />
      ) : null}
    </div>
  );
}

function groupColumns(columns: CountryTaxColumn[]) {
  const groups: { name: string; columns: CountryTaxColumn[] }[] = [];
  for (const column of columns) {
    const last = groups[groups.length - 1];
    if (last && last.name === column.group) last.columns.push(column);
    else groups.push({ name: column.group, columns: [column] });
  }
  return groups;
}

function MatrixCell({ cell, inherited, onClick }: { cell: CountryTaxCell | null; inherited: CountryTaxCell | null; onClick?: () => void }) {
  let content: ReactNode = <span className="text-[#C0C4D4]">—</span>;
  if (cell) {
    const tone = cell.method === "location" ? "bg-[#E8F4FF] text-[#0B4F8A]" : "bg-[#F3EEFF] text-violet";
    content = (
      <span className={`inline-block min-w-16 rounded-lg px-2 py-1 font-semibold ${tone}`}>
        {cellLabel(cell)}
        {cell.inclusive ? <span className="block text-[10px] font-medium">price includes tax</span> : null}
        {cell.conflict ? <span className="block text-[10px] font-semibold text-amber-800">Duplicate rule. Save this country to fix.</span> : null}
      </span>
    );
  } else if (inherited) {
    content = <span className="italic text-[#8A90A8]">{cellLabel(inherited)}</span>;
  }
  if (!onClick) return content;
  return <button type="button" onClick={onClick} className="rounded-lg hover:ring-2 hover:ring-[#E6ECF7]">{content}</button>;
}

function DeleteRuleConfirm({
  summary,
  error,
  pending,
  onCancel,
  onConfirm,
}: {
  summary: string;
  error: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <CenteredPopup title="Delete country tax" onClose={onCancel}>
      <div className="space-y-3">
        <p className="text-sm">Delete every tax rule for this country?</p>
        <p className="text-sm font-semibold">{summary}</p>
        <p className="text-sm text-muted">{COUNTRY_TAX_FIELDS.confirmDeleteDetail}</p>
        {error ? <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">{error}</p> : null}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" disabled={pending} className="rounded-full border px-4 py-2 text-sm font-semibold" onClick={onCancel}>{COUNTRY_TAX_FIELDS.cancel}</button>
          <button type="button" disabled={pending} className="rounded-full bg-rose-700 px-4 py-2 text-sm font-semibold text-white" onClick={onConfirm}>Delete country tax</button>
        </div>
      </div>
    </CenteredPopup>
  );
}

type Draft = { on: boolean; method: string; rate: string };

function draftsFor(row: CountryTaxRow | undefined, columns: CountryTaxColumn[]): Record<string, Draft> {
  const drafts: Record<string, Draft> = {};
  for (const column of columns) {
    const cell = row?.cells[column.key];
    drafts[column.key] = cell
      ? { on: true, method: cell.method, rate: cell.ratePercent == null ? "" : String(cell.ratePercent) }
      : { on: false, method: "percentage", rate: "" };
  }
  return drafts;
}

function CountryRulesDialog({
  catalog,
  columns,
  rows,
  initialCountry,
  canEdit,
  onClose,
  onSaved,
  onDeleteCountry,
}: {
  catalog: Catalog;
  columns: CountryTaxColumn[];
  rows: CountryTaxRow[];
  initialCountry: string;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  onDeleteCountry: (row: CountryTaxRow) => void;
}) {
  const [countryCode, setCountryCode] = useState(initialCountry);
  const row = rows.find((item) => item.countryCode === countryCode);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => draftsFor(row, columns));
  const [bulkMethod, setBulkMethod] = useState("percentage");
  const [bulkRate, setBulkRate] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const policyId = row ? Object.values(row.cells)[0]?.id ?? "" : "";
  const countries = catalog.countries.map((country) => ({ value: country.code, label: country.name }));
  const products = countryProductOptions({ plans: catalog.plans, fees: catalog.feeRules });
  const groups = groupColumns(columns);
  const ticked = columns.filter((column) => drafts[column.key]?.on);
  const removing = row ? Object.keys(row.cells).filter((key) => !drafts[key]?.on).length : 0;
  const editingExisting = Boolean(initialCountry) && Boolean(row);

  function pickCountry(code: string) {
    setCountryCode(code);
    setDrafts(draftsFor(rows.find((item) => item.countryCode === code), columns));
    setError("");
  }

  function update(key: string, patch: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [key]: { ...current[key], ...patch } }));
  }

  function setGroup(name: string, on: boolean) {
    setDrafts((current) => {
      const next = { ...current };
      for (const column of columns) if (column.group === name) next[column.key] = { ...next[column.key], on };
      return next;
    });
  }

  function applyToTicked() {
    setDrafts((current) => {
      const next = { ...current };
      for (const column of columns) {
        if (!next[column.key].on) continue;
        next[column.key] = { ...next[column.key], method: bulkMethod, rate: bulkMethod === "percentage" ? bulkRate : "" };
      }
      return next;
    });
  }

  async function save() {
    setPending(true);
    setError("");
    try {
      const data = new FormData();
      data.set("countryCode", countryCode);
      data.set("policyId", policyId);
      data.set("entries", JSON.stringify(ticked.map((column) => ({
        column: column.key,
        method: drafts[column.key].method,
        ratePercent: drafts[column.key].method === "percentage" ? drafts[column.key].rate : "",
      }))));
      const result = await actionSaveCountryTaxRules(data);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const name = countryName(catalog.countries, countryCode);
      const parts = [`${result.saved} saved`, result.removed ? `${result.removed} removed` : "", result.unchanged ? `${result.unchanged} unchanged` : ""].filter(Boolean);
      onSaved(`Saved ${name}. ${parts.join(", ")}.`);
    } catch {
      setError("The tax rules could not be saved.");
    } finally {
      setPending(false);
    }
  }

  const saveLabel = ticked.length === 0 && removing > 0
    ? `Remove ${removing} ${removing === 1 ? "rule" : "rules"}`
    : `Save ${ticked.length} ${ticked.length === 1 ? "rule" : "rules"}`;

  return (
    <CenteredPopup title={editingExisting ? "Edit tax rule" : "Add tax rule"} onClose={onClose} wide>
      <div className="space-y-3">
        {error ? <p className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">{error}</p> : null}
        {editingExisting ? (
          <p className="text-sm font-semibold text-indigo">{COUNTRY_TAX_FIELDS.country}<span className="mt-1 block rounded-xl border border-[#E6ECF7] bg-[#F7F7FC] px-3 py-2 font-medium">{countryName(catalog.countries, countryCode)}</span></p>
        ) : (
          <SearchableSelect label={COUNTRY_TAX_FIELDS.country} value={countryCode} options={countries} placeholder="Select a country" onChange={pickCountry} />
        )}
        {!editingExisting && row ? <p className="text-xs font-medium text-muted">This country already has tax rules. They are loaded below, so saving updates them.</p> : null}
        {countryCode && canEdit ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F1FF] px-3 py-2 text-sm font-semibold text-indigo">
            Apply to all ticked:
            <select value={bulkMethod} onChange={(event) => setBulkMethod(event.target.value)} aria-label="Calculation for all ticked" className="rounded-lg border border-[#E6ECF7] bg-white px-2 py-1 text-sm font-medium">
              <option value="percentage">{COUNTRY_TAX_FIELDS.percentage}</option>
              <option value="location">{COUNTRY_TAX_FIELDS.location}</option>
            </select>
            {bulkMethod === "percentage" ? (
              <input value={bulkRate} onChange={(event) => setBulkRate(event.target.value)} inputMode="decimal" aria-label="Rate for all ticked (%)" placeholder="%" className="w-20 rounded-lg border border-[#E6ECF7] bg-white px-2 py-1 text-right text-sm font-medium" />
            ) : null}
            <button type="button" onClick={applyToTicked} className="rounded-full border border-[#E6ECF7] bg-white px-3 py-1 text-xs font-semibold">Apply</button>
          </div>
        ) : null}
        {countryCode ? (
          <>
            <p className="text-xs font-medium text-muted">{COUNTRY_TAX_FIELDS.productOrCharge}: tick each one this country taxes and set its own rate. Untick or remove one to delete its rule when you save.</p>
            {groups.map((group) => (
              <div key={group.name}>
                <div className="mt-2 flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-muted">
                  {group.name}
                  {canEdit ? (
                    <span className="flex gap-3 normal-case tracking-normal">
                      <button type="button" onClick={() => setGroup(group.name, true)} className="text-xs font-semibold text-violet">Select all</button>
                      <button type="button" onClick={() => setGroup(group.name, false)} className="text-xs font-semibold text-muted">Clear</button>
                    </span>
                  ) : null}
                </div>
                <ul className="mt-1 space-y-1">
                  {group.columns.map((column) => {
                    const draft = drafts[column.key] ?? { on: false, method: "percentage", rate: "" };
                    const saved = row?.cells[column.key];
                    const fallback = !draft.on && column.key.startsWith("subscription:") && drafts["family:subscription"]?.on ? drafts["family:subscription"] : null;
                    const label = products.find((item) => item.value === column.key)?.label ?? column.label;
                    return (
                      <li key={column.key} className={`grid grid-cols-[1.5rem_1fr_13rem_6rem_1.5rem] items-center gap-2 rounded-xl px-2 py-1.5 text-sm ${draft.on ? "bg-[#F7F4FF]" : ""}`}>
                        <input type="checkbox" checked={draft.on} disabled={!canEdit} onChange={(event) => update(column.key, { on: event.target.checked })} aria-label={label} className="h-4 w-4 accent-[#633cff]" />
                        <span className={draft.on ? "font-medium text-indigo" : "text-[#8A90A8]"}>
                          {label}
                          {saved && !draft.on ? <span className="block text-[11px] font-semibold text-rose-700">Rule will be deleted</span> : null}
                        </span>
                        {draft.on ? (
                          <>
                            <select value={draft.method} disabled={!canEdit} onChange={(event) => update(column.key, { method: event.target.value })} aria-label={`${label} calculation`} className="rounded-lg border border-[#E6ECF7] bg-white px-2 py-1 text-sm">
                              <option value="percentage">{COUNTRY_TAX_FIELDS.percentage}</option>
                              <option value="location">{COUNTRY_TAX_FIELDS.location}</option>
                            </select>
                            {draft.method === "percentage" ? (
                              <label className="flex items-center gap-1">
                                <input value={draft.rate} disabled={!canEdit} onChange={(event) => update(column.key, { rate: event.target.value })} inputMode="decimal" aria-label={`${label} ${COUNTRY_TAX_FIELDS.rate}`} className="w-full rounded-lg border border-[#E6ECF7] bg-white px-2 py-1 text-right text-sm" />
                                <span className="text-xs text-muted">%</span>
                              </label>
                            ) : <span />}
                            {canEdit ? (
                              <button type="button" onClick={() => update(column.key, { on: false })} aria-label={`Remove ${label}`} title="Remove this product's rule" className="text-lg leading-none text-rose-700">×</button>
                            ) : <span />}
                          </>
                        ) : (
                          <span className="col-span-3 text-xs text-muted">
                            {fallback ? `Uses ${COUNTRY_TAX_FIELDS.allPlans} (${fallback.method === "location" ? "By location" : `${fallback.rate || "?"}%`})` : saved ? "" : "No tax rule"}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </>
        ) : null}
        <div className="sticky -bottom-4 -mx-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF2F7] bg-white px-5 py-3">
          {canEdit && row && editingExisting ? (
            <button type="button" className="rounded-full px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50" onClick={() => onDeleteCountry(row)}>Delete country tax</button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" className="rounded-full border px-4 py-2 text-sm font-semibold" onClick={onClose}>{COUNTRY_TAX_FIELDS.cancel}</button>
            {canEdit ? <button type="button" disabled={pending || !countryCode || (ticked.length === 0 && removing === 0)} className="rounded-full bg-violet px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void save()}>{pending ? "Saving…" : saveLabel}</button> : null}
          </div>
        </div>
      </div>
    </CenteredPopup>
  );
}
