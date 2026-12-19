import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { actionSaveMarketingSettings } from "@/app/admin/marketing/actions";
import { hasPermission } from "@/lib/admin-auth";
import { INTAKE_SETTING_KEYS, INTAKE_SETTINGS_LIMITS, getIntakeSettings } from "@/lib/marketing/settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Marketing settings" };

const input = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";

export default async function AdminMarketingSettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const session = await requireAdminPage("marketing");
  const canEdit = hasPermission(session, "marketing.edit");
  const params = await searchParams;
  const settings = await getIntakeSettings();
  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Marketing settings</h1>
        <p className="mt-1 text-sm text-muted">
          Every change is written to the audit log. A new length applies to temporary accounts that start after the change; running
          accounts keep the dates they were given.
          {settings.updatedAt ? ` Last saved ${settings.updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC by ${settings.updatedBy || "unknown"}.` : ""}
        </p>
      </div>
      {params.saved ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Saved.</p> : null}
      {params.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{params.error}</p> : null}
      <form action={actionSaveMarketingSettings} className="card-surface space-y-5 p-5">
        <fieldset disabled={!canEdit} className="space-y-5">
          <div className="space-y-2">
            <h2 className="font-semibold text-indigo">Pages</h2>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="cardIntakeEnabled" defaultChecked={settings.cardIntakeEnabled} />
              Card page (/get-your-card) is on
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="influencerIntakeEnabled" defaultChecked={settings.influencerIntakeEnabled} />
              Influencer collaboration page (/collab-ideas) is on
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="businessIntakeEnabled" defaultChecked={settings.businessIntakeEnabled} />
              Business campaign brief page (/campaign-brief) is on
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="globalIntakeEnabled" defaultChecked={settings.globalIntakeEnabled} />
              Global collaboration page (/global-collab) is on
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="socialConnectEnabled" defaultChecked={settings.socialConnectEnabled} />
              Card page: &ldquo;Connect Instagram, TikTok or YouTube&rdquo; (register {"/api/marketing-social/callback"} in each provider console first)
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="cardAiIdeasEnabled" defaultChecked={settings.cardAiIdeasEnabled} />
              Card page: AI writes the collaboration idea (main AI pipeline, counts toward AI runs per day)
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="businessReviewEnabled" defaultChecked={settings.businessReviewEnabled} />
              Businesses can request introductions (reviewed in Marketing › Business page)
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="demoAccountsEnabled" defaultChecked={settings.demoAccountsEnabled} />
              Use the demo accounts managed in Marketing › Demo accounts (when off or empty, the built-in demo set is used)
            </label>
          </div>
          <div className="space-y-3">
            <h2 className="font-semibold text-indigo">Retention and AI limits</h2>
            <p className="text-xs text-muted">
              The AI model and how long its answers can be are set per route on{" "}
              <Link href="/admin/ai" className="font-semibold text-violet hover:underline">
                AI pipelines
              </Link>
              .
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {INTAKE_SETTING_KEYS.map((key) => (
                <label key={key} className="block text-sm font-semibold text-indigo">
                  {INTAKE_SETTINGS_LIMITS[key].label}
                  <input name={key} type="number" defaultValue={settings[key]} min={INTAKE_SETTINGS_LIMITS[key].min} max={INTAKE_SETTINGS_LIMITS[key].max} className={input} />
                  <span className="text-xs font-normal text-muted">
                    {INTAKE_SETTINGS_LIMITS[key].min} to {INTAKE_SETTINGS_LIMITS[key].max}
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <h2 className="font-semibold text-indigo">Reminder emails</h2>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input type="checkbox" name="remindersPaused" defaultChecked={settings.remindersPaused} />
              Pause all temporary account emails
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Offer code in signup reminders
              <input name="reminderOfferCode" defaultValue={settings.reminderOfferCode} placeholder="Blank shows no offer" className={input} />
              <span className="text-xs font-normal text-muted">An existing discount code. It is shown in the email; checkout applies it as usual.</span>
            </label>
          </div>
          {canEdit ? <button type="submit" className="btn-primary">Save settings</button> : null}
        </fieldset>
      </form>
    </div>
  );
}
