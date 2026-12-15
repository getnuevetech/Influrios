import Link from "next/link";
import { requireAdminPage } from "@/app/admin/guard";
import { actionDeleteMarketingAccount, actionDisableMarketingAccount } from "@/app/admin/marketing/actions";
import { hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { daysLeft } from "@/lib/marketing/lifecycle";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Temporary accounts" };

function day(value: Date | null) {
  return value ? value.toISOString().slice(0, 10) : "";
}

export default async function AdminMarketingAccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ stage?: string; q?: string; done?: string; error?: string }>;
}) {
  const session = await requireAdminPage("marketing");
  const canEdit = hasPermission(session, "marketing.accounts");
  const params = await searchParams;
  const stage = params.stage === "disabled" ? "disabled" : params.stage === "temporary" ? "temporary" : "";
  const q = (params.q ?? "").trim().toLowerCase();
  const rows = await prisma.marketingAccount
    .findMany({
      where: {
        ...(stage ? { stage } : {}),
        ...(q ? { OR: [{ email: { contains: q } }, { card: { name: { contains: q } } }] } : {}),
      },
      include: { card: true, emailSends: { select: { emailKey: true, status: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    })
    .catch(() => []);
  const now = new Date();
  return (
    <div className="max-w-6xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold text-indigo">Temporary accounts</h1>
        <p className="mt-1 text-sm text-muted">
          Cards saved on the marketing pages. Each account is taken offline at its end date and deleted for good after the recovery
          window. Finishing signup moves it to a member account and deletes it here.
        </p>
      </div>
      {params.done ? <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">Account {params.done}.</p> : null}
      {params.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{params.error}</p> : null}
      <form className="flex flex-wrap items-end gap-3 text-sm">
        <label>
          Search
          <input name="q" defaultValue={q} placeholder="Email or Card name" className="mt-1 block rounded-lg border border-border px-3 py-2" />
        </label>
        <label>
          Stage
          <select name="stage" defaultValue={stage} className="mt-1 block rounded-lg border border-border px-3 py-2">
            <option value="">All</option>
            <option value="temporary">Live</option>
            <option value="disabled">Offline</option>
          </select>
        </label>
        <button type="submit" className="btn-secondary">Filter</button>
      </form>
      <div className="card-surface overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="px-4 py-3">Card</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Stage</th>
              <th className="px-4 py-3">Ends</th>
              <th className="px-4 py-3">Deleted after</th>
              <th className="px-4 py-3">Emails sent</th>
              <th className="px-4 py-3">Signup opened</th>
              {canEdit ? <th className="px-4 py-3">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-border align-top">
                <td className="px-4 py-3">
                  {row.card ? (
                    <Link href={`/card-preview?name=${row.card.name}`} className="font-semibold text-violet underline">
                      {row.card.name}
                    </Link>
                  ) : (
                    "None"
                  )}
                  <div className="text-xs text-muted">{row.card?.displayName}</div>
                </td>
                <td className="px-4 py-3">{row.email}</td>
                <td className="px-4 py-3">{row.stage === "temporary" ? `Live, ${daysLeft(row.endsAt, now)} days left` : "Offline"}</td>
                <td className="px-4 py-3">{day(row.endsAt)}</td>
                <td className="px-4 py-3">{day(row.deleteAfter)}</td>
                <td className="px-4 py-3">{row.emailSends.filter((send) => send.status === "sent").length}</td>
                <td className="px-4 py-3">{day(row.finishStartedAt) || "No"}</td>
                {canEdit ? (
                  <td className="space-y-2 px-4 py-3">
                    {row.stage === "temporary" ? (
                      <form action={actionDisableMarketingAccount}>
                        <input type="hidden" name="id" value={row.id} />
                        <button type="submit" className="text-violet underline">Take offline</button>
                      </form>
                    ) : null}
                    <form action={actionDeleteMarketingAccount} className="flex gap-1">
                      <input type="hidden" name="id" value={row.id} />
                      <input name="confirm" placeholder="delete" aria-label="Type delete to confirm" className="w-16 rounded border border-border px-1" />
                      <button type="submit" className="text-red-700 underline">Delete</button>
                    </form>
                  </td>
                ) : null}
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-muted">No temporary accounts.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
