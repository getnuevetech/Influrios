"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { actionSavePlanFeatures } from "@/app/admin/plans/actions";
import type { PricedPlanRow } from "@/app/admin/plans/plans-features";
import { featureLimitMax, planFeatureField, planFeatureGroup } from "@/lib/plan-feature-form";

const GROUPS = [
  { id: "features", title: "Features" },
  { id: "campaign_pages", title: "Campaign Pages" },
] as const;

/**
 * Every plan's features in one table: a checkbox for each on/off feature, a number for each limit,
 * a dropdown for each level, one column per plan, and one Save for the whole table.
 */
export function PlanFeatureTable({
  plans,
  audience,
  country,
  canEdit,
}: {
  plans: PricedPlanRow[];
  audience: string;
  country: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const [pending, startTransition] = useTransition();
  const rows = plans[0]?.features ?? [];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(async () => {
      const result = await actionSavePlanFeatures(data);
      if (result.ok) {
        setErrors({});
        setMessage("");
        setDirty(false);
        const params = new URLSearchParams({ audience, saved: "1" });
        if (country) params.set("country", country);
        router.replace(`/admin/plans?${params.toString()}`);
        router.refresh();
        return;
      }
      setErrors(result.errors);
      setMessage(result.message);
      const first = Object.keys(result.errors)[0];
      if (first) document.getElementById(cellId(first))?.focus();
    });
  }

  if (plans.length === 0) {
    return <p className="mt-3 rounded-2xl border border-[#E4EBFF] bg-white px-4 py-6 text-sm text-muted">No plans to compare.</p>;
  }

  return (
    <form onSubmit={submit} onChange={() => setDirty(true)} noValidate className="mt-3">
      {plans.map((plan) => (
        <input key={plan.code} type="hidden" name="planCode" value={plan.code} />
      ))}
      <div className="overflow-x-auto rounded-2xl border border-[#E4EBFF] bg-white">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="bg-[#F3EEFF] text-xs font-semibold text-indigo">
              <th className="px-4 py-3">Feature</th>
              {plans.map((plan) => (
                <th key={plan.code} className="w-40 px-4 py-3">
                  {plan.name}
                </th>
              ))}
            </tr>
          </thead>
          {GROUPS.map((group) => {
            const groupRows = rows.filter((feature) => planFeatureGroup(feature.key) === group.id);
            if (groupRows.length === 0) return null;
            return (
              <tbody key={group.id}>
                <tr className="border-t border-[#E4EBFF] bg-[#FAFBFF]">
                  <th colSpan={plans.length + 1} className="px-4 py-2 text-xs font-bold uppercase tracking-wide text-muted">
                    {group.title}
                  </th>
                </tr>
                {groupRows.map((feature) => (
                  <tr key={feature.key} className="border-t border-[#F0F3FA] align-top">
                    <th scope="row" className="px-4 py-2.5 font-semibold text-indigo">
                      {feature.label}
                      {feature.hint ? <span className="block max-w-md text-xs font-normal text-muted">{feature.hint}</span> : null}
                    </th>
                    {plans.map((plan) => {
                      const cell = plan.features.find((item) => item.key === feature.key);
                      if (!cell) {
                        return (
                          <td key={plan.code} className="px-4 py-2.5 text-muted">
                            —
                          </td>
                        );
                      }
                      if (!canEdit) {
                        return (
                          <td key={plan.code} className="px-4 py-2.5 text-indigo">
                            {cell.display}
                          </td>
                        );
                      }
                      const name = planFeatureField(feature.key, plan.code);
                      const error = errors[name];
                      const label = `${feature.label}, ${plan.name}`;
                      return (
                        <td key={plan.code} className="px-4 py-2">
                          {cell.kind === "bool" ? (
                            <input
                              id={cellId(name)}
                              type="checkbox"
                              name={name}
                              value="1"
                              defaultChecked={cell.enabled}
                              aria-label={label}
                              className="mt-1 h-4 w-4"
                            />
                          ) : cell.kind === "int" ? (
                            <input
                              id={cellId(name)}
                              name={name}
                              type="number"
                              min={0}
                              max={featureLimitMax(feature.key)}
                              step={1}
                              inputMode="numeric"
                              defaultValue={cell.limitInt ?? 0}
                              aria-label={label}
                              aria-invalid={error ? true : undefined}
                              className={`w-24 rounded-lg border px-2 py-1 text-sm text-indigo ${error ? "border-rose-400" : "border-[#E4EBFF]"}`}
                            />
                          ) : (
                            <select
                              id={cellId(name)}
                              name={name}
                              defaultValue={cell.valueText}
                              aria-label={label}
                              aria-invalid={error ? true : undefined}
                              className={`w-28 rounded-lg border px-2 py-1 text-sm text-indigo ${error ? "border-rose-400" : "border-[#E4EBFF]"}`}
                            >
                              {cell.options?.map((option) => (
                                <option key={option} value={option}>
                                  {option.charAt(0).toUpperCase() + option.slice(1)}
                                </option>
                              ))}
                            </select>
                          )}
                          {error ? <span className="mt-1 block text-xs font-semibold text-rose-700">{error}</span> : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
      {canEdit ? (
        <div className="sticky bottom-0 z-10 mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-[#E4EBFF] bg-white px-4 py-3 shadow-[0_-8px_24px_rgba(17,26,90,0.06)]">
          <button type="submit" disabled={pending} className="btn-primary !py-2 text-sm disabled:opacity-60">
            {pending ? "Saving…" : "Save features"}
          </button>
          {message ? (
            <p role="alert" className="text-sm font-semibold text-rose-700">
              {message}
            </p>
          ) : (
            <p className="text-sm text-muted">{dirty ? "You have unsaved changes." : "Changes apply to every plan in this table."}</p>
          )}
        </div>
      ) : null}
    </form>
  );
}

function cellId(field: string) {
  return `cell-${field}`.replace(/[^A-Za-z0-9_-]/g, "-");
}
