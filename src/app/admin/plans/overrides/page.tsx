import { actionChangeFeatureOverride, actionCreateFeatureOverride } from "@/app/admin/plans/overrides/actions";
import { SubscriptionsShell } from "@/app/admin/subscriptions/shell";
import { requireAdminPage } from "@/app/admin/guard";
import { canAccessModule, hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { listFeatureOverrides, OVERRIDE_FEATURE_KEYS, type FeatureOverrideRow } from "@/lib/feature-overrides";
import { PLAN_FEATURE_META } from "@/lib/plan-presentation";

export const dynamic = "force-dynamic";
export const metadata = { title: "Feature overrides · Admin" };

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

const SCOPE_LABEL: Record<FeatureOverrideRow["scope"], string> = {
  account: "Account",
  country: "Country",
  plan: "Plan",
};

const input = "mt-1 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm";

export default async function FeatureOverridesPage({ searchParams }: Props) {
  const session = await requireAdminPage("plans");
  const query = await searchParams;
  const canEdit = hasPermission(session, "plans.edit");
  const [rows, plans] = await Promise.all([
    listFeatureOverrides().catch(() => null),
    prisma.entitlementPlan.findMany({ select: { code: true, name: true, audience: true }, orderBy: [{ audience: "asc" }, { sortOrder: "asc" }] }).catch(() => []),
  ]);
  const influencerKeys = OVERRIDE_FEATURE_KEYS.filter((key) => !key.startsWith("business."));
  const businessKeys = OVERRIDE_FEATURE_KEYS.filter((key) => key.startsWith("business."));

  return (
    <SubscriptionsShell active="overrides" showPlans showBilling={canAccessModule(session, "billing")}>
      {query.saved ? <p className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">Saved.</p> : null}
      {query.error ? <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">{query.error}</p> : null}
      <section className="mt-6 card-surface p-6">
        <h1 className="font-display text-2xl font-bold text-indigo">Feature overrides</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Change one plan feature for one account, one country or one plan without making a new plan: a trial, a partner deal or a support fix.
          An override replaces the plan&apos;s value for that feature. An account override beats a country override, which beats a plan
          override. Every change is recorded in the audit log.
        </p>

        {canEdit ? (
          <form action={actionCreateFeatureOverride} className="mt-6 grid gap-4 rounded-2xl border border-border p-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-sm">
              <span className="font-semibold text-indigo">Applies to</span>
              <select name="scope" className={input} defaultValue="account">
                <option value="account">One account (sign-in email)</option>
                <option value="country">One country (two-letter code)</option>
                <option value="plan">Everyone on one plan (plan code)</option>
              </select>
            </label>
            <label className="text-sm">
              <span className="font-semibold text-indigo">Email, country code or plan code</span>
              <input name="target" required maxLength={200} className={input} placeholder="name@example.com, NG or PLUS" />
            </label>
            <label className="text-sm">
              <span className="font-semibold text-indigo">Only on plan (optional)</span>
              <select name="planCode" className={input} defaultValue="">
                <option value="">Any plan</option>
                {plans.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.name} ({plan.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="font-semibold text-indigo">Feature</span>
              <select name="featureKey" required className={input} defaultValue="">
                <option value="" disabled>
                  Choose a feature
                </option>
                <optgroup label="Influencer plans">
                  {influencerKeys.map((key) => (
                    <option key={key} value={key}>
                      {PLAN_FEATURE_META[key]?.label ?? key}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Business plans">
                  {businessKeys.map((key) => (
                    <option key={key} value={key}>
                      {PLAN_FEATURE_META[key]?.label ?? key}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <label className="text-sm">
              <span className="font-semibold text-indigo">Value</span>
              <input name="value" required maxLength={20} className={input} placeholder="On, Off, a number, or an option such as full" />
            </label>
            <label className="text-sm">
              <span className="font-semibold text-indigo">Note (optional)</span>
              <input name="note" maxLength={300} className={input} placeholder="Why, and until when" />
            </label>
            <div className="sm:col-span-2 lg:col-span-3">
              <button type="submit" className="btn-primary !py-2 text-sm">
                Add override
              </button>
            </div>
          </form>
        ) : (
          <p className="mt-4 text-sm text-muted">You can view overrides. Editing needs the Edit plan limits permission.</p>
        )}

        {rows === null ? (
          <p className="mt-6 text-sm text-amber-900">Overrides could not be loaded. Refresh to try again.</p>
        ) : rows.length === 0 ? (
          <p className="mt-6 text-sm text-muted">No overrides yet. Every account gets exactly what its plan says.</p>
        ) : (
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="py-2 pr-3">Applies to</th>
                  <th className="py-2 pr-3">Feature</th>
                  <th className="py-2 pr-3">Value</th>
                  <th className="py-2 pr-3">Note</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-border align-top">
                    <td className="py-3 pr-3">
                      <span className="text-xs font-semibold text-muted">{SCOPE_LABEL[row.scope]}</span>
                      <span className="block break-all font-semibold text-indigo">{row.target}</span>
                    </td>
                    <td className="py-3 pr-3">{row.featureLabel}</td>
                    <td className="py-3 pr-3 font-semibold">{row.value}</td>
                    <td className="py-3 pr-3 text-muted">{row.note || "—"}</td>
                    <td className="py-3 pr-3">{row.active ? "Active" : "Paused"}</td>
                    <td className="py-3">
                      {canEdit ? (
                        <div className="flex gap-2">
                          <form action={actionChangeFeatureOverride}>
                            <input type="hidden" name="id" value={row.id} />
                            <input type="hidden" name="action" value={row.active ? "pause" : "resume"} />
                            <button type="submit" className="btn-secondary !px-3 !py-1 text-xs">
                              {row.active ? "Pause" : "Resume"}
                            </button>
                          </form>
                          <form action={actionChangeFeatureOverride}>
                            <input type="hidden" name="id" value={row.id} />
                            <input type="hidden" name="action" value="delete" />
                            <button type="submit" className="btn-secondary !px-3 !py-1 text-xs">
                              Delete
                            </button>
                          </form>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </SubscriptionsShell>
  );
}
