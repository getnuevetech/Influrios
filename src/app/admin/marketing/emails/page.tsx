import { requireAdminPage } from "@/app/admin/guard";
import { actionTestMarketingEmail } from "@/app/admin/marketing/actions";
import { hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { MARKETING_EMAILS } from "@/lib/marketing/emails";
import { REMINDER_SERIES } from "@/lib/marketing/lifecycle";
import { getIntakeSettings } from "@/lib/marketing/settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Marketing emails" };

const KIND_LABEL: Record<string, string> = {
  code: "Code",
  notice: "Account notice",
  nudge: "Signup reminder (can unsubscribe)",
  expiry: "Expiry notice (service)",
  recovery: "Recovery notice (service)",
};

export default async function AdminMarketingEmailsPage({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string }> }) {
  const session = await requireAdminPage("marketing");
  const canEdit = hasPermission(session, "marketing.edit");
  const params = await searchParams;
  const [settings, sends] = await Promise.all([
    getIntakeSettings(),
    prisma.marketingEmailSend.groupBy({ by: ["emailKey", "status"], _count: { _all: true } }).catch(() => []),
  ]);
  const count = (key: string, status: string) => sends.find((row) => row.emailKey === key && row.status === status)?._count._all ?? 0;
  const order = new Map(REMINDER_SERIES.map((step, index) => [step.key, index]));
  return (
    <div className="max-w-5xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Marketing emails</h1>
        <p className="mt-1 text-sm text-muted">
          Emails to temporary accounts. At most one a day; the series stops when the person finishes signup or already has a member
          account. Reminders are {settings.remindersPaused ? "paused" : "on"}
          {settings.reminderOfferCode ? `, with offer code ${settings.reminderOfferCode}` : ""}. Change this under Marketing settings.
        </p>
      </div>
      {params.sent ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Test sent to {session.email}.</p> : null}
      {params.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{params.error}</p> : null}
      <div className="card-surface overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Subject</th>
              <th className="px-4 py-3 text-right">Sent</th>
              <th className="px-4 py-3 text-right">Skipped</th>
              {canEdit ? <th className="px-4 py-3">Test</th> : null}
            </tr>
          </thead>
          <tbody>
            {[...MARKETING_EMAILS]
              .sort((a, b) => (order.get(a.key) ?? -1) - (order.get(b.key) ?? -1))
              .map((template) => (
                <tr key={template.key} className="border-t border-border">
                  <td className="px-4 py-3 font-semibold text-indigo">{template.label}</td>
                  <td className="px-4 py-3">{KIND_LABEL[template.kind]}</td>
                  <td className="px-4 py-3">{template.subject}</td>
                  <td className="px-4 py-3 text-right">{count(template.key, "sent")}</td>
                  <td className="px-4 py-3 text-right">{count(template.key, "skipped")}</td>
                  {canEdit ? (
                    <td className="px-4 py-3">
                      <form action={actionTestMarketingEmail}>
                        <input type="hidden" name="key" value={template.key} />
                        <button type="submit" className="text-violet underline">Send me a test</button>
                      </form>
                    </td>
                  ) : null}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
