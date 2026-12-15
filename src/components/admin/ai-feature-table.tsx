"use client";

import { useState } from "react";
import { actionAssignAiFunction } from "@/app/admin/ai/actions";

type Feature = {
  key: string;
  label: string;
  description: string;
  fallback: string;
  usedBy: string;
  needs: string;
  providerId: string;
  primaryModel: string;
  secondaryProviderId: string;
  secondaryModel: string;
  secondaryReady: boolean;
  timeoutMs: number;
  maxTokens: number;
  enabled: boolean;
  mode: string;
  /** Why no AI can be called for this task, or null when one is ready. */
  problem: string | null;
};

type Provider = { id: string; name: string; code: string; model: string; capabilities: string[]; enabled: boolean };

const selectClass = "mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal";

function aiName(providers: Provider[], id: string, model: string) {
  const provider = providers.find((row) => row.id === id);
  if (!provider) return "";
  return `${provider.name} · ${model || provider.model || "no model"}`;
}

export function AiFeatureTable({
  features,
  providers,
  canEdit,
}: {
  features: Feature[];
  providers: Provider[];
  canEdit: boolean;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const feature = features.find((row) => row.key === openKey) ?? null;
  const able = feature ? providers.filter((row) => row.capabilities.includes(feature.needs)) : [];

  return (
    <section className="mt-6">
      <h2 className="font-display text-lg font-bold text-indigo">AI and automation</h2>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        Each task has a primary AI and can have a secondary AI. The primary answers first. If it fails, takes too long or
        gives an answer that fails the task&apos;s check, the secondary takes over, so members never see a weak answer.
        &quot;Try another version&quot; is answered by the secondary. Generated text stays a draft until a person applies it.
      </p>
      <div className="mt-4 overflow-x-auto rounded-2xl border border-[#E4EBFF] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#F7F9FF] text-[11px] uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-3 font-semibold">Task</th>
              <th className="px-4 py-3 font-semibold">Primary AI</th>
              <th className="px-4 py-3 font-semibold">Secondary AI</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {features.map((row) => (
              <tr key={row.key} className="border-t border-[#EEF2FF] align-top">
                <td className="px-4 py-3">
                  <p className="font-semibold text-indigo">{row.label}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {row.usedBy ? `Used in: ${row.usedBy}` : (
                      <span className="rounded-full bg-[#F4F6FB] px-2 py-0.5 font-semibold text-[#667085]">Not used yet</span>
                    )}
                  </p>
                </td>
                <td className="px-4 py-3 text-xs text-indigo">
                  {aiName(providers, row.providerId, row.primaryModel) || <span className="text-muted">Fallback: {row.fallback}</span>}
                </td>
                <td className="px-4 py-3 text-xs text-indigo">
                  {aiName(providers, row.secondaryProviderId, row.secondaryModel) || <span className="text-muted">None</span>}
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${row.enabled ? "bg-emerald-50 text-emerald-700" : "bg-[#F4F6FB] text-[#667085]"}`}>
                    {row.enabled ? "On" : "Off"}
                  </span>
                  {row.enabled && row.problem ? <p className="mt-1 max-w-[220px] text-xs font-semibold text-amber-800">Not working: {row.problem}</p> : null}
                </td>
                <td className="px-4 py-3">
                  <button type="button" onClick={() => setOpenKey(row.key)} className="rounded-full border border-[#E4EBFF] px-3 py-1.5 text-xs font-semibold text-violet">
                    Configure
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {feature ? (
        <div className="fixed inset-0 z-50">
          <button type="button" aria-label="Close AI settings" className="absolute inset-0 bg-[#1B1464]/40" onClick={() => setOpenKey(null)} />
          <div role="dialog" aria-modal="true" className="absolute left-1/2 top-1/2 max-h-[calc(100%-2rem)] w-[min(36rem,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[28px] bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-bold text-indigo">{feature.label}</h3>
                <p className="mt-1 text-sm text-muted">{feature.description}</p>
              </div>
              <button type="button" aria-label="Close" onClick={() => setOpenKey(null)} className="text-xl text-[#667085]">×</button>
            </div>
            <form action={actionAssignAiFunction} className="mt-4 space-y-4">
              <input type="hidden" name="functionKey" value={feature.key} />
              <fieldset className="rounded-2xl border border-[#E4EBFF] p-4">
                <legend className="px-1 text-sm font-bold text-indigo">Primary AI</legend>
                <label className="block text-sm font-semibold text-indigo">
                  Provider
                  <select name="providerId" defaultValue={feature.providerId} disabled={!canEdit} className={selectClass}>
                    <option value="">None: use the fallback ({feature.fallback})</option>
                    {able.map((row) => (
                      <option key={row.id} value={row.id}>{row.name} ({row.code}){row.enabled ? "" : " · off"}</option>
                    ))}
                  </select>
                </label>
                <label className="mt-3 block text-sm font-semibold text-indigo">
                  Model for this task
                  <input name="primaryModel" defaultValue={feature.primaryModel} disabled={!canEdit} placeholder="Blank uses the provider's model" className={selectClass} />
                </label>
              </fieldset>
              <fieldset className="rounded-2xl border border-[#E4EBFF] p-4">
                <legend className="px-1 text-sm font-bold text-indigo">Secondary AI</legend>
                <p className="text-xs text-muted">Takes over when the primary fails, and answers &quot;Try another version&quot;.</p>
                <label className="mt-2 block text-sm font-semibold text-indigo">
                  Provider
                  <select name="secondaryProviderId" defaultValue={feature.secondaryProviderId} disabled={!canEdit} className={selectClass}>
                    <option value="">None</option>
                    {able.map((row) => (
                      <option key={row.id} value={row.id}>{row.name} ({row.code}){row.enabled ? "" : " · off"}</option>
                    ))}
                  </select>
                </label>
                <label className="mt-3 block text-sm font-semibold text-indigo">
                  Model for this task
                  <input name="secondaryModel" defaultValue={feature.secondaryModel} disabled={!canEdit} placeholder="Blank uses the provider's model" className={selectClass} />
                </label>
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm font-semibold text-indigo">
                  Wait before the next AI takes over (seconds)
                  <input name="timeoutSeconds" type="number" min={2} max={120} defaultValue={Math.round(feature.timeoutMs / 1000)} disabled={!canEdit} className={selectClass} />
                </label>
                <label className="block text-sm font-semibold text-indigo">
                  Longest answer (tokens)
                  <input name="maxTokens" type="number" min={50} max={8000} defaultValue={feature.maxTokens} disabled={!canEdit} className={selectClass} />
                </label>
              </div>
              {able.length === 0 ? (
                <p className="text-xs text-amber-800">No provider is marked as able to do this task ({feature.needs}). Tick it on a provider below.</p>
              ) : null}
              <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
                <input type="checkbox" name="enabled" value="1" defaultChecked={feature.enabled} disabled={!canEdit} />
                Task on
              </label>
              <p className="text-xs text-muted">Turning a task on does not publish suggestions or move money.</p>
              {canEdit ? <button type="submit" className="rounded-full bg-violet px-4 py-2 text-sm font-semibold text-white">Save</button> : null}
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
