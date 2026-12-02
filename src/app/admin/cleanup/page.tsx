import Link from "next/link";
import { actionApplyCleanup } from "@/app/admin/cleanup/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { findCleanupCandidates, type CleanupItem } from "@/lib/test-data-cleanup";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin · Test data clean-up" };

type Props = { searchParams: Promise<{ done?: string }> };

function Group({ title, action, name, items }: { title: string; action: string; name: string; items: CleanupItem[] }) {
  return (
    <fieldset className="card-surface p-5">
      <legend className="sr-only">{title}</legend>
      <h2 className="font-display text-lg font-bold text-indigo">
        {title} <span className="text-sm font-semibold text-muted">({items.length})</span>
      </h2>
      <p className="mt-1 text-xs text-muted">{action}</p>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Nothing found.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {items.map((item) => (
            <li key={item.id}>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name={name} value={item.id} defaultChecked className="mt-1 accent-violet" />
                <span>
                  <span className="font-semibold text-indigo">{item.label}</span>
                  <span className="block text-xs text-muted">{item.detail}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

export default async function AdminCleanupPage({ searchParams }: Props) {
  const session = await requireAdminPage("accounts");
  const canApply = hasPermission(session, "accounts.edit");
  const params = await searchParams;
  const found = await findCleanupCandidates();
  const total = found.listings.length + found.accounts.length + found.shortLinks.length + found.optIns.length;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6">
      <div>
        <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
          ← Admin
        </Link>
        <h1 className="mt-2 font-display text-3xl font-bold text-indigo">Test data clean-up</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Records that look like tests or launch samples: names or titles with words such as test, e2e, sample or demo,
          and links or opt-ins for profiles that no longer exist. Nothing changes until you press the button, and only
          the ticked items. Nothing is deleted except sample opt-ins; listings are closed, accounts suspended and short
          links suspended, so each can be switched back.
        </p>
      </div>
      {params.done ? (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{params.done}.</p>
      ) : null}
      <form action={actionApplyCleanup} className="space-y-4">
        <Group title="Published listings" action="Close: the listing leaves the public collaboration page." name="listing" items={found.listings} />
        <Group title="Accounts" action="Check each name before suspending; untick any real account." name="account" items={found.accounts} />
        <Group title="Sample short links" action="Suspend: the link stops redirecting." name="shortLink" items={found.shortLinks} />
        <Group title="Sample managed-matching opt-ins" action="Remove: these profiles are not in the directory." name="optIn" items={found.optIns} />
        {canApply && total > 0 ? (
          <button type="submit" className="btn-primary !py-2 text-sm">
            Clean up the ticked items
          </button>
        ) : null}
      </form>
      <section className="card-surface p-5">
        <h2 className="font-display text-lg font-bold text-indigo">
          Test agreements <span className="text-sm font-semibold text-muted">({found.deals.length})</span>
        </h2>
        <p className="mt-1 text-xs text-muted">
          Agreements carry signatures and may carry money, so they are not changed here. Open each one and void it
          there; a funded one needs its refund or cancellation first.
        </p>
        {found.deals.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Nothing found.</p>
        ) : (
          <ul className="mt-3 space-y-1 text-sm">
            {found.deals.map((deal) => (
              <li key={deal.id}>
                <Link href={`/admin/deals/${deal.id}`} className="font-semibold text-violet hover:underline">
                  {deal.label}
                </Link>{" "}
                <span className="text-xs text-muted">· {deal.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
