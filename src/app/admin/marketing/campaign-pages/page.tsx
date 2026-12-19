import Link from "next/link";
import { actionMarkCampaignCreditRefunded, actionSaveCampaignMessages, actionSaveCampaignPlan, actionSaveCampaignSettings } from "@/app/admin/marketing/campaign-pages/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { CAMPAIGN_SETTING_LIMITS, centsToDollarsInput, effectiveCampaignPlan } from "@/lib/campaign-pages/rules";
import { getCampaignPageMessages, getCampaignPageSettings, listCampaignPlanRows } from "@/lib/campaign-pages/settings";
import { CAMPAIGN_MESSAGE_DEFAULTS, CAMPAIGN_MESSAGE_KEYS, CAMPAIGN_MESSAGE_SPECS, renderCampaignMessage } from "@/lib/campaign-pages/messages";
import { recentCampaignCredits } from "@/lib/campaign-pages/purchase";
import { reviewQueueCounts } from "@/lib/campaign-pages/review";
import { centsLabel } from "@/lib/plan-presentation";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Campaign pages" };

const field = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm font-normal text-indigo";
const cellInput = "w-20 rounded-lg border border-border px-2 py-1 text-right text-sm text-indigo";

type Params = { saved?: string; error?: string };

export default async function AdminCampaignPagesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const session = await requireAdminPage("campaign_pages");
  const canManage = hasPermission(session, "campaign_pages.manage");
  // What each plan includes is plan pricing, so it follows Plans & features.
  const canEditPlans = hasPermission(session, "plans.edit");
  // Marking a bought page refunded is a billing record.
  const canRefund = hasPermission(session, "billing.edit");
  const params = await searchParams;
  const [settings, messages, plans, credits, queue] = await Promise.all([
    getCampaignPageSettings(),
    getCampaignPageMessages(),
    listCampaignPlanRows().catch(() => []),
    recentCampaignCredits().catch(() => []),
    reviewQueueCounts().catch(() => ({ waiting: 0, overdue: 0 })),
  ]);
  const groups = [
    { audience: "creator" as const, title: "Influencer plans", rows: plans.filter((row) => row.audience === "creator") },
    { audience: "business" as const, title: "Business plans", rows: plans.filter((row) => row.audience === "business") },
  ];

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Campaign pages</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Influencers and Business workspaces build public campaign pages, draft them with AI, share tracked links and see
          what works. These settings apply to every account, including the one extra page price. Page limits and AI
          allowances are set per plan below and are also shown in <Link href="/admin/plans" className="text-violet underline">Edit Plan</Link>.
        </p>
      </div>
      {queue.waiting ? (
        <p className={`rounded-lg border px-4 py-2 text-sm font-semibold ${queue.overdue ? "border-amber-300 bg-amber-50 text-amber-900" : "border-border bg-white text-indigo"}`}>
          {queue.waiting} page{queue.waiting === 1 ? "" : "s"} waiting for review
          {queue.overdue ? `, ${queue.overdue} past the ${settings.reviewTargetMinutes}-minute target` : ""}.{" "}
          <Link href="/admin/marketing/campaign-pages/list?filter=review" className="text-violet underline">
            Review them
          </Link>
        </p>
      ) : null}
      {params.saved ? <p className="text-sm font-semibold text-emerald-700">Saved.</p> : null}
      {params.error ? <p className="text-sm font-semibold text-amber-800">{params.error}</p> : null}

      <form action={actionSaveCampaignSettings} className="space-y-6">
        <section className={`card-surface p-5 ${settings.enabled ? "ring-1 ring-emerald-300" : "ring-1 ring-amber-200"}`}>
          <h2 className="font-display text-lg font-bold text-indigo">Master switch</h2>
          <label className="mt-3 flex items-start gap-3 text-sm text-indigo">
            <input type="checkbox" name="enabled" value="1" defaultChecked={settings.enabled} disabled={!canManage} className="mt-1" />
            <span>
              <span className="font-semibold">Campaign Pages on for all accounts</span>
              <span className="mt-0.5 block text-muted">
                Off hides Campaign Pages from every account and from Pricing, refuses every create, AI, publish and purchase
                action, and shows &quot;This page is unavailable&quot; on public page links. No data is deleted. Pages whose dates
                are still open come back when it is turned on again.
              </span>
            </span>
          </label>
          <p className={`mt-3 inline-block rounded-full px-3 py-1 text-xs font-semibold ${settings.enabled ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
            {settings.enabled ? "On for all accounts" : "Off for all accounts"}
          </p>
        </section>

        <section className="card-surface p-5">
          <h2 className="font-display text-lg font-bold text-indigo">Review before pages go public</h2>
          <p className="mt-1 text-sm text-muted">
            Every page, image and button link is reviewed after the owner submits it. Nothing is public until it is approved.
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <fieldset className="text-sm text-indigo">
              <legend className="font-semibold">Approval</legend>
              <label className="mt-2 flex items-start gap-2">
                <input type="radio" name="approvalMode" value="ai" defaultChecked={settings.approvalMode === "ai"} disabled={!canManage} className="mt-1" />
                <span>
                  AI approval
                  <span className="block text-xs text-muted">AI approves or rejects. Pages it is unsure about go to the manual queue.</span>
                </span>
              </label>
              <label className="mt-2 flex items-start gap-2">
                <input type="radio" name="approvalMode" value="manual" defaultChecked={settings.approvalMode === "manual"} disabled={!canManage} className="mt-1" />
                <span>
                  Manual approval
                  <span className="block text-xs text-muted">Every page waits for an admin. AI still checks it and shows its findings.</span>
                </span>
              </label>
            </fieldset>
            <label className="text-sm font-semibold text-indigo">
              {CAMPAIGN_SETTING_LIMITS.reviewTargetMinutes.label}
              <input
                type="number"
                name="reviewTargetMinutes"
                min={CAMPAIGN_SETTING_LIMITS.reviewTargetMinutes.min}
                max={CAMPAIGN_SETTING_LIMITS.reviewTargetMinutes.max}
                defaultValue={settings.reviewTargetMinutes}
                disabled={!canManage}
                className={field}
              />
              <span className="mt-1 block text-xs font-normal text-muted">
                Owners see &quot;Usually reviewed within {settings.reviewTargetMinutes} minutes&quot;. A page the AI can&apos;t decide by then
                moves to the manual queue and waits for an admin in the Campaign page list; it is never approved without a check.
              </span>
            </label>
          </div>
        </section>

        <section className="card-surface p-5">
          <h2 className="font-display text-lg font-bold text-indigo">Extra pages and images</h2>
          <p className="mt-1 text-sm text-muted">
            An account at its plan limit can buy one more page, at the same price on every plan that includes Campaign Pages.
            Each extra page covers one run and brings its own AI uses.
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-sm font-semibold text-indigo">
              Extra page price (USD)
              <input
                name="extraPrice"
                inputMode="decimal"
                defaultValue={centsToDollarsInput(settings.extraPriceCents)}
                placeholder="Not for sale"
                disabled={!canManage}
                className={field}
              />
              <span className="mt-1 block text-xs font-normal text-muted">
                One price for all plans. Leave blank to stop selling extra pages. Price above AI cost: one AI image is about $0.05.
              </span>
            </label>
            {(["extraMaxRunDays", "extraAiCopy", "extraAiImages", "imageRetentionDays"] as const).map((key) => (
              <label key={key} className="text-sm font-semibold text-indigo">
                {CAMPAIGN_SETTING_LIMITS[key].label}
                <input
                  type="number"
                  name={key}
                  min={CAMPAIGN_SETTING_LIMITS[key].min}
                  max={CAMPAIGN_SETTING_LIMITS[key].max}
                  defaultValue={settings[key]}
                  disabled={!canManage}
                  className={field}
                />
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">
            AI images an owner didn&apos;t choose are deleted as soon as the page is sent for review. Other unused images
            (uploads, pages never sent) are deleted after {settings.imageRetentionDays} days. Each deleted image keeps a small
            compressed copy for the audit log.
          </p>
        </section>

        <section className="card-surface p-5">
          <h2 className="font-display text-lg font-bold text-indigo">Blocked button links</h2>
          <p className="mt-1 text-sm text-muted">
            A page&apos;s button may link to any https site except these hosts and their subdomains. One per line.
          </p>
          <textarea
            name="blockedHosts"
            rows={4}
            defaultValue={settings.blockedHosts.join("\n")}
            disabled={!canManage}
            placeholder={"bad-site.example\nscam.example"}
            className={`${field} font-mono`}
          />
        </section>

        {canManage ? <button type="submit" className="btn-primary">Save settings</button> : null}
      </form>

      <form id="wording" action={actionSaveCampaignMessages} className="card-surface space-y-4 p-5">
        <div>
          <h2 className="font-display text-lg font-bold text-indigo">Wording members see</h2>
          <p className="mt-1 text-sm text-muted">
            Every Campaign Pages message that shows a number set here or on a plan. The numbers always come from the live
            settings; you choose the sentence. Placeholders: <code>{"{price}"}</code> is replaced by its value.{" "}
            <code>{"{drafts|# AI draft|# AI drafts}"}</code> uses the first form for 1 and the second otherwise, with # as the
            number. Text in <code>[square brackets]</code> is left out when a number in it is 0. Leave a field blank to go back
            to the default wording.
          </p>
          {params.saved === "wording" ? <p className="mt-2 text-sm font-semibold text-emerald-700">Wording saved.</p> : null}
        </div>
        {CAMPAIGN_MESSAGE_KEYS.map((key) => {
          const spec = CAMPAIGN_MESSAGE_SPECS[key];
          const sample = {
            used: 4,
            max: 4,
            credits: 2,
            price: settings.extraPriceCents ? centsLabel(settings.extraPriceCents) : "$1",
            days: key === "imageRetention" ? settings.imageRetentionDays : settings.extraMaxRunDays,
            drafts: settings.extraAiCopy,
            images: settings.extraAiImages,
            minutes: settings.reviewTargetMinutes,
          };
          const long = spec.max > 200;
          return (
            <label key={key} className="block text-sm font-semibold text-indigo">
              {spec.label}
              <span className="ml-2 text-xs font-normal text-muted">
                {spec.where}
                {spec.placeholders.length ? ` · ${spec.placeholders.map((p) => `{${p}}`).join(" ")}` : ""}
              </span>
              {long ? (
                <textarea name={`msg_${key}`} rows={3} maxLength={spec.max} defaultValue={messages[key]} placeholder={CAMPAIGN_MESSAGE_DEFAULTS[key]} disabled={!canManage} className={field} />
              ) : (
                <input name={`msg_${key}`} maxLength={spec.max} defaultValue={messages[key]} placeholder={CAMPAIGN_MESSAGE_DEFAULTS[key]} disabled={!canManage} className={field} />
              )}
              <span className="mt-1 block text-xs font-normal text-muted">Shows now as: {renderCampaignMessage(messages[key], sample)}</span>
            </label>
          );
        })}
        {canManage ? <button type="submit" className="btn-primary">Save wording</button> : null}
      </form>

      <section id="plans" className="card-surface p-5">
        <h2 className="font-display text-lg font-bold text-indigo">Plans and prices</h2>
        <p className="mt-1 text-sm text-muted">
          A plan offers Campaign Pages when it is ticked and its page limit is 1 or more. AI counts of 0 turn that AI off for the
          plan. The extra page price is set once above for every plan. Pricing and Billing show these values while the master
          switch is on.
        </p>
        {groups.map((group) => (
          <div key={group.audience} className="mt-5">
            <h3 className="text-sm font-bold uppercase tracking-wide text-muted">{group.title}</h3>
            {group.rows.length === 0 ? (
              <p className="mt-2 text-sm text-muted">No plans for this audience.</p>
            ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-[11px] uppercase tracking-wide text-muted">
                    <tr>
                      <th className="py-2 pr-3 font-semibold">Plan</th>
                      <th className="py-2 pr-3 font-semibold">On</th>
                      <th className="py-2 pr-3 text-right font-semibold">Pages live or scheduled</th>
                      <th className="py-2 pr-3 text-right font-semibold">AI drafts a month</th>
                      <th className="py-2 pr-3 text-right font-semibold">AI images a month</th>
                      <th className="py-2 pr-3 font-semibold">Members see</th>
                      <th className="py-2 font-semibold" />
                    </tr>
                  </thead>
                  <tbody>
                    {group.rows.map((row) => {
                      const effective = effectiveCampaignPlan(row.values, settings.extraPriceCents);
                      const formId = `plan-${row.code}`;
                      return (
                        <tr key={row.code} className="border-t border-[#EEF2FF] align-middle">
                          <td className="py-2 pr-3">
                            <p className="font-semibold text-indigo">{row.name}</p>
                            <p className="text-xs text-muted">
                              {row.code}
                              {row.active ? "" : " · inactive"}
                              {row.publicListing ? "" : " · not listed"}
                            </p>
                            <form id={formId} action={actionSaveCampaignPlan}>
                              <input type="hidden" name="planCode" value={row.code} />
                              <input type="hidden" name="audience" value={row.audience} />
                            </form>
                          </td>
                          <td className="py-2 pr-3">
                            <input form={formId} type="checkbox" name="enabled" value="1" defaultChecked={row.values.enabled} disabled={!canEditPlans} aria-label={`Campaign Pages on for ${row.name}`} />
                          </td>
                          <td className="py-2 pr-3 text-right">
                            <input form={formId} name="max" inputMode="numeric" defaultValue={row.values.max} disabled={!canEditPlans} className={cellInput} aria-label={`Page limit for ${row.name}`} />
                          </td>
                          <td className="py-2 pr-3 text-right">
                            <input form={formId} name="aiCopy" inputMode="numeric" defaultValue={row.values.aiCopy} disabled={!canEditPlans} className={cellInput} aria-label={`AI drafts for ${row.name}`} />
                          </td>
                          <td className="py-2 pr-3 text-right">
                            <input form={formId} name="aiImages" inputMode="numeric" defaultValue={row.values.aiImages} disabled={!canEditPlans} className={cellInput} aria-label={`AI images for ${row.name}`} />
                          </td>
                          <td className="py-2 pr-3 text-xs text-muted">
                            {effective.available ? (
                              <>
                                {effective.max} live or scheduled
                                {effective.aiCopy || effective.aiImages ? ` · AI ${effective.aiCopy} drafts, ${effective.aiImages} images` : " · no AI"}
                                {effective.extraPriceCents ? ` · extra ${centsLabel(effective.extraPriceCents)}` : ""}
                              </>
                            ) : (
                              "Not included"
                            )}
                          </td>
                          <td className="py-2">
                            {canEditPlans ? (
                              <button form={formId} type="submit" className="btn-secondary !py-1 text-xs">
                                Save
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}
      </section>

      <section id="purchases" className="card-surface p-5">
        <h2 className="font-display text-lg font-bold text-indigo">Extra pages bought</h2>
        <p className="mt-1 text-sm text-muted">
          Each payment adds one extra page to the account. A page turned down in review gives it back to use again. To refund, refund the payment in the gateway that took it, then mark the unused page refunded here.
        </p>
        {credits.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No extra pages bought yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs uppercase text-muted">
                <tr>
                  <th className="py-2 pr-3">Bought</th>
                  <th className="py-2 pr-3">Account</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3" />
                </tr>
              </thead>
              <tbody>
                {credits.map((credit) => (
                  <tr key={credit.id} className="border-t border-border">
                    <td className="py-2 pr-3">{credit.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</td>
                    <td className="py-2 pr-3">{credit.workspace?.name ?? credit.creatorUser?.name ?? credit.creatorUser?.email ?? credit.ownerKey}</td>
                    <td className="py-2 pr-3">{centsLabel(credit.amountCents)} {credit.currency.toUpperCase()}</td>
                    <td className="py-2 pr-3">{{ available: "Ready to use", held: "On a page in review or scheduled", spent: "Used", refunded: "Refunded" }[credit.status] ?? credit.status}</td>
                    <td className="py-2 pr-3 text-right">
                      {canRefund && credit.status === "available" ? (
                        <form action={actionMarkCampaignCreditRefunded}>
                          <input type="hidden" name="creditId" value={credit.id} />
                          <button className="rounded-lg border border-border px-3 py-1 text-xs font-semibold text-indigo hover:bg-surface">Mark refunded</button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
