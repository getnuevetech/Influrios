import Link from "next/link";
import {
  actionAddKycRequirement,
  actionAdminSetCreatorKyc,
  actionRemoveKycRequirement,
  actionReviewCountryChange,
  actionReviewDocumentKyc,
} from "@/app/admin/kyc/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { AdminCollapse } from "@/components/admin-collapse";
import { hasPermission } from "@/lib/admin-auth";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { kycDetailsRecord, listKycRequirements } from "@/lib/kyc-document";
import { kycRoutesByCountry } from "@/lib/kyc-routing";
import { listPendingCountryReviews } from "@/lib/country-review";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const metadata = { title: "KYC · Admin" };

const selectClass = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo";

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

export default async function AdminKycPage({ searchParams }: Props) {
  const session = await requireAdminPage("kyc");
  const canManage = hasPermission(session, "kyc.review");
  const params = await searchParams;
  const [routes, requirements, submissions, creators, countryReviews] = await Promise.all([
    kycRoutesByCountry().catch(() => new Map()),
    listKycRequirements().catch(() => []),
    prisma.creatorKycSubmission
      .findMany({ orderBy: { updatedAt: "desc" }, include: { documents: true }, take: 50 })
      .catch(() => []),
    prisma.creator
      .findMany({
        orderBy: { slug: "asc" },
        select: { slug: true, displayName: true, identityVerified: true },
        take: 500,
      })
      .catch(() => []),
    listPendingCountryReviews().catch(() => []),
  ]);
  // KYC is a log of who completed it. Which KYC type applies is configured per country on Country routes.
  const nameOf = (slug: string) => creators.find((row) => row.slug === slug)?.displayName || slug;
  const kycLog = (submission: { status: string; updatedAt: Date }) =>
    submission.status === "verified"
      ? `Completed ${submission.updatedAt.toISOString().slice(0, 10)}`
      : submission.status === "rejected"
        ? `Rejected ${submission.updatedAt.toISOString().slice(0, 10)}`
        : `In progress · last update ${submission.updatedAt.toISOString().slice(0, 10)}`;
  const routeRows = [...routes.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const gatewayCountries = routeRows.filter(([, route]) => route.type === "gateway").length;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <Link href="/admin" className="text-sm font-semibold text-violet hover:underline">
          ← Admin
        </Link>
        <h1 className="mt-2 font-display text-2xl font-bold text-indigo">KYC</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted">
          KYC follows each country&apos;s payment gateway. Where that gateway verifies identity and Influrios is connected to
          it, the gateway does KYC; everywhere else influencers upload the details and documents defined here. Change a
          country&apos;s gateway on{" "}
          <Link href="/admin/payment-settings?section=routes" className="font-semibold text-violet hover:underline">
            Country routes
          </Link>
          . Approving KYC here sets the creator account to verified so payout readiness can clear.
        </p>
      </div>

      {params.saved ? <p className="text-sm font-semibold text-emerald-700">Saved ({params.saved}).</p> : null}
      {params.error ? <p className="text-sm font-semibold text-amber-800">{params.error}</p> : null}

      <AdminCollapse
        title="KYC by country"
        subtitle={`${gatewayCountries} by gateway · ${routeRows.length - gatewayCountries} by document upload`}
        defaultOpen
      >
        {routeRows.length === 0 ? (
          <p className="text-sm text-muted">No country has a payment gateway yet, so every country uses document upload.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="py-2 pr-4">Country</th>
                  <th className="py-2 pr-4">Payment gateway</th>
                  <th className="py-2 pr-4">KYC</th>
                  <th className="py-2">Why</th>
                </tr>
              </thead>
              <tbody>
                {routeRows.map(([code, route]) => (
                  <tr key={code} className="border-t border-[#f0f3fa] align-top">
                    <td className="py-2 pr-4 font-semibold text-indigo">{corridorCountryByCode(code)?.name ?? code}</td>
                    <td className="py-2 pr-4">{route.countryGateway ?? "None"}</td>
                    <td className="py-2 pr-4">{route.type === "gateway" ? `By ${route.gatewayName}` : "Document upload"}</td>
                    <td className="py-2 text-muted">{route.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCollapse>

      <AdminCollapse
        title="KYC by Document Upload"
        subtitle={`${requirements.length} requirement${requirements.length === 1 ? "" : "s"}`}
      >
        <p className="max-w-3xl text-sm text-muted">
          Add each detail and each document the creator must provide. A document-upload country shows this list on
          Identity KYC.
        </p>
        {requirements.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No details or documents have been added.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {requirements.map((requirement) => (
              <li key={requirement.id} className="flex flex-wrap items-center justify-between gap-3 text-sm text-indigo">
                <span>
                  {requirement.kind === "document" ? "Document" : "Detail"} · {requirement.label}
                  {requirement.required ? "" : " · optional"}
                </span>
                {canManage ? (
                  <form action={actionRemoveKycRequirement}>
                    <input type="hidden" name="id" value={requirement.id} />
                    <button type="submit" className="text-xs font-semibold text-amber-800 hover:underline">
                      Remove
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canManage ? (
          <form action={actionAddKycRequirement} className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-muted">
              Kind
              <select name="kind" required defaultValue="detail" className={selectClass}>
                <option value="detail">Detail</option>
                <option value="document">Document</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-muted">
              Name
              <input
                name="label"
                required
                placeholder="Date of birth"
                className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-indigo">
              <input type="checkbox" name="required" value="1" defaultChecked />
              Required
            </label>
            <div>
              <button type="submit" className="btn-primary !px-4 !py-2 text-xs">
                Add requirement
              </button>
            </div>
          </form>
        ) : null}
      </AdminCollapse>

      <AdminCollapse
        title="Manual account KYC"
        subtitle="Mark an influencer verified for payouts. Also available on each influencer account."
        defaultOpen
      >
        <p className="max-w-3xl text-sm text-muted">
          Use this when document or gateway KYC is complete offline, or to unblock payouts after verifying identity
          outside Influrios. Verified status is what payout readiness and the contract wizard check. Manual verify also
          writes a linked document-KYC submission row so Submissions below stay in sync. You can also set identity on
          each row under{" "}
          <Link href="/admin/accounts" className="font-semibold text-violet hover:underline">
            Influencer accounts
          </Link>
          .
        </p>
        {canManage ? (
          <form action={actionAdminSetCreatorKyc} className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-xs font-semibold text-muted">
              Creator
              <select name="creatorSlug" required defaultValue="" className={selectClass}>
                <option value="" disabled>
                  Choose a creator
                </option>
                {creators.map((creator) => (
                  <option key={creator.slug} value={creator.slug}>
                    {creator.displayName || creator.slug} · {creator.identityVerified}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-muted">
              Decision
              <select name="decision" required defaultValue="verified" className={selectClass}>
                <option value="verified">Mark KYC completed / verified</option>
                <option value="rejected">Mark rejected</option>
              </select>
            </label>
            <p className="basis-full text-xs text-muted">
              KYC records only that the influencer completed it. Which KYC type applies is set per country on Country
              routes, and follows the influencer&apos;s profile country. Once completed, KYC is not repeated.
            </p>
            <button type="submit" className="btn-primary !px-4 !py-2 text-xs">
              Update account KYC
            </button>
          </form>
        ) : (
          <p className="mt-3 text-sm text-muted">You can view KYC but not change account verification.</p>
        )}
      </AdminCollapse>

      <AdminCollapse title="Submissions" subtitle={`${submissions.length} recent`} defaultOpen>
        {submissions.length === 0 ? (
          <p className="text-sm text-muted">No KYC submissions yet.</p>
        ) : (
          <ul className="space-y-3">
            {submissions.map((submission) => {
              const details = kycDetailsRecord(submission.detailsJson);
              const pending =
                submission.status === "submitted" ||
                submission.status === "pending_gateway" ||
                submission.status === "PENDING";
              return (
                <li key={submission.id}>
                  <AdminCollapse
                    title={nameOf(submission.creatorSlug)}
                    subtitle={kycLog(submission)}
                  >
                    {Object.keys(details).length > 0 ? (
                      <ul className="space-y-1 text-xs text-indigo">
                        {Object.entries(details).map(([key, value]) => (
                          <li key={key}>{value}</li>
                        ))}
                      </ul>
                    ) : null}
                    {submission.documents.length > 0 ? (
                      <ul className="mt-2 space-y-1 text-xs">
                        {submission.documents.map((document) => (
                          <li key={document.id}>
                            <a
                              href={`/admin/kyc/file/${document.id}`}
                              className="font-semibold text-violet hover:underline"
                            >
                              {document.label}
                            </a>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {canManage && pending ? (
                      <div className="mt-3 flex gap-2">
                        <form action={actionReviewDocumentKyc}>
                          <input type="hidden" name="submissionId" value={submission.id} />
                          <input type="hidden" name="decision" value="verified" />
                          <button type="submit" className="btn-primary !px-3 !py-1.5 text-xs">
                            Mark verified
                          </button>
                        </form>
                        <form action={actionReviewDocumentKyc}>
                          <input type="hidden" name="submissionId" value={submission.id} />
                          <input type="hidden" name="decision" value="rejected" />
                          <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                            Reject
                          </button>
                        </form>
                      </div>
                    ) : null}
                  </AdminCollapse>
                </li>
              );
            })}
          </ul>
        )}
      </AdminCollapse>

      <AdminCollapse title="Country changes" subtitle={`${countryReviews.length} awaiting review`} defaultOpen={countryReviews.length > 0}>
        {countryReviews.length === 0 ? (
          <p className="text-sm text-muted">No verified-country change is waiting.</p>
        ) : (
          <ul className="space-y-3">
            {countryReviews.map((review) => (
              <li key={review.creatorId} className="rounded-xl border border-border p-3 text-sm">
                <p className="font-semibold text-indigo">
                  {review.displayName} · {review.slug}
                </p>
                <p className="text-muted">
                  {review.currentCountry || "No country"} → {review.requestedCountry}
                </p>
                {canManage ? (
                  <div className="mt-3 flex gap-2">
                    <form action={actionReviewCountryChange}>
                      <input type="hidden" name="creatorId" value={review.creatorId} />
                      <input type="hidden" name="decision" value="approved" />
                      <button type="submit" className="btn-primary !px-3 !py-1.5 text-xs">
                        Approve
                      </button>
                    </form>
                    <form action={actionReviewCountryChange}>
                      <input type="hidden" name="creatorId" value={review.creatorId} />
                      <input type="hidden" name="decision" value="rejected" />
                      <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                        Reject
                      </button>
                    </form>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </AdminCollapse>
    </div>
  );
}
