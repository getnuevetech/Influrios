import Link from "next/link";
import {
  actionSaveMailSettings,
  actionSendMailTest,
} from "@/app/admin/mail/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { AdminCollapse } from "@/components/admin-collapse";
import { AdminSubmitButton } from "@/components/admin-submit-button";
import { hasPermission } from "@/lib/admin-auth";
import { listRecentMailTests, mailSettingsView } from "@/lib/mail";
import { MailTabs } from "@/app/admin/mail/mail-tabs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Email · Admin" };

type Props = {
  searchParams: Promise<{ saved?: string; sent?: string; removed?: string; error?: string; warn?: string }>;
};

export default async function AdminMailPage({ searchParams }: Props) {
  const session = await requireAdminPage("mail");
  const canEdit = hasPermission(session, "mail.edit");
  const params = await searchParams;
  const settings = await mailSettingsView().catch(() => null);
  const recentTests = await listRecentMailTests(5).catch(() => []);
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <MailTabs active="connection" />
      <p className="text-sm text-muted">
        The SMTP account every email is sent through, and a test send. Turn it off with Enabled below. Category switches and
        paused templates are on Health; the support address is on Support tickets.
      </p>

      {params.saved ? <p className="text-sm font-semibold text-emerald-700">Saved.</p> : null}
      {params.warn === "enabled" ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          Settings are saved, but <strong>Enabled</strong> is off. Check Enabled and save again before Send test will
          work.
        </p>
      ) : null}
      {params.sent === "started" ? (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          Test send started in the background. Refresh in a few seconds and check Recent test sends below (or{" "}
          <Link href="/admin/jobs" className="font-semibold underline">
            Jobs
          </Link>
          ).
        </p>
      ) : null}
      {params.sent && params.sent !== "started" ? (
        <p className="text-sm font-semibold text-emerald-700">Test send accepted.</p>
      ) : null}
      {params.removed ? <p className="text-sm font-semibold text-emerald-700">Template removed.</p> : null}
      {params.error ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-950">
          {params.error}
        </p>
      ) : null}

      <AdminCollapse
        title="SMTP settings"
        subtitle={settings?.ready ? `Ready (${settings.readySource})` : settings?.enabled ? "Enabled — not ready" : "Disabled"}
        defaultOpen
      >
        {!settings ? (
          <p className="text-sm text-amber-800">Mail settings are unavailable.</p>
        ) : (
          <form action={actionSaveMailSettings} className="space-y-3">
            {settings.ready ? (
              <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                SMTP is ready to send via the {settings.readySource === "env" ? "environment" : "admin"} settings.
              </p>
            ) : (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                {settings.readyError || "SMTP is not ready. Nothing will be sent until this is fixed."}
              </p>
            )}
            <label className="block text-sm">
              <span className="font-semibold text-indigo">Host</span>
              <input
                name="host"
                defaultValue={settings.host}
                placeholder="smtp.gmail.com"
                disabled={!canEdit}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2"
              />
              <span className="mt-1 block text-xs text-muted">
                Gmail / Google Workspace: use <code>smtp.gmail.com</code> (not smtp.google.com). Port 587 + App
                Password.
              </span>
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-indigo">Port</span>
              <input name="port" type="number" defaultValue={settings.port} disabled={!canEdit} className="mt-1 w-full rounded-xl border border-border px-3 py-2" />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-indigo">Username</span>
              <input
                name="username"
                defaultValue={settings.username}
                placeholder="you@gmail.com"
                disabled={!canEdit}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2"
              />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-indigo">From address</span>
              <input name="fromAddress" defaultValue={settings.fromAddress} disabled={!canEdit} className="mt-1 w-full rounded-xl border border-border px-3 py-2" />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-indigo">From name</span>
              <input
                name="fromName"
                defaultValue={settings.fromName}
                placeholder="Influrios"
                disabled={!canEdit}
                className="mt-1 w-full rounded-xl border border-border px-3 py-2"
              />
              <span className="mt-1 block text-xs text-muted">
                Shown beside the From address on catalog mail, including template tests and live catalog sends. Older plain-text mail keeps the address alone.
              </span>
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-indigo">Password</span>
              <input name="password" type="password" autoComplete="new-password" placeholder={settings.hasSecret ? "Saved. Leave blank to keep it." : "Not saved"} disabled={!canEdit} className="mt-1 w-full rounded-xl border border-border px-3 py-2" />
              <span className="mt-1 block text-xs text-muted">
                Gmail requires an App Password (Google Account → Security), not your normal login password.
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold text-indigo">
              <input name="enabled" type="checkbox" defaultChecked={settings.enabled} disabled={!canEdit} />
              Enabled (required for admin SMTP to send)
            </label>
            <label className="flex items-center gap-2 text-sm text-indigo">
              <input name="clearSecret" type="checkbox" disabled={!canEdit} />
              Remove the saved password
            </label>
            <p className="text-xs text-muted">
              {settings.envConfigured
                ? `Environment SMTP is also set (${settings.envHost}). That path sends when this row is off or incomplete.`
                : settings.enabled
                  ? "Mail is sent with the settings above."
                  : "Turn on Enabled with host, from address, and password (when a username is set), then save."}
            </p>
            {canEdit ? <AdminSubmitButton label="Save SMTP" pendingLabel="Saving…" /> : null}
          </form>
        )}
      </AdminCollapse>

      <AdminCollapse
        title="Test SMTP (claim invitation)"
        subtitle={settings?.ready ? "SMTP ready" : "SMTP not ready"}
        defaultOpen
      >
        <form action={actionSendMailTest} className="space-y-3">
          <p className="text-sm text-muted">
            Sends the claim invitation template to one address. Preview labels fill the name, expiry, and profile, and
            the link is this site. The message does not claim a profile. SMTP must show Ready above — if Enabled is off
            or the password is missing, the error after submit names the missing step.
          </p>
          {!settings?.ready ? (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              {settings?.readyError || "SMTP is not ready. Fix the settings above before sending a test."}
            </p>
          ) : null}
          <label className="block text-sm">
            <span className="font-semibold text-indigo">To</span>
            <input
              name="to"
              type="email"
              defaultValue={session.email}
              required
              readOnly={!canEdit}
              className="mt-1 w-full rounded-xl border border-border px-3 py-2"
            />
          </label>
          {canEdit ? (
            <AdminSubmitButton label="Send test" pendingLabel="Sending test…" />
          ) : (
            <p className="text-xs text-muted">You need mail.edit permission to send a test.</p>
          )}
        </form>
        {recentTests.length ? (
          <div className="mt-4 space-y-2 border-t border-[#E4EBFF] pt-4">
            <p className="text-sm font-semibold text-indigo">Recent test sends</p>
            <ul className="space-y-2">
              {recentTests.map((job) => (
                <li key={job.id} className="rounded-xl border border-[#E4EBFF] px-3 py-2 text-xs text-muted">
                  <span className="font-semibold text-indigo">{job.status}</span>
                  {job.to ? ` · ${job.to}` : ""}
                  {" · "}
                  {new Date(job.createdAt).toLocaleString()}
                  <span className="mt-1 block font-mono text-[11px] text-indigo">job {job.id}</span>
                  {job.smtpResponse ? (
                    <span className="mt-0.5 block font-mono text-[11px] text-emerald-800">SMTP {job.smtpResponse}</span>
                  ) : null}
                  {job.lastError ? <span className="mt-1 block text-amber-900">{job.lastError}</span> : null}
                </li>
              ))}
            </ul>
            <Link href="/admin/jobs" className="text-xs font-semibold text-violet hover:underline">
              Open jobs →
            </Link>
          </div>
        ) : null}
      </AdminCollapse>

    </div>
  );
}
