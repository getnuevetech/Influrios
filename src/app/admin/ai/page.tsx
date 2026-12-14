import Link from "next/link";
import { actionSaveAiProvider, actionSaveAiTakeover, actionTestAiProvider } from "@/app/admin/ai/actions";
import { AiFeatureTable } from "@/components/admin/ai-feature-table";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { aiCallStats, getAiTakeoverSettings, recentAiFailures } from "@/lib/ai-runtime";
import { AI_CAPABILITIES, AI_CAPABILITY_LABELS, AI_TAKEOVER_DEFAULTS } from "@/lib/ai-takeover";
import { AI_FUNCTIONS, AI_HOST_EXAMPLES, aiFunctionRoutes, listProviders } from "@/lib/providers";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI pipelines · Admin" };

const inputClass = "mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal";

type Props = { searchParams: Promise<{ saved?: string; error?: string; tested?: string }> };

export default async function AdminAiPage({ searchParams }: Props) {
  const session = await requireAdminPage("ai");
  const canEdit = hasPermission(session, "ai.edit");
  const params = await searchParams;
  let providers: Awaited<ReturnType<typeof listProviders>> = [];
  let functions: Awaited<ReturnType<typeof aiFunctionRoutes>> = [];
  let failures: Awaited<ReturnType<typeof recentAiFailures>> = [];
  let stats: Awaited<ReturnType<typeof aiCallStats>> = [];
  let takeover = AI_TAKEOVER_DEFAULTS;
  let dbError = false;
  try {
    [providers, functions, failures, stats, takeover] = await Promise.all([
      listProviders("ai"),
      aiFunctionRoutes(),
      recentAiFailures(),
      aiCallStats(7),
      getAiTakeoverSettings(),
    ]);
  } catch (error) {
    console.error("admin ai", error);
    dbError = true;
  }

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
        ← Admin
      </Link>
      <h1 className="mt-2 font-display text-2xl font-bold text-indigo">AI pipelines</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        Add as many AI providers and models as you need, then give each task a primary and a secondary AI. If a task has
        no enabled AI with a saved secret, the platform fallback stays in place and nothing is auto-published. Live calls
        are limited to these hosts: {AI_HOST_EXAMPLES.map((row) => row.name).join(", ")}.
      </p>
      {params.saved ? <p className="mt-4 text-sm font-semibold text-emerald-700">Saved.</p> : null}
      {params.tested ? (
        <p className="mt-4 text-sm font-semibold text-emerald-700">Connection works. The provider answered with model {params.tested}.</p>
      ) : null}
      {params.error ? <p className="mt-4 text-sm font-semibold text-amber-800">{params.error}</p> : null}
      {dbError ? <p className="mt-4 text-sm text-amber-800">The database is unavailable.</p> : null}

      <AiFeatureTable
        canEdit={canEdit}
        providers={providers.map((provider) => ({
          id: provider.id,
          name: provider.name,
          code: provider.code,
          model: provider.model,
          capabilities: provider.capabilities,
          enabled: provider.enabled,
        }))}
        features={functions.map((fn) => ({
          key: fn.key,
          label: fn.label,
          description: fn.description,
          fallback: fn.fallback,
          usedBy: fn.usedBy,
          needs: fn.needs,
          providerId: fn.providerId,
          primaryModel: fn.primaryModel,
          secondaryProviderId: fn.secondaryProviderId,
          secondaryModel: fn.secondaryModel,
          secondaryReady: fn.secondaryReady,
          timeoutMs: fn.timeoutMs,
          maxTokens: fn.maxTokens,
          enabled: fn.enabled,
          mode: fn.decision.mode,
          problem: fn.problem,
        }))}
      />

      <section className="mt-8">
        <h2 className="font-display text-lg font-bold text-indigo">How each AI is doing (last 7 days)</h2>
        {stats.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No AI calls recorded yet.</p>
        ) : (
          <div className="mt-2 overflow-x-auto rounded-2xl border border-[#E4EBFF] bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F7F9FF] text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-2 font-semibold">AI</th>
                  <th className="px-4 py-2 text-right font-semibold">Calls</th>
                  <th className="px-4 py-2 text-right font-semibold">Success</th>
                  <th className="px-4 py-2 text-right font-semibold">Failed as primary</th>
                  <th className="px-4 py-2 text-right font-semibold">Took over</th>
                  <th className="px-4 py-2 text-right font-semibold">Average time</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((row) => (
                  <tr key={row.providerId || row.providerCode} className="border-t border-[#EEF2FF]">
                    <td className="px-4 py-2 font-semibold text-indigo">
                      {providers.find((provider) => provider.id === row.providerId)?.name ?? row.providerCode}
                    </td>
                    <td className="px-4 py-2 text-right">{row.calls}</td>
                    <td className="px-4 py-2 text-right">{row.successRate}%</td>
                    <td className="px-4 py-2 text-right">{row.primaryFailures}</td>
                    <td className="px-4 py-2 text-right">{row.takeovers}</td>
                    <td className="px-4 py-2 text-right">{(row.averageMs / 1000).toFixed(1)} s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <form action={actionSaveAiTakeover} className="mt-4 grid gap-3 rounded-2xl border border-[#E4EBFF] bg-white p-4 sm:grid-cols-3">
          <p className="text-sm text-muted sm:col-span-3">
            When a primary AI keeps failing, calls skip it and go straight to the secondary for a while, so members do not wait.
          </p>
          <label className="block text-sm font-semibold text-indigo">
            Failures before skipping (0 = never skip)
            <input name="failures" type="number" min={0} max={100} defaultValue={takeover.failures} disabled={!canEdit} className={inputClass} />
          </label>
          <label className="block text-sm font-semibold text-indigo">
            Counted over (minutes)
            <input name="windowMinutes" type="number" min={1} max={1440} defaultValue={takeover.windowMinutes} disabled={!canEdit} className={inputClass} />
          </label>
          <label className="block text-sm font-semibold text-indigo">
            Skip it for (minutes)
            <input name="cooldownMinutes" type="number" min={1} max={1440} defaultValue={takeover.cooldownMinutes} disabled={!canEdit} className={inputClass} />
          </label>
          {canEdit ? <button type="submit" className="btn-secondary w-fit">Save takeover rules</button> : null}
        </form>
      </section>

      <section className="mt-8">
        <h2 className="font-display text-lg font-bold text-indigo">Recent AI errors</h2>
        {failures.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No provider errors recorded.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {failures.map((row) => (
              <li key={row.id} className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                <span className="font-semibold">
                  {AI_FUNCTIONS.find((fn) => fn.key === row.functionKey)?.label ??
                    (row.functionKey.startsWith("test:") ? "Connection test" : row.functionKey || "AI call")}
                </span>{" "}
                · {row.at.toLocaleString()} · {row.error}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-1 text-xs text-muted">
          When the primary fails, the secondary takes over. When both fail, the task uses its fallback, so members are not blocked.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="font-display text-lg font-bold text-indigo">Providers</h2>
        {providers.map((provider) => (
          <form key={provider.id} action={actionSaveAiProvider} className="grid gap-3 rounded-2xl border border-[#E4EBFF] bg-white p-4 sm:grid-cols-2">
            <input type="hidden" name="id" value={provider.id} />
            <input type="hidden" name="code" value={provider.code} />
            <label className="block text-sm font-semibold text-indigo">
              Name
              <input name="name" defaultValue={provider.name} disabled={!canEdit} className={inputClass} />
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Model
              <input name="model" defaultValue={provider.model} disabled={!canEdit} className={inputClass} />
            </label>
            <label className="block text-sm font-semibold text-indigo sm:col-span-2">
              Base URL
              <input name="baseUrl" defaultValue={provider.baseUrl} placeholder="https://api.openai.com/v1" disabled={!canEdit} className={inputClass} />
            </label>
            <label className="block text-sm font-semibold text-indigo sm:col-span-2">
              API secret ({provider.secret})
              <input name="secret" type="password" placeholder="Leave blank to keep the saved secret" disabled={!canEdit} className={inputClass} />
            </label>
            <fieldset className="text-sm text-indigo sm:col-span-2">
              <legend className="font-semibold">What this AI can do</legend>
              <div className="mt-1 flex flex-wrap gap-4">
                {AI_CAPABILITIES.map((key) => (
                  <label key={key} className="flex items-center gap-2">
                    <input type="checkbox" name={`can_${key}`} value="1" defaultChecked={provider.capabilities.includes(key)} disabled={!canEdit} />
                    {AI_CAPABILITY_LABELS[key]}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
              <input type="checkbox" name="enabled" value="1" defaultChecked={provider.enabled} disabled={!canEdit} />
              Enabled
            </label>
            {canEdit ? (
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <button type="submit" className="btn-primary w-fit">Save provider</button>
                <button type="submit" formAction={actionTestAiProvider} className="btn-secondary w-fit">
                  Test saved connection
                </button>
              </div>
            ) : null}
          </form>
        ))}
        {canEdit ? (
          <form action={actionSaveAiProvider} className="grid gap-3 rounded-2xl border border-dashed border-[#E4EBFF] bg-white p-4 sm:grid-cols-2">
            <h3 className="font-semibold text-indigo sm:col-span-2">Add a provider</h3>
            <label className="block text-sm font-semibold text-indigo">
              Code
              <input name="code" required placeholder="openai" className={inputClass} />
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Name
              <input name="name" required placeholder="OpenAI" className={inputClass} />
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Base URL
              <input name="baseUrl" placeholder="https://api.openai.com/v1" className={inputClass} />
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Model
              <input name="model" placeholder="Model id from the provider" className={inputClass} />
            </label>
            <label className="block text-sm font-semibold text-indigo sm:col-span-2">
              API secret
              <input name="secret" type="password" className={inputClass} />
            </label>
            <p className="text-xs text-muted sm:col-span-2">
              Base URLs: {AI_HOST_EXAMPLES.map((row) => `${row.name} ${row.baseUrl}`).join(" · ")}
            </p>
            <fieldset className="text-sm text-indigo sm:col-span-2">
              <legend className="font-semibold">What this AI can do</legend>
              <div className="mt-1 flex flex-wrap gap-4">
                {AI_CAPABILITIES.map((key) => (
                  <label key={key} className="flex items-center gap-2">
                    <input type="checkbox" name={`can_${key}`} value="1" defaultChecked={key === "text"} />
                    {AI_CAPABILITY_LABELS[key]}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
              <input type="checkbox" name="enabled" value="1" />
              Enabled
            </label>
            <button type="submit" className="btn-secondary w-fit">Add provider</button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
