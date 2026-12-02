import Link from "next/link";
import { actionSaveAiProvider, actionTestAiProvider } from "@/app/admin/ai/actions";
import { AiFeatureTable } from "@/components/admin/ai-feature-table";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { recentAiFailures } from "@/lib/ai-runtime";
import { AI_FUNCTIONS, aiFunctionRoutes, listProviders } from "@/lib/providers";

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
  let dbError = false;
  try {
    [providers, functions, failures] = await Promise.all([listProviders("ai"), aiFunctionRoutes(), recentAiFailures()]);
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
        Add more than one model provider. Each pipeline function can use a different provider. If a function has no
        enabled provider with a saved secret, the platform fallback stays in place and nothing is auto-published.
        Live calls are limited to OpenAI and Anthropic hosts.
      </p>
      {params.saved ? <p className="mt-4 text-sm font-semibold text-emerald-700">Saved.</p> : null}
      {params.tested ? (
        <p className="mt-4 text-sm font-semibold text-emerald-700">Connection works. The provider answered with model {params.tested}.</p>
      ) : null}
      {params.error ? <p className="mt-4 text-sm font-semibold text-amber-800">{params.error}</p> : null}
      {dbError ? <p className="mt-4 text-sm text-amber-800">The database is unavailable.</p> : null}

      <AiFeatureTable
        canEdit={canEdit}
        providers={providers.map((provider) => ({ id: provider.id, name: provider.name, code: provider.code, model: provider.model }))}
        features={functions.map((fn) => ({
          key: fn.key,
          label: fn.label,
          description: fn.description,
          fallback: fn.fallback,
          usedBy: fn.usedBy,
          providerId: fn.providerId,
          enabled: fn.enabled,
          mode: fn.decision.mode,
        }))}
      />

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
        <p className="mt-1 text-xs text-muted">When a call fails, the feature uses its fallback, so members are not blocked.</p>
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
              <input name="baseUrl" defaultValue={provider.baseUrl} placeholder="https://api.openai.com/v1 or https://api.anthropic.com" disabled={!canEdit} className={inputClass} />
            </label>
            <label className="block text-sm font-semibold text-indigo sm:col-span-2">
              API secret ({provider.secret})
              <input name="secret" type="password" placeholder="Leave blank to keep the saved secret" disabled={!canEdit} className={inputClass} />
            </label>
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
