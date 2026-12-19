import Link from "next/link";
import {
  actionPublishLegalVersion,
  actionSaveCountryLegal,
  actionSaveSocialAgreement,
  actionSetLegalStatus,
  actionSetReacceptance,
} from "@/app/admin/legal/actions";
import { AdminCollapse } from "@/components/admin-collapse";
import { COUNTRIES, countryByCode } from "@/lib/countries";
import { countryLegalHistory, countryLegalMap, legalHoldReason, LEGAL_REVIEW_STATUSES, LEGAL_STATUS_LABELS } from "@/lib/country-legal";
import { LEGAL_CATALOG } from "@/lib/legal-catalog";
import { getSocialPolicy } from "@/lib/social-connect";
import { requireAdminPage } from "@/app/admin/guard";
import { hasPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { ensureLegalCatalog } from "@/lib/legal";

export const dynamic = "force-dynamic";
export const metadata = { title: "Legal · Admin" };

type Props = { searchParams: Promise<{ saved?: string; error?: string; tab?: string; country?: string }> };

const ROLE_SCOPES = [
  ["all", "Everyone with an account"],
  ["public", "Public (no account needed)"],
  ["creator", "Influencers"],
  ["business", "Businesses"],
] as const;

const fieldClass = "mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal";
const day = (date: Date | null | undefined) => (date ? date.toISOString().slice(0, 10) : "");

export default async function AdminLegalPage({ searchParams }: Props) {
  const session = await requireAdminPage("legal");
  const canEdit = hasPermission(session, "legal.edit");
  const params = await searchParams;
  const tab = params.tab === "countries" ? "countries" : "documents";
  let docs: Awaited<ReturnType<typeof prisma.legalDocument.findMany>> = [];
  let counts = new Map<string, number>();
  let dbError = false;
  try {
    await ensureLegalCatalog();
    docs = await prisma.legalDocument.findMany({ orderBy: [{ documentKey: "asc" }, { effectiveDate: "desc" }] });
    const grouped = await prisma.legalAcceptance.groupBy({
      by: ["documentId"],
      _count: { _all: true },
    });
    counts = new Map(grouped.map((row) => [row.documentId, row._count._all]));
  } catch (error) {
    console.error("admin legal", error);
    dbError = true;
  }
  const triggers = [...new Set(["public", ...LEGAL_CATALOG.map((entry) => entry.featureTrigger), ...docs.map((doc) => doc.featureTrigger)])].sort();
  const categories = [...new Set(["core", ...LEGAL_CATALOG.map((entry) => entry.category), ...docs.map((doc) => doc.category)])].sort();
  const socialPolicy = tab === "documents" ? await getSocialPolicy().catch(() => null) : null;

  // The newest published version of a key should be the only published one (Admin review LG1).
  const versionRank = (version: string) => version.split(".").map((part) => Number(part) || 0);
  const newestFirst = (x: { version: string }, y: { version: string }) => {
    const [a, b] = [versionRank(x.version), versionRank(y.version)];
    for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (b[i] ?? 0) - (a[i] ?? 0);
    return 0;
  };
  const publishedByKey = new Map<string, typeof docs>();
  for (const doc of docs) {
    if (doc.publishedStatus !== "published") continue;
    publishedByKey.set(doc.documentKey, [...(publishedByKey.get(doc.documentKey) ?? []), doc]);
  }
  const duplicates = [...publishedByKey.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([key, rows]) => ({ key, title: rows[0]!.title, versions: [...rows].sort(newestFirst) }));

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
        ← Admin
      </Link>
      <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Legal</h1>
      <nav className="mt-4 flex gap-2 border-b border-[#E4EBFF]" aria-label="Legal sections">
        {(
          [
            ["documents", "Documents"],
            ["countries", "Countries"],
          ] as const
        ).map(([key, label]) => (
          <Link
            key={key}
            href={key === "documents" ? "/admin/legal" : "/admin/legal?tab=countries"}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === key ? "border-violet text-indigo" : "border-transparent text-muted hover:text-indigo"}`}
            aria-current={tab === key ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      {params.saved ? (
        <p className="mt-4 text-sm font-semibold text-emerald-700">
          {params.saved === "draft" ? "Draft saved. The published version stays live until you publish the draft." : params.saved === "country" ? "Country legal review saved. History was kept." : "Saved. History was kept."}
        </p>
      ) : null}
      {params.error ? <p className="mt-4 text-sm text-amber-800">{params.error}</p> : null}
      {tab === "countries" ? (
        <CountriesTab canEdit={canEdit} openCountry={(params.country ?? "").toUpperCase()} docKeys={[...new Set(docs.map((doc) => doc.documentKey))].sort()} />
      ) : (
      <>
      <p className="mt-4 max-w-3xl text-sm text-muted">
        Documents are versioned. Publishing a new version supersedes the previous one and keeps the old text and
        acceptance rows. Disabling a version does not delete evidence. A document can apply to every country or to one
        country; a country&apos;s legal review on the Countries tab can require it.
      </p>
      <p className="mt-2 text-sm">
        <Link href="/admin/legal/export" className="font-semibold text-violet hover:underline">
          Export acceptance ledger
        </Link>
        {" · "}
        <Link href="/legal" className="font-semibold text-violet hover:underline">
          Public Legal Center
        </Link>
      </p>
      {dbError ? <p className="mt-4 text-sm text-amber-800">The legal ledger is unavailable.</p> : null}

      {duplicates.length ? (
        <div className="mt-4 space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">More than one published version of the same document:</p>
          {duplicates.map((group) => (
            <div key={group.key} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {group.title}: versions {group.versions.map((d) => d.version).join(" and ")} are both published. Keep the
                newest ({group.versions[0]!.version}).
              </span>
              {canEdit ? (
                <span className="flex flex-wrap gap-2">
                  {group.versions.slice(1).map((older) => (
                    <form key={older.id} action={actionSetLegalStatus}>
                      <input type="hidden" name="id" value={older.id} />
                      <input type="hidden" name="status" value="archived" />
                      <button type="submit" className="btn-secondary !py-1 text-xs">
                        Archive v{older.version}
                      </button>
                    </form>
                  ))}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="mt-6 space-y-3">
        {docs.map((doc) => (
          <article key={doc.id} className="card-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-indigo">{doc.title}</p>
                <p className="text-xs text-muted">
                  {doc.documentKey} · v{doc.version} · {doc.publishedStatus} · {doc.featureTrigger} · {doc.category} ·{" "}
                  {doc.jurisdiction === "global" ? "every country" : countryByCode(doc.jurisdiction)?.name ?? doc.jurisdiction} ·{" "}
                  {ROLE_SCOPES.find(([key]) => key === doc.roleScope)?.[1] ?? doc.roleScope} · {counts.get(doc.id) ?? 0} records
                </p>
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-semibold text-violet">{doc.publishedStatus === "draft" ? "Preview draft" : "Read text"}</summary>
                  <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-xl bg-[#F7FAFF] p-3 text-xs text-indigo">{doc.bodyText}</pre>
                </details>
              </div>
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  <form action={actionSetReacceptance}>
                    <input type="hidden" name="id" value={doc.id} />
                    <button type="submit" className="btn-secondary !py-1 text-xs">
                      {doc.requiresReacceptance ? "Re-acceptance on" : "Require re-acceptance"}
                    </button>
                  </form>
                  {doc.publishedStatus === "published" ? (
                    <form action={actionSetLegalStatus}>
                      <input type="hidden" name="id" value={doc.id} />
                      <input type="hidden" name="status" value="disabled" />
                      <button type="submit" className="btn-secondary !py-1 text-xs">
                        Disable
                      </button>
                    </form>
                  ) : (
                    <form action={actionSetLegalStatus}>
                      <input type="hidden" name="id" value={doc.id} />
                      <input type="hidden" name="status" value="published" />
                      <button type="submit" className="btn-secondary !py-1 text-xs">
                        Publish
                      </button>
                    </form>
                  )}
                  <form action={actionSetLegalStatus}>
                    <input type="hidden" name="id" value={doc.id} />
                    <input type="hidden" name="status" value="archived" />
                    <button type="submit" className="btn-secondary !py-1 text-xs">
                      Archive
                    </button>
                  </form>
                </div>
              ) : null}
            </div>
          </article>
        ))}
      </div>

      {canEdit ? (
        <form action={actionPublishLegalVersion} className="card-surface mt-8 space-y-3 p-6">
          <h2 className="font-display text-lg font-bold text-indigo">Publish a new version</h2>
          <p className="text-xs text-muted">
            Use a new version string. The previous published version of the same key becomes superseded and stays in the
            ledger.
          </p>
          <label className="block text-sm font-semibold text-indigo">
            Document key
            <input name="documentKey" required className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal" />
          </label>
          <label className="block text-sm font-semibold text-indigo">
            Title
            <input name="title" required className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal" />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-sm font-semibold text-indigo">
              Version
              <input name="version" required className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal" />
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Effective date
              <input name="effectiveDate" type="date" required className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal" />
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Shown when
              <select name="featureTrigger" defaultValue="public" className={fieldClass}>
                {triggers.map((trigger) => (
                  <option key={trigger} value={trigger}>
                    {trigger.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-sm font-semibold text-indigo">
              Country
              <select name="jurisdiction" defaultValue="global" className={fieldClass}>
                <option value="global">Every country</option>
                {COUNTRIES.map((country) => (
                  <option key={country.code} value={country.code}>
                    {country.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Who it is for
              <select name="roleScope" defaultValue="all" className={fieldClass}>
                {ROLE_SCOPES.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Category
              <select name="category" defaultValue="core" className={fieldClass}>
                {categories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-sm font-semibold text-indigo">
            Body
            <textarea name="bodyText" required rows={8} className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal" />
          </label>
          <label className="flex items-center gap-2 text-sm text-indigo">
            <input type="checkbox" name="requiresAcceptance" className="accent-violet" />
            Requires acceptance
          </label>
          <label className="flex items-center gap-2 text-sm text-indigo">
            <input type="checkbox" name="acknowledgementOnly" className="accent-violet" />
            Acknowledgement only
          </label>
          <label className="flex items-center gap-2 text-sm text-indigo">
            <input type="checkbox" name="requiresReacceptance" className="accent-violet" />
            Require re-acceptance for this version
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" name="saveAs" value="publish" className="btn-primary">
              Publish version
            </button>
            <button type="submit" name="saveAs" value="draft" className="btn-secondary">
              Save as draft
            </button>
          </div>
        </form>
      ) : null}

      {socialPolicy ? (
        <form id="influencer-agreement" action={actionSaveSocialAgreement} className="card-surface mt-8 grid gap-3 p-6">
          <h2 className="font-display text-lg font-bold text-indigo">Influencer agreement for social connections</h2>
          <p className="text-sm text-muted">
            An influencer accepts this before Influrios starts a social network login. Change the version whenever the terms
            or policy text changes: existing connections must accept again before the next sync.
          </p>
          <label className="block text-sm font-semibold text-indigo">
            Version
            <input name="version" defaultValue={socialPolicy.version} disabled={!canEdit} className={fieldClass} />
          </label>
          <label className="block text-sm font-semibold text-indigo">
            Terms
            <textarea name="termsText" rows={4} defaultValue={socialPolicy.termsText} disabled={!canEdit} className={fieldClass} />
          </label>
          <label className="block text-sm font-semibold text-indigo">
            Policy
            <textarea name="policyText" rows={4} defaultValue={socialPolicy.policyText} disabled={!canEdit} className={fieldClass} />
          </label>
          {canEdit ? (
            <button type="submit" className="btn-primary w-fit">
              Save agreement
            </button>
          ) : null}
        </form>
      ) : null}
      </>
      )}
    </div>
  );
}

/**
 * Legal review per country. Only this can hold back a country that is otherwise ready: a country whose route is on
 * with a gateway is Live once its review is Approved and in effect, and Coming soon while it is Pending or Blocked.
 */
async function CountriesTab({ canEdit, openCountry, docKeys }: { canEdit: boolean; openCountry: string; docKeys: string[] }) {
  const [legalBy, routes] = await Promise.all([
    countryLegalMap(),
    prisma.countryActivationCorridor.findMany({ select: { countryCode: true, active: true, collectionProviderCode: true } }).catch(() => []),
  ]);
  const routeBy = new Map(routes.map((row) => [row.countryCode, row]));
  const codes = new Set<string>([...legalBy.keys(), ...routes.filter((row) => row.active || row.collectionProviderCode).map((row) => row.countryCode)]);
  if (openCountry && countryByCode(openCountry)) codes.add(openCountry);
  const rows = [...codes]
    .filter((code) => countryByCode(code))
    .map((code) => {
      const legal = legalBy.get(code) ?? { countryCode: code, status: "PENDING" as const, requiredDocumentKeys: [], effectiveFrom: null, effectiveTo: null, notes: "", reviewedBy: "", reviewedAt: null };
      const route = routeBy.get(code);
      const routeReady = Boolean(route?.active && route.collectionProviderCode);
      return { code, name: countryByCode(code)?.name ?? code, legal, hold: legalHoldReason(legal), routeReady };
    })
    .sort((a, b) => Number(b.routeReady) - Number(a.routeReady) || a.name.localeCompare(b.name));
  const held = rows.filter((row) => row.routeReady && row.hold);
  const histories = new Map(await Promise.all(rows.filter((row) => row.code === openCountry).map(async (row) => [row.code, await countryLegalHistory(row.code)] as const)));

  return (
    <div className="mt-4 space-y-4">
      <p className="max-w-3xl text-sm text-muted">
        Each country needs its own legal review before it opens. A country whose route is on with a gateway on{" "}
        <Link href="/admin/payment-settings?section=routes" className="font-semibold text-violet hover:underline">
          Country routes
        </Link>{" "}
        is Live only once its review here is Approved and in effect. Pending and Blocked keep it Coming soon: no sign-ups or
        payments, and visitors see the waitlist. Approving needs every required document published for that country.
      </p>
      {held.length > 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Ready on Country routes but held back here: {held.map((row) => `${row.name} (${row.hold})`).join(", ")}.
        </div>
      ) : null}
      {rows.map((row) => {
        const history = histories.get(row.code) ?? [];
        return (
          <div key={row.code} id={`country-${row.code}`}>
            <AdminCollapse
              title={`${row.name} (${row.code})`}
              subtitle={`${LEGAL_STATUS_LABELS[row.legal.status]}${row.hold && row.legal.status === "APPROVED" ? ` · ${row.hold}` : ""} · ${row.routeReady ? (row.hold ? "Coming soon until approved" : "Live") : "route not ready"}`}
              defaultOpen={row.code === openCountry}
            >
              <dl className="grid gap-2 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs font-semibold text-muted">In effect</dt>
                  <dd className="text-indigo">
                    {row.legal.effectiveFrom ? day(row.legal.effectiveFrom) : "now"} to {row.legal.effectiveTo ? day(row.legal.effectiveTo) : "no end"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-muted">Required documents</dt>
                  <dd className="text-indigo">{row.legal.requiredDocumentKeys.length ? row.legal.requiredDocumentKeys.join(", ") : "None set"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-muted">Last review</dt>
                  <dd className="text-indigo">{row.legal.reviewedAt ? `${day(row.legal.reviewedAt)} by ${row.legal.reviewedBy || "unknown"}` : "Never reviewed"}</dd>
                </div>
              </dl>
              {row.legal.notes ? <p className="mt-2 text-sm text-muted">{row.legal.notes}</p> : null}
              {canEdit ? (
                <form action={actionSaveCountryLegal} className="mt-4 grid gap-3 sm:grid-cols-3">
                  <input type="hidden" name="countryCode" value={row.code} />
                  <label className="block text-sm font-semibold text-indigo">
                    Status
                    <select name="status" defaultValue={row.legal.status} className={fieldClass}>
                      {LEGAL_REVIEW_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {LEGAL_STATUS_LABELS[status]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm font-semibold text-indigo">
                    In effect from
                    <input type="date" name="effectiveFrom" defaultValue={day(row.legal.effectiveFrom)} className={fieldClass} />
                  </label>
                  <label className="block text-sm font-semibold text-indigo">
                    In effect until
                    <input type="date" name="effectiveTo" defaultValue={day(row.legal.effectiveTo)} className={fieldClass} />
                  </label>
                  <fieldset className="sm:col-span-3">
                    <legend className="text-sm font-semibold text-indigo">Required documents</legend>
                    <div className="mt-1 grid gap-1 text-sm sm:grid-cols-3">
                      {docKeys.map((key) => (
                        <label key={key} className="flex items-center gap-2 text-indigo">
                          <input type="checkbox" name="requiredDocumentKeys" value={key} defaultChecked={row.legal.requiredDocumentKeys.includes(key)} className="accent-violet" />
                          {key}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <label className="block text-sm font-semibold text-indigo sm:col-span-3">
                    Notes
                    <textarea name="notes" rows={2} defaultValue={row.legal.notes} className={fieldClass} />
                  </label>
                  <label className="block text-sm font-semibold text-indigo sm:col-span-2">
                    Reason for this change (kept in the history)
                    <input name="reason" required minLength={8} className={fieldClass} />
                  </label>
                  <label className="block text-sm font-semibold text-indigo">
                    Your admin password
                    <input name="adminPassword" type="password" required autoComplete="current-password" className={fieldClass} />
                  </label>
                  <button type="submit" className="btn-primary w-fit">
                    Save legal review
                  </button>
                </form>
              ) : null}
              {row.code === openCountry ? (
                history.length ? (
                  <ul className="mt-4 space-y-1 text-xs text-muted">
                    {history.map((entry) => (
                      <li key={entry.id}>
                        {day(entry.at)} · {entry.actor}: {entry.from} → {entry.to}
                        {entry.reason ? ` · ${entry.reason}` : ""}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-4 text-xs text-muted">No changes recorded yet.</p>
                )
              ) : (
                <Link href={`/admin/legal?tab=countries&country=${row.code}#country-${row.code}`} className="mt-3 inline-block text-xs font-semibold text-violet hover:underline">
                  Show history
                </Link>
              )}
            </AdminCollapse>
          </div>
        );
      })}
      {canEdit ? (
        <form action="/admin/legal" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="tab" value="countries" />
          <label className="block text-sm font-semibold text-indigo">
            Start a review for another country
            <select name="country" required className={fieldClass}>
              <option value="">Choose a country</option>
              {COUNTRIES.filter((country) => !codes.has(country.code)).map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn-secondary">
            Open
          </button>
        </form>
      ) : null}
    </div>
  );
}
