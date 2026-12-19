"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { actionCreatePlan, actionDeletePlan, actionSavePlan } from "@/app/admin/plans/actions";
import { AnnualPlanPrices } from "@/app/admin/plans/annual-plan-prices";
import { SubscriptionsDialog } from "@/app/admin/subscriptions/dialog";
import { IconPlus } from "@/components/icons";
import { PlanFeatureTable } from "@/app/admin/plans/plan-feature-table";

const fieldClass = "mt-1 w-full rounded-xl border border-[#E4EBFF] px-3 py-2 text-sm font-normal text-indigo";

export type PlanFeatureEditor = {
  key: string;
  label: string;
  kind: "int" | "bool" | "text";
  hint?: string;
  options?: string[];
  limitInt: number | null;
  enabled: boolean;
  valueText: string;
  display: string;
};

export type PricedPlanRow = {
  code: string;
  name: string;
  description: string;
  audience: "creator" | "business";
  amountCents: number;
  monthlyDollars: string;
  annualDollars: string;
  annualStripePriceId: string;
  priceLabel: string;
  stripePriceId: string;
  publicListing: boolean;
  active: boolean;
  assigned: number;
  base: string;
  tax: string;
  total: string;
  annualBase: string;
  annualTax: string;
  annualTotal: string;
  note: string;
  /** Pricing & policies sets this plan's default price (all other countries), or some countries' own prices. */
  pricedOnPricing?: { monthly: boolean; yearly: boolean; countryCount: number };
  awaitingRule: boolean;
  features: PlanFeatureEditor[];
};

export type PlanCopyOption = { code: string; name: string };

export function PlansFeatures({
  canEdit,
  audience,
  country,
  countries,
  chip,
  plans,
  copyFrom,
}: {
  canEdit: boolean;
  audience: "creator" | "business";
  country: string;
  countries: { code: string; name: string }[];
  chip: string | null;
  plans: PricedPlanRow[];
  copyFrom: PlanCopyOption[];
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const editingPlan = plans.find((plan) => plan.code === editing) ?? null;

  function visit(nextAudience: string, nextCountry: string) {
    const params = new URLSearchParams();
    params.set("audience", nextAudience);
    params.set("country", nextCountry);
    router.replace(`/admin/plans?${params.toString()}`);
  }

  return (
    <>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-bold text-indigo">Plans & features</h1>
        {canEdit ? (
          <button type="button" className="btn-primary !py-2 text-sm" onClick={() => setCreating(true)}>
            <IconPlus size={16} />
            Create plan
          </button>
        ) : null}
      </div>

      <div className="mt-4 grid gap-4 rounded-2xl border border-[#E4EBFF] bg-white p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="text-sm font-semibold text-indigo">
          Audience
          <select value={audience} onChange={(event) => visit(event.target.value, country)} className={fieldClass}>
            <option value="creator">Influencers</option>
            <option value="business">Businesses</option>
          </select>
        </label>
        <label className="text-sm font-semibold text-indigo">
          Preview country
          <select value={country} onChange={(event) => visit(audience, event.target.value)} className={fieldClass}>
            {countries.length === 0 ? <option value="">No countries</option> : null}
            {countries.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <div className="sm:pb-2">
          {chip ? (
            <span className="inline-flex rounded-full bg-[#EEE8FF] px-3 py-1.5 text-sm font-semibold text-violet">{chip}</span>
          ) : plans.some((plan) => plan.awaitingRule) ? (
            <span className="text-sm text-muted">No saved tax rule for this country</span>
          ) : null}
        </div>
      </div>

      <h2 className="mt-6 font-display text-lg font-bold text-indigo">Monthly pricing · USD</h2>
      <div className="mt-3 overflow-x-auto rounded-2xl border border-[#E4EBFF] bg-white">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="bg-[#F3EEFF] text-xs font-semibold text-indigo">
              <th className="px-4 py-3">Plan</th>
              <th className="px-4 py-3">Base price</th>
              <th className="px-4 py-3">Estimated tax</th>
              <th className="px-4 py-3">Estimated total</th>
              {canEdit ? <th className="px-4 py-3">Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {plans.length === 0 ? (
              <tr>
                <td colSpan={canEdit ? 5 : 4} className="px-4 py-6 text-muted">
                  No plans for this audience.
                </td>
              </tr>
            ) : (
              plans.map((plan) => (
                <tr key={plan.code} className="border-t border-[#F0F3FA]">
                  <td className="px-4 py-3 font-semibold text-indigo">
                    {plan.name}
                    {plan.active ? null : <span className="ml-2 text-xs font-semibold text-muted">Hidden</span>}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-indigo">{plan.base}</td>
                  <td className="px-4 py-3 tabular-nums text-indigo" title={plan.note || undefined}>
                    {plan.tax}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-indigo">{plan.total}</td>
                  {canEdit ? (
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        className="rounded-full border border-violet px-4 py-1 text-sm font-semibold text-violet hover:bg-[#F6F3FF]"
                        onClick={() => setEditing(plan.code)}
                      >
                        Edit
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <AnnualPlanPrices plans={plans} />

      <h2 className="mt-8 font-display text-lg font-bold text-indigo">Plan features</h2>
      {canEdit ? (
        <p className="mt-1 text-sm text-muted">Tick a feature to include it in a plan. Set limits to 0 for none. One Save applies every change.</p>
      ) : null}
      <PlanFeatureTable key={`${audience}-${plans.map((plan) => plan.code).join(",")}`} plans={plans} audience={audience} country={country} canEdit={canEdit} />

      {creating ? (
        <SubscriptionsDialog title="Create plan" onClose={() => setCreating(false)} wide>
          <form action={actionCreatePlan} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="returnCountry" value={country} />
            <label className="text-sm font-semibold text-indigo">
              Code
              <input name="code" placeholder="STUDIO" className={fieldClass} />
            </label>
            <label className="text-sm font-semibold text-indigo">
              Name
              <input name="name" placeholder="Studio" className={fieldClass} />
            </label>
            <label className="text-sm font-semibold text-indigo">
              Audience
              <select name="audience" defaultValue={audience} className={fieldClass}>
                <option value="creator">Influencers</option>
                <option value="business">Businesses</option>
              </select>
            </label>
            <label className="text-sm font-semibold text-indigo">
              Copy features from
              <select name="copyFrom" className={fieldClass}>
                <option value="">Empty</option>
                {copyFrom.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.name} ({plan.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-semibold text-indigo sm:col-span-2">
              Description
              <input name="description" className={fieldClass} />
            </label>
            <PlanPriceFields />
            <label className="flex items-end gap-2 pb-2 text-sm font-semibold text-indigo">
              <input type="checkbox" name="publicListing" value="1" />
              Show on pricing
            </label>
            <button type="submit" className="btn-primary sm:col-span-2 !py-2 text-sm">
              Create plan
            </button>
          </form>
        </SubscriptionsDialog>
      ) : null}

      {editingPlan ? (
        <SubscriptionsDialog title={`Edit ${editingPlan.name}`} onClose={() => setEditing(null)} wide>
          <EditPlanForm
            key={editingPlan.code}
            plan={editingPlan}
            onSaved={() => {
              setEditing(null);
              const params = new URLSearchParams({ audience, saved: "1" });
              if (country) params.set("country", country);
              router.replace(`/admin/plans?${params.toString()}`);
              router.refresh();
            }}
          />
          {editingPlan.code !== "STARTER" ? (
            <form action={actionDeletePlan} className="mt-4 border-t border-[#F0F3FA] pt-4 text-right">
              <ReturnFields audience={audience} country={country} />
              <input type="hidden" name="code" value={editingPlan.code} />
              <button type="submit" className="text-sm font-semibold text-rose-700">
                Remove {editingPlan.code}
                {editingPlan.assigned ? " (blocked while someone is on it)" : ""}
              </button>
            </form>
          ) : null}
        </SubscriptionsDialog>
      ) : null}
    </>
  );
}

/**
 * Plan details in one form: name, prices and visibility. Features are edited for every plan at once
 * in the Plan features table.
 */
function EditPlanForm({ plan: editingPlan, onSaved }: { plan: PricedPlanRow; onSaved: () => void }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(async () => {
      const result = await actionSavePlan(data);
      if (result.ok) {
        setErrors({});
        setMessage("");
        onSaved();
        return;
      }
      setErrors(result.errors);
      setMessage(result.message);
      const first = Object.keys(result.errors)[0];
      if (first) document.getElementById(fieldId(editingPlan.code, first))?.focus();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="code" value={editingPlan.code} />
      {editingPlan.code === "STARTER" ? <input type="hidden" name="active" value="1" /> : null}
      <label className="text-sm font-semibold text-indigo">
        Name
        <input id={fieldId(editingPlan.code, "name")} name="name" defaultValue={editingPlan.name} className={fieldClass} aria-invalid={errors.name ? true : undefined} />
        <FieldError text={errors.name} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Description
        <input name="description" defaultValue={editingPlan.description} className={fieldClass} />
      </label>
      <PlanPriceFields
        planCode={editingPlan.code}
        errors={errors}
        monthlyDollars={editingPlan.monthlyDollars}
        annualDollars={editingPlan.annualDollars}
        priceLabel={editingPlan.priceLabel}
        stripePriceId={editingPlan.stripePriceId}
        annualStripePriceId={editingPlan.annualStripePriceId}
        pricedOnPricing={editingPlan.pricedOnPricing}
      />
      <div className="flex flex-wrap items-center gap-4 text-sm font-semibold text-indigo sm:col-span-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="publicListing" value="1" defaultChecked={editingPlan.publicListing} />
          Public
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="active" value="1" defaultChecked={editingPlan.active} disabled={editingPlan.code === "STARTER"} />
          Active
        </label>
      </div>

      <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap items-center gap-3 border-t border-[#F0F3FA] bg-white px-5 py-4 sm:col-span-2">
        <button type="submit" disabled={pending} className="btn-primary !py-2 text-sm disabled:opacity-60">
          {pending ? "Saving…" : "Save plan"}
        </button>
        {message ? (
          <p role="alert" className="text-sm font-semibold text-rose-700">
            {message}
          </p>
        ) : null}
      </div>
    </form>
  );
}

function fieldId(planCode: string, field: string) {
  return `plan-${planCode}-${field}`.replace(/[^A-Za-z0-9_-]/g, "-");
}

function FieldError({ text }: { text?: string }) {
  return text ? <span className="mt-1 block text-xs font-semibold text-rose-700">{text}</span> : null;
}

function PlanPriceFields({
  monthlyDollars = "0.00",
  annualDollars = "",
  priceLabel = "",
  stripePriceId = "",
  annualStripePriceId = "",
  planCode = "new",
  errors = {},
  pricedOnPricing,
}: {
  pricedOnPricing?: { monthly: boolean; yearly: boolean; countryCount: number };
  planCode?: string;
  errors?: Record<string, string>;
  monthlyDollars?: string;
  annualDollars?: string;
  priceLabel?: string;
  stripePriceId?: string;
  annualStripePriceId?: string;
}) {
  return (
    <>
      <p className="text-sm font-normal text-muted sm:col-span-2">
        Enter dollars. This is the plan&apos;s standard price, charged in every country until Payment settings → Pricing &amp; policies sets one. Leave the annual price blank for no yearly plan. Existing subscribers stay on the price they already use.
      </p>
      {pricedOnPricing && (pricedOnPricing.monthly || pricedOnPricing.yearly || pricedOnPricing.countryCount > 0) ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-normal text-amber-900 sm:col-span-2">
          {pricedOnPricing.monthly || pricedOnPricing.yearly
            ? `Pricing & policies sets the ${pricedOnPricing.monthly && pricedOnPricing.yearly ? "monthly and yearly" : pricedOnPricing.monthly ? "monthly" : "yearly"} price for all countries, so ${pricedOnPricing.monthly && pricedOnPricing.yearly ? "those fields are" : "that field is"} read only here. `
            : ""}
          {pricedOnPricing.countryCount > 0
            ? `${pricedOnPricing.countryCount} ${pricedOnPricing.countryCount === 1 ? "country has its" : "countries have their"} own price there. `
            : ""}
          Change them on{" "}
          <a href="/admin/payment-settings?section=tax" className="font-semibold underline">
            Pricing &amp; policies
          </a>
          .
        </p>
      ) : null}
      <label className="text-sm font-semibold text-indigo">
        Monthly price (USD)
        <input
          id={fieldId(planCode, "monthlyPrice")}
          name="monthlyPrice"
          inputMode="decimal"
          defaultValue={monthlyDollars}
          readOnly={pricedOnPricing?.monthly}
          placeholder="0.00"
          autoComplete="off"
          aria-invalid={errors.monthlyPrice ? true : undefined}
          className={fieldClass}
        />
        <FieldError text={errors.monthlyPrice} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Annual price (USD)
        <input
          id={fieldId(planCode, "annualPrice")}
          name="annualPrice"
          inputMode="decimal"
          defaultValue={annualDollars}
          readOnly={pricedOnPricing?.yearly}
          placeholder="Leave blank for no yearly plan"
          autoComplete="off"
          aria-invalid={errors.annualPrice ? true : undefined}
          className={fieldClass}
        />
        <FieldError text={errors.annualPrice} />
      </label>
      <label className="text-sm font-semibold text-indigo">
        Price label
        <input name="priceLabel" defaultValue={priceLabel} placeholder="$49/mo" className={fieldClass} />
        <span className="mt-1 block text-xs font-normal text-muted">Admin label only. Checkout never reads it.</span>
      </label>
      <p className="text-xs text-muted sm:col-span-2">
        For countries paid through Stripe, Stripe prices are created automatically when you save. A new amount creates a new
        Stripe price; current subscribers keep their price until they change plan.
        {stripePriceId || annualStripePriceId ? (
          <span className="mt-1 block font-mono text-[11px]">
            {stripePriceId ? `Monthly: ${stripePriceId}` : ""}
            {stripePriceId && annualStripePriceId ? " · " : ""}
            {annualStripePriceId ? `Yearly: ${annualStripePriceId}` : ""}
          </span>
        ) : null}
      </p>
    </>
  );
}

function ReturnFields({ audience, country }: { audience: string; country: string }) {
  return (
    <>
      <input type="hidden" name="returnAudience" value={audience} />
      <input type="hidden" name="returnCountry" value={country} />
    </>
  );
}
