import { actionSaveFeaturedWording, actionSaveMarketingWording, actionSavePlanWording } from "@/app/admin/plans/wording/actions";
import { SubscriptionsShell } from "@/app/admin/subscriptions/shell";
import { requireAdminPage } from "@/app/admin/guard";
import { canAccessModule, hasPermission } from "@/lib/admin-auth";
import { WORDING_AREAS, WORDING_KEYS, WORDING_SAMPLE, WORDING_SPECS, type WordingArea } from "@/lib/wording/catalog";
import { renderWording } from "@/lib/wording/render";
import { getWording } from "@/lib/wording/store";

export const dynamic = "force-dynamic";
export const metadata = { title: "Wording · Admin" };

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

const field = "mt-1 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm font-normal text-indigo";

export default async function WordingPage({ searchParams }: Props) {
  const session = await requireAdminPage("plans");
  const query = await searchParams;
  const canEdit: Record<WordingArea, boolean> = {
    plans: hasPermission(session, "plans.edit"),
    limits: hasPermission(session, "plans.edit"),
    marketing: hasPermission(session, "marketing.edit"),
    featured: hasPermission(session, "cards.edit"),
    fees: hasPermission(session, "plans.edit"),
    availability: hasPermission(session, "marketing.edit"),
    pricing: hasPermission(session, "plans.edit"),
  };
  const wording = await getWording();
  const areas = Object.keys(WORDING_AREAS) as WordingArea[];

  return (
    <SubscriptionsShell active="wording" showPlans showBilling={canAccessModule(session, "billing")}>
      {query.error ? <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">{query.error}</p> : null}
      <section className="mt-6 card-surface p-6">
        <h1 className="font-display text-2xl font-bold text-indigo">Wording</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Every sentence members see that shows a number you set (plan limits, monthly allowances, days). The numbers always come from the
          live plan or setting; you choose the words. <code>{"{limit}"}</code> is replaced by its value.{" "}
          <code>{"{limit|# link|# links}"}</code> uses the first form for 1 and the second otherwise, with # as the number. Text in{" "}
          <code>[square brackets]</code> is left out when a number in it is 0. Leave a field blank to go back to the default. Campaign Pages
          wording is in Marketing &gt; Campaign pages. Every save is in the audit log.
        </p>
      </section>
      {areas.map((area) => {
        const keys = WORDING_KEYS.filter((key) => WORDING_SPECS[key].area === area);
        const editable = canEdit[area];
        return (
          <form key={area} id={area} action={area === "marketing" || area === "availability" ? actionSaveMarketingWording : area === "featured" ? actionSaveFeaturedWording : actionSavePlanWording} className="mt-6 card-surface space-y-4 p-6">
            <input type="hidden" name="area" value={area} />
            <div>
              <h2 className="font-display text-lg font-bold text-indigo">{WORDING_AREAS[area].title}</h2>
              <p className="mt-1 text-sm text-muted">{WORDING_AREAS[area].intro}</p>
              {query.saved === area ? <p className="mt-2 text-sm font-semibold text-emerald-700">Wording saved.</p> : null}
            </div>
            {keys.map((key) => {
              const spec = WORDING_SPECS[key];
              const long = spec.max > 300 || spec.default.length > 90;
              return (
                <label key={key} className="block text-sm font-semibold text-indigo">
                  {spec.label}
                  <span className="ml-2 text-xs font-normal text-muted">
                    {spec.where} · {spec.placeholders.map((p) => `{${p}}`).join(" ")}
                  </span>
                  {long ? (
                    <textarea name={key} rows={2} maxLength={spec.max} defaultValue={wording[key]} placeholder={spec.default} disabled={!editable} className={field} />
                  ) : (
                    <input name={key} maxLength={spec.max} defaultValue={wording[key]} placeholder={spec.default} disabled={!editable} className={field} />
                  )}
                  <span className="mt-1 block text-xs font-normal text-muted">Shows now as: {renderWording(wording[key], WORDING_SAMPLE)}</span>
                </label>
              );
            })}
            {editable ? <button type="submit" className="btn-primary">Save {WORDING_AREAS[area].title.toLowerCase()}</button> : null}
          </form>
        );
      })}
    </SubscriptionsShell>
  );
}
