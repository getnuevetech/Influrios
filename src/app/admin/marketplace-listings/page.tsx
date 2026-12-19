import { CollabRulesForm } from "@/app/admin/collaboration-ops/collab-rules";
import Link from "next/link";
import { formatListingBudget } from "@/lib/marketplace-listings";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";
import {
  actionSaveBusinessRequest,
  actionSaveCreatorOpportunity,
} from "@/app/admin/marketplace-listings/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import {
  isLaunchSampleBusinessRequest,
  isLaunchSampleCreatorOpportunity,
  listAdminBusinessRequests,
  listAdminCreatorOpportunities,
} from "@/lib/marketplace-listings";
import { AdminCollapse } from "@/components/admin-collapse";
import { getDirectory } from "@/lib/directory";

export const dynamic = "force-dynamic";
export const metadata = { title: "Opportunity board · Admin" };

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

const inputClass = "mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal text-sm";

export default async function AdminMarketplaceListingsPage({ searchParams }: Props) {
  const session = await requireAdminPage("listings");
  const canEdit = hasPermission(session, "listings.edit");
  const params = await searchParams;
  const [requests, opportunities, directory] = await Promise.all([
    listAdminBusinessRequests(),
    listAdminCreatorOpportunities(),
    getDirectory().catch(() => null),
  ]);
  const creators = directory?.creators ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div>
        <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
          ← Admin
        </Link>
        <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Opportunity board</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted">
          The public opportunity board: business requests and influencer opportunities that a business or an admin stored. Publish, change or hide them here.
          The launch sample brands are not created. A leftover sample stays off the public page.
          Saving it requires a real brand or influencer and a summary that no longer match the sample.
        </p>
      </div>

      {params.saved ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          Saved {params.saved}.
        </p>
      ) : null}
      {params.error ? (
        <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{params.error}</p>
      ) : null}

      <section className="space-y-4">
        <h2 className="font-display text-xl font-bold text-indigo">Business requests</h2>
        {requests.map((row) => (
          <AdminCollapse
            key={row.id}
            title={row.brand || "Business request"}
            subtitle={`${row.status} · ${row.category || "no category"} · ${formatListingBudget(row.budget) || "no budget"}`}
          >
          <form
            action={actionSaveBusinessRequest}
            className="grid gap-3 sm:grid-cols-2"
          >
            <input type="hidden" name="id" value={row.id} />
            {isLaunchSampleBusinessRequest(row) ? (
              <p className="text-xs text-amber-800 sm:col-span-2">
                This row is a retired sample. Replace the brand and summary before saving. The public page omits it.
              </p>
            ) : null}
            <Field label="Brand" name="brand" defaultValue={row.brand} disabled={!canEdit} />
            <CategoryField defaultValue={row.category} disabled={!canEdit} />
            <Field label="Budget (USD)" name="budget" defaultValue={row.budget} disabled={!canEdit} />
            <Field label="Location" name="location" defaultValue={row.location} disabled={!canEdit} />
            <Field
              label="Tags (comma-separated)"
              name="tags"
              defaultValue={row.tags.join(", ")}
              disabled={!canEdit}
              className="sm:col-span-2"
            />
            <label className="block text-xs font-semibold text-muted sm:col-span-2">
              Summary
              <textarea
                name="summary"
                rows={2}
                defaultValue={row.summary}
                disabled={!canEdit}
                className={inputClass}
              />
            </label>
            <Field
              label="Looking for"
              name="lookingFor"
              defaultValue={row.lookingFor}
              disabled={!canEdit}
              className="sm:col-span-2"
            />
            <Field label="Logo URL" name="logoUrl" defaultValue={row.logoUrl ?? ""} disabled={!canEdit} />
            <Field label="Image URL" name="imageUrl" defaultValue={row.imageUrl ?? ""} disabled={!canEdit} />
            <label className="block text-xs font-semibold text-muted">
              Status
              <select name="status" defaultValue={row.status} disabled={!canEdit} className={inputClass}>
                <option value="published">Published</option>
                <option value="draft">Draft</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <Field
              label="Sort order"
              name="sortOrder"
              type="number"
              defaultValue={String(row.sortOrder)}
              disabled={!canEdit}
            />
            <Field
              label="Workspace id (hub ownership; blank = catalog)"
              name="workspaceId"
              defaultValue={row.workspaceId ?? ""}
              disabled={!canEdit}
              className="sm:col-span-2"
            />
            {canEdit ? (
              <button type="submit" className="btn-primary sm:col-span-2 !py-2 text-sm">
                Save request
              </button>
            ) : null}
          </form>
          </AdminCollapse>
        ))}

        {canEdit ? (
          <AdminCollapse title="Add business request" subtitle="New listing">
          <form
            action={actionSaveBusinessRequest}
            className="grid gap-3 sm:grid-cols-2"
          >
            <Field label="Brand" name="brand" disabled={!canEdit} />
            <CategoryField disabled={!canEdit} />
            <Field label="Budget (USD)" name="budget" disabled={!canEdit} />
            <Field label="Location" name="location" disabled={!canEdit} />
            <Field label="Tags (comma-separated)" name="tags" className="sm:col-span-2" disabled={!canEdit} />
            <label className="block text-xs font-semibold text-muted sm:col-span-2">
              Summary
              <textarea name="summary" rows={2} disabled={!canEdit} className={inputClass} />
            </label>
            <Field label="Looking for" name="lookingFor" className="sm:col-span-2" disabled={!canEdit} />
            <Field label="Logo URL" name="logoUrl" disabled={!canEdit} />
            <Field label="Image URL" name="imageUrl" disabled={!canEdit} />
            <label className="block text-xs font-semibold text-muted">
              Status
              <select name="status" defaultValue="published" disabled={!canEdit} className={inputClass}>
                <option value="published">Published</option>
                <option value="draft">Draft</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <Field label="Sort order" name="sortOrder" type="number" defaultValue="99" disabled={!canEdit} />
            <Field
              label="Workspace id (hub ownership; blank = catalog)"
              name="workspaceId"
              defaultValue=""
              disabled={!canEdit}
              className="sm:col-span-2"
            />
            <button type="submit" className="btn-primary sm:col-span-2 !py-2 text-sm">
              Create request
            </button>
          </form>
          </AdminCollapse>
        ) : null}
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-xl font-bold text-indigo">Influencer opportunities</h2>
        {opportunities.map((row) => (
          <AdminCollapse
            key={row.id}
            title={row.lookingFor || row.creatorSlug || "Opportunity"}
            subtitle={`${row.status} · ${row.creatorSlug}`}
          >
          <form
            action={actionSaveCreatorOpportunity}
            className="grid gap-3 sm:grid-cols-2"
          >
            <input type="hidden" name="id" value={row.id} />
            {isLaunchSampleCreatorOpportunity(row) ? (
              <p className="text-xs text-amber-800 sm:col-span-2">
                This row is a retired sample. Replace the influencer and summary before saving. The public page omits it.
              </p>
            ) : null}
            <label className="block text-xs font-semibold text-muted">
              Influencer
              <select name="creatorSlug" defaultValue={row.creatorSlug} disabled={!canEdit} className={inputClass}>
                {creators.map((creator) => (
                  <option key={creator.slug} value={creator.slug}>
                    {creator.displayName}
                  </option>
                ))}
              </select>
            </label>
            <Field label="Looking for" name="lookingFor" defaultValue={row.lookingFor} disabled={!canEdit} />
            <label className="block text-xs font-semibold text-muted sm:col-span-2">
              Summary
              <textarea
                name="summary"
                rows={2}
                defaultValue={row.summary}
                disabled={!canEdit}
                className={inputClass}
              />
            </label>
            <Field label="Purpose" name="purpose" defaultValue={row.purpose ?? ""} disabled={!canEdit} />
            <Field label="Location" name="location" defaultValue={row.location ?? ""} disabled={!canEdit} />
            <label className="block text-xs font-semibold text-muted">
              Status
              <select name="status" defaultValue={row.status} disabled={!canEdit} className={inputClass}>
                <option value="published">Published</option>
                <option value="draft">Draft</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <Field
              label="Sort order"
              name="sortOrder"
              type="number"
              defaultValue={String(row.sortOrder)}
              disabled={!canEdit}
            />
            {canEdit ? (
              <button type="submit" className="btn-primary sm:col-span-2 !py-2 text-sm">
                Save opportunity
              </button>
            ) : null}
          </form>
          </AdminCollapse>
        ))}

        {canEdit ? (
          <AdminCollapse title="Add influencer opportunity" subtitle="New listing">
          <form
            action={actionSaveCreatorOpportunity}
            className="grid gap-3 sm:grid-cols-2"
          >
            <label className="block text-xs font-semibold text-muted">
              Influencer
              <select name="creatorSlug" disabled={!canEdit} className={inputClass} defaultValue="">
                <option value="">—</option>
                {creators.map((creator) => (
                  <option key={creator.slug} value={creator.slug}>
                    {creator.displayName}
                  </option>
                ))}
              </select>
            </label>
            <Field label="Looking for" name="lookingFor" disabled={!canEdit} />
            <label className="block text-xs font-semibold text-muted sm:col-span-2">
              Summary
              <textarea name="summary" rows={2} disabled={!canEdit} className={inputClass} />
            </label>
            <Field label="Purpose" name="purpose" disabled={!canEdit} />
            <Field label="Location" name="location" disabled={!canEdit} />
            <label className="block text-xs font-semibold text-muted">
              Status
              <select name="status" defaultValue="published" disabled={!canEdit} className={inputClass}>
                <option value="published">Published</option>
                <option value="draft">Draft</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <Field label="Sort order" name="sortOrder" type="number" defaultValue="99" disabled={!canEdit} />
            <button type="submit" className="btn-primary sm:col-span-2 !py-2 text-sm">
              Create opportunity
            </button>
          </form>
          </AdminCollapse>
        ) : null}
      </section>
      <CollabRulesForm part="expire" />
    </div>
  );
}

/** Category is a specialty, so listings line up with niches and Intelligence. */
function CategoryField({ defaultValue = "", disabled }: { defaultValue?: string; disabled?: boolean }) {
  const options = SPECIALTY_TAXONOMY.map((row) => ({ value: row.name, label: row.name }));
  const known = options.some((row) => row.value.toLowerCase() === defaultValue.trim().toLowerCase());
  return (
    <label className="block text-xs font-semibold text-muted">
      Category
      <select
        name="category"
        defaultValue={known ? options.find((row) => row.value.toLowerCase() === defaultValue.trim().toLowerCase())?.value : defaultValue}
        disabled={disabled}
        className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm text-indigo"
      >
        <option value="">Choose a specialty</option>
        {!known && defaultValue ? <option value={defaultValue}>{defaultValue} (not a specialty)</option> : null}
        {options.map((row) => (
          <option key={row.value} value={row.value}>
            {row.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Field({
  label,
  name,
  defaultValue = "",
  disabled,
  type = "text",
  className = "",
}: {
  label: string;
  name: string;
  defaultValue?: string;
  disabled?: boolean;
  type?: string;
  className?: string;
}) {
  return (
    <label className={`block text-xs font-semibold text-muted ${className}`}>
      {label}
      <input
        name={name}
        type={type}
        defaultValue={defaultValue}
        disabled={disabled}
        className={inputClass}
      />
    </label>
  );
}
