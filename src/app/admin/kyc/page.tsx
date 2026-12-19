import Link from "next/link";
import {
  actionAddKycRequirement,
  actionAdminSetCreatorKyc,
  actionDecideSanctionsReview,
  actionKycOverride,
  actionRefreshSanctionsLists,
  actionRemoveKycRequirement,
  actionRescreenKyc,
  actionReviewCountryChange,
  actionReviewDocumentKyc,
  actionRevokeKycOverride,
  actionRevokeSanctionsReview,
  actionSaveKycRetention,
  actionSaveSanctionsApproval,
  actionSubmitSanctionsReview,
} from "@/app/admin/kyc/actions";
import { requireAdminPage } from "@/app/admin/guard";
import { AdminCollapse } from "@/components/admin-collapse";
import { BusinessVerificationPanel } from "@/app/admin/kyc/business-verification-panel";
import { KycVendorsPanel } from "@/app/admin/kyc/kyc-vendors-panel";
import { hasPermission } from "@/lib/admin-auth";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { kycDetailsRecord, listKycRequirements } from "@/lib/kyc-document";
import { DIFFERING_DETAILS, KYC_CHECK_LABELS, OVERRIDABLE_CHECKS, sanctionsState, type SanctionsFinding } from "@/lib/kyc-compliance";
import { kycRoutesByCountry } from "@/lib/kyc-routing";
import { listCorridorsForAdmin } from "@/lib/collab-control-plane";
import { sanctionsListHealth, type SanctionsMatch } from "@/lib/sanctions";
import { listPendingCountryReviews } from "@/lib/country-review";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const metadata = { title: "KYC · Admin" };

const selectClass = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo";

type Props = { searchParams: Promise<{ saved?: string; error?: string; tab?: string }> };

const KYC_TABS = [
  { id: "queue", label: "Review queue" },
  { id: "businesses", label: "Businesses" },
  { id: "countries", label: "Country setup" },
  { id: "sanctions", label: "Sanctions" },
] as const;
type KycTab = (typeof KYC_TABS)[number]["id"];

export default async function AdminKycPage({ searchParams }: Props) {
  const session = await requireAdminPage("kyc");
  const canManage = hasPermission(session, "kyc.review");
  const canOverrideSanctions = hasPermission(session, "kyc.sanctions_override");
  const canOpenDocuments = hasPermission(session, "kyc.documents");
  const params = await searchParams;
  const tab: KycTab = KYC_TABS.some((t) => t.id === params.tab) ? (params.tab as KycTab) : "queue";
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
  const [overrides, listHealth, settings, corridors, reviews] = await Promise.all([
    prisma.kycOverride.findMany({ where: { revokedAt: null }, orderBy: { createdAt: "desc" }, take: 500 }).catch(() => []),
    sanctionsListHealth().catch(() => []),
    prisma.marketplaceSettings
      .findUnique({ where: { id: "default" }, select: { kycDocumentRetentionDays: true, sanctionsSecondApproval: true } })
      .catch(() => null),
    listCorridorsForAdmin().catch(() => []),
    prisma.sanctionsReview.findMany({ orderBy: { reviewedAt: "desc" }, take: 500 }).catch(() => []),
  ]);
  const secondApproval = settings?.sanctionsSecondApproval ?? true;
  // Good standing = ID pass AND bank pass (the same check payouts use), shown on each submission.
  const { influencerPayoutReady } = await import("@/lib/influencer-payout-ready");
  const standingBySlug = new Map(
    tab === "queue"
      ? await Promise.all(
          [...new Set(submissions.map((row) => row.creatorSlug))].map(
            async (slug) => [slug, await influencerPayoutReady(slug).catch(() => null)] as const,
          ),
        )
      : [],
  );
  const standingLabel = (slug: string) => {
    const standing = standingBySlug.get(slug);
    if (!standing) return "";
    return standing.ready ? " · good standing" : ` · not in good standing${standing.blockedBy ? "" : " (no verified payout account)"}`;
  };
  const sanctionsBySubmission = new Map(
    await Promise.all(
      submissions
        .filter((row) => row.sanctionsStatus === "possible_match")
        .map(async (row) => [row.id, await sanctionsState(row).catch(() => null)] as const),
    ),
  );
  const myViews = new Set(
    (
      await prisma.kycDocumentView
        .findMany({ where: { actor: session.email, documentId: { in: submissions.flatMap((row) => row.documents.map((document) => document.id)) } } })
        .catch(() => [])
    ).map((view) => `${view.documentId}:${view.viewedAt.getTime()}`),
  );
  const openedByMe = (document: { id: string; createdAt: Date }) =>
    [...myViews].some((key) => key.startsWith(`${document.id}:`) && Number(key.split(":")[1]) >= document.createdAt.getTime());
  const retentionDays = settings?.kycDocumentRetentionDays ?? 90;
  const countryOptions = [...new Set([...corridors.map((row) => row.countryCode), ...routes.keys()])].sort();
  const countryName = (code: string) => corridorCountryByCode(code)?.name ?? code;
  const listsLoaded = listHealth.some((row) => row.lastOkAt);
  const now = new Date();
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
  const vendorCountries = routeRows.filter(([, route]) => route.type === "vendor").length;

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
          . Approving KYC here marks the influencer&apos;s identity verified. Payouts also need a verified bank account.
        </p>
      </div>

      {params.saved ? <p className="text-sm font-semibold text-emerald-700">Saved ({params.saved}).</p> : null}
      {params.error ? <p className="text-sm font-semibold text-amber-800">{params.error}</p> : null}

      <nav className="flex flex-wrap gap-2" aria-label="KYC tabs">
        {KYC_TABS.map((t) => (
          <Link
            key={t.id}
            href={`/admin/kyc?tab=${t.id}`}
            aria-current={tab === t.id ? "page" : undefined}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${tab === t.id ? "bg-indigo text-white" : "border border-[#E4EBFF] bg-white text-indigo"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "queue" ? (
        <>
      <AdminCollapse title="Submissions" subtitle={`${submissions.length} recent`} defaultOpen>
        {submissions.length === 0 ? (
          <p className="text-sm text-muted">No KYC submissions yet.</p>
        ) : (
          <ul className="space-y-3">
            {submissions.map((submission) => {
              const details = kycDetailsRecord(submission.detailsJson);
              const matches = Array.isArray(submission.sanctionsMatchesJson) ? (submission.sanctionsMatchesJson as SanctionsMatch[]) : [];
              const active = overrides.filter((row) => row.creatorSlug === submission.creatorSlug);
              const expired = submission.documents.filter((document) => document.expiresAt && document.expiresAt <= now);
              const pending =
                submission.status === "submitted" ||
                submission.status === "pending_gateway" ||
                submission.status === "PENDING";
              return (
                <li key={submission.id}>
                  <AdminCollapse
                    title={nameOf(submission.creatorSlug)}
                    subtitle={`${kycLog(submission)}${standingLabel(submission.creatorSlug)}${submission.sanctionsStatus === "possible_match" ? " · possible sanctions match" : ""}${expired.length ? " · document expired" : ""}`}
                  >
                    {standingBySlug.get(submission.creatorSlug)?.blockedBy ? (
                      <p className="mb-2 text-xs font-semibold text-amber-800">
                        Not paid yet: {standingBySlug.get(submission.creatorSlug)?.blockedBy}
                      </p>
                    ) : null}
                    {submission.kycModel === "government_id" ? (
                      <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[10rem_1fr]">
                        <dt className="text-muted">Legal name</dt>
                        <dd className="font-semibold text-indigo">{submission.legalName || "Not given (submitted before names were asked)"}</dd>
                        <dt className="text-muted">Date of birth</dt>
                        <dd className="text-indigo">{submission.dateOfBirth || "Not given"}</dd>
                        <dt className="text-muted">Sanctions</dt>
                        <dd className={submission.sanctionsStatus === "possible_match" ? "font-semibold text-amber-800" : "text-indigo"}>
                          {submission.sanctionsStatus === "clear"
                            ? "No match"
                            : submission.sanctionsStatus === "possible_match"
                              ? `${matches.length} possible match${matches.length === 1 ? "" : "es"}`
                              : "Not screened yet"}
                          {submission.sanctionsCheckedAt ? ` · checked ${submission.sanctionsCheckedAt.toISOString().slice(0, 10)}` : ""}
                        </dd>
                        {submission.rejectionReason ? (
                          <>
                            <dt className="text-muted">Rejection reason</dt>
                            <dd className="text-indigo">{submission.rejectionReason}</dd>
                          </>
                        ) : null}
                        {submission.reviewedBy ? (
                          <>
                            <dt className="text-muted">Reviewed</dt>
                            <dd className="text-indigo">
                              {submission.reviewedBy} · {submission.reviewedAt?.toISOString().slice(0, 10)}
                            </dd>
                          </>
                        ) : null}
                      </dl>
                    ) : null}
                    {matches.length > 0 ? (
                      <ul className="mt-2 space-y-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                        {matches.map((match) => (
                          <li key={`${match.source}-${match.sourceId}`}>
                            <span className="font-semibold">{match.source.toUpperCase()} {match.sourceId}</span> · {match.listedName}
                            {match.matchedName !== match.listedName ? ` (as ${match.matchedName})` : ""} · score {match.score}
                            {match.dobs.length ? ` · born ${match.dobs.slice(0, 3).join(", ")}` : ""}
                            {match.countries.length ? ` · ${match.countries.slice(0, 3).join(", ")}` : ""}
                            {match.programme ? ` · ${match.programme}` : ""}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {Object.keys(details).length > 0 ? (
                      <ul className="space-y-1 text-xs text-indigo">
                        {Object.entries(details).map(([key, value]) => (
                          <li key={key}>{value}</li>
                        ))}
                      </ul>
                    ) : null}
                    <SanctionsReviewPanel
                      submissionId={submission.id}
                      state={sanctionsBySubmission.get(submission.id) ?? null}
                      reviews={reviews.filter((row) => row.creatorSlug === submission.creatorSlug)}
                      documents={submission.documents.filter((document) => !document.purgedAt && document.storagePath)}
                      openedByMe={openedByMe}
                      canReview={canOverrideSanctions}
                      canOpenDocuments={canOpenDocuments}
                      me={session.email}
                    />
                    {submission.documents.length > 0 ? (
                      <ul className="mt-2 space-y-1 text-xs">
                        {submission.documents.map((document) => (
                          <li key={document.id}>
                            {document.purgedAt ? (
                              <span className="text-muted">{document.label} · deleted {document.purgedAt.toISOString().slice(0, 10)} after retention</span>
                            ) : canOpenDocuments ? (
                              <a href={`/admin/kyc/file/${document.id}`} target="_blank" rel="noopener" className="font-semibold text-violet hover:underline">
                                {document.label}
                              </a>
                            ) : (
                              <span className="text-indigo">{document.label}</span>
                            )}
                            {document.expiresAt ? (
                              <span className={document.expiresAt <= now ? " font-semibold text-amber-800" : " text-muted"}>
                                {" "}
                                · {document.expiresAt <= now ? "expired" : "expires"} {document.expiresAt.toISOString().slice(0, 10)}
                              </span>
                            ) : null}
                            {document.encrypted ? null : <span className="text-amber-800"> · not encrypted yet</span>}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {canManage && pending ? (
                      <div className="mt-3 flex flex-wrap items-start gap-3">
                        <form action={actionReviewDocumentKyc}>
                          <input type="hidden" name="submissionId" value={submission.id} />
                          <input type="hidden" name="decision" value="verified" />
                          <button type="submit" className="btn-primary !px-3 !py-1.5 text-xs">
                            Mark verified
                          </button>
                        </form>
                        <form action={actionReviewDocumentKyc} className="flex min-w-[16rem] flex-1 flex-wrap items-end gap-2">
                          <input type="hidden" name="submissionId" value={submission.id} />
                          <input type="hidden" name="decision" value="rejected" />
                          <label className="flex-1 text-xs font-semibold text-muted">
                            Reason for rejecting (the influencer sees this)
                            <input name="reason" required minLength={5} className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo" />
                          </label>
                          <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                            Reject
                          </button>
                        </form>
                      </div>
                    ) : null}
                    {canManage && submission.kycModel === "government_id" && submission.legalName ? (
                      <form action={actionRescreenKyc} className="mt-2">
                        <input type="hidden" name="submissionId" value={submission.id} />
                        <button type="submit" className="text-xs font-semibold text-violet hover:underline">
                          Screen again now
                        </button>
                      </form>
                    ) : null}
                    {active.length > 0 ? (
                      <ul className="mt-3 space-y-2 text-xs">
                        {active.map((row) => (
                          <li key={row.id} className="rounded-lg border border-border p-2">
                            <span className="font-semibold text-indigo">
                              {KYC_CHECK_LABELS[row.check as keyof typeof KYC_CHECK_LABELS] ?? row.check}: {row.decision === "clear" ? "cleared" : "confirmed, payouts stopped"}
                            </span>{" "}
                            by {row.actor} on {row.createdAt.toISOString().slice(0, 10)} · {row.reason}
                            {canManage ? (
                              <form action={actionRevokeKycOverride} className="mt-1 flex flex-wrap items-center gap-2">
                                <input type="hidden" name="id" value={row.id} />
                                <input name="stepUpPassword" type="password" required placeholder="Your admin password" aria-label="Admin password" className="rounded-lg border border-border px-2 py-1 text-xs" />
                                <button type="submit" className="font-semibold text-amber-800 hover:underline">
                                  Revoke
                                </button>
                              </form>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {canManage ? (
                      <details className="mt-3">
                        <summary className="cursor-pointer text-xs font-semibold text-violet">Override the bank-name or expiry check</summary>
                        <form action={actionKycOverride} className="mt-2 grid gap-2 sm:grid-cols-2">
                          <input type="hidden" name="creatorSlug" value={submission.creatorSlug} />
                          <label className="text-xs font-semibold text-muted">
                            Check
                            <select name="check" required defaultValue="" className={selectClass}>
                              <option value="" disabled>
                                Choose a check
                              </option>
                              {OVERRIDABLE_CHECKS.map((check) => (
                                <option key={check} value={check}>
                                  {KYC_CHECK_LABELS[check]}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs font-semibold text-muted">
                            Decision
                            <select name="decision" required defaultValue="clear" className={selectClass}>
                              <option value="clear">Clear: payouts may go ahead</option>
                              <option value="block">Confirm the problem: keep payouts stopped</option>
                            </select>
                          </label>
                          <label className="text-xs font-semibold text-muted sm:col-span-2">
                            Reason (kept in the KYC history)
                            <textarea name="reason" required minLength={10} rows={2} className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo" />
                          </label>
                          <label className="text-xs font-semibold text-muted">
                            Your admin password
                            <input name="stepUpPassword" type="password" required className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo" />
                          </label>
                          <div className="flex items-end">
                            <button type="submit" className="btn-primary !px-3 !py-1.5 text-xs">
                              Save override
                            </button>
                          </div>
                          <p className="text-xs text-muted sm:col-span-2">Sanctions matches are settled through the sanctions review above.</p>
                        </form>
                      </details>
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

      <AdminCollapse
        title="Manual account KYC"
        subtitle="Only for countries where the payment gateway can't check identity"
      >
        <p className="max-w-3xl text-sm text-muted">
          Where the country&apos;s payment gateway verifies identity, KYC is done there and can&apos;t be marked by hand.
          Elsewhere, after checking the influencer&apos;s ID yourself, enter the legal name and date of birth on it and
          why. The name is screened against the sanctions lists first: a possible match has to be settled in the
          sanctions review. Every decision is kept in Admin activity with your reason.
        </p>
        {canManage ? (
          <form action={actionAdminSetCreatorKyc} className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-muted">
              Influencer
              <select name="creatorSlug" required defaultValue="" className={selectClass}>
                <option value="" disabled>
                  Choose an influencer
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
                <option value="verified">Verified: I checked their ID</option>
                <option value="rejected">Rejected</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-muted">
              Legal name on the ID (needed to verify)
              <input name="legalName" autoComplete="off" className={selectClass} />
            </label>
            <label className="text-xs font-semibold text-muted">
              Date of birth on the ID (needed to verify)
              <input name="dateOfBirth" type="date" className={selectClass} />
            </label>
            <label className="text-xs font-semibold text-muted sm:col-span-2">
              Reason
              <input name="reason" required minLength={8} maxLength={500} className={selectClass} />
            </label>
            <label className="text-xs font-semibold text-muted">
              Your admin password
              <input name="stepUpPassword" type="password" required autoComplete="current-password" className={selectClass} />
            </label>
            <button type="submit" className="btn-primary w-fit self-end !px-4 !py-2 text-xs">
              Save KYC decision
            </button>
          </form>
        ) : (
          <p className="mt-3 text-sm text-muted">You can view KYC but not change account verification.</p>
        )}
      </AdminCollapse>
        </>
      ) : null}

      {tab === "businesses" ? (
      <BusinessVerificationPanel canReview={canManage} canOverrideSanctions={canOverrideSanctions} canOpenDocuments={canOpenDocuments} />
      ) : null}

      {tab === "countries" ? (
        <>
      <AdminCollapse
        title="KYC by country"
        subtitle={`${gatewayCountries} by gateway · ${vendorCountries} by ID-check vendor · ${routeRows.length - gatewayCountries - vendorCountries} by document upload`}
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
                    <td className="py-2 pr-4">{route.type === "gateway" ? `By ${route.gatewayName}` : route.type === "vendor" ? `By ${route.vendor?.vendorName ?? "ID-check vendor"}` : "Document upload"}</td>
                    <td className="py-2 text-muted">{route.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCollapse>

      <KycVendorsPanel canManage={canManage} canEditKeys={hasPermission(session, "gateways.edit")} countryOptions={countryOptions} />

      <AdminCollapse
        title="KYC by Document Upload"
        subtitle={`${requirements.length} requirement${requirements.length === 1 ? "" : "s"}`}
      >
        <p className="max-w-3xl text-sm text-muted">
          Every document-upload country asks for the full legal name and date of birth, then the details and documents
          below. A country with requirements of its own uses only those; every other country uses the default list
          (requirements without countries).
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
                  {requirement.requiresExpiry ? " · expiry date asked" : ""}
                  <span className="text-muted">
                    {" · "}
                    {requirement.countryCodes.length ? requirement.countryCodes.map(countryName).join(", ") : "Default list"}
                  </span>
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
                placeholder="National ID number"
                className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo"
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-indigo">
              <input type="checkbox" name="required" value="1" defaultChecked />
              Required
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-indigo">
              <input type="checkbox" name="requiresExpiry" value="1" />
              Ask for the document&apos;s expiry date (documents only)
            </label>
            <label className="text-xs font-semibold text-muted sm:col-span-2">
              Countries (leave empty for the default list)
              <select name="countryCodes" multiple size={6} className={selectClass} aria-label="Countries">
                {countryOptions.map((code) => (
                  <option key={code} value={code}>
                    {countryName(code)}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <button type="submit" className="btn-primary !px-4 !py-2 text-xs">
                Add requirement
              </button>
            </div>
          </form>
        ) : null}
      </AdminCollapse>
        </>
      ) : null}

      {tab === "sanctions" ? (
      <AdminCollapse
        title="Sanctions screening"
        subtitle={listsLoaded ? listHealth.map((row) => `${row.source.toUpperCase()} ${row.status === "ok" ? "ok" : row.status}`).join(" · ") : "Lists not downloaded yet"}
        defaultOpen={!listsLoaded || listHealth.some((row) => row.stale)}
      >
        <p className="max-w-3xl text-sm text-muted">
          Document-upload KYC names and dates of birth are screened against these public lists when submitted, and again
          before payouts whenever the lists or the last check are more than a day old. A possible match stops payouts until
          an admin with the sanctions permission clears or confirms it. Lists refresh daily; a failed download keeps the
          previous copy.
        </p>
        {!listsLoaded ? (
          <p className="mt-2 text-sm font-semibold text-amber-800">
            No list has been downloaded yet, so nobody can be screened. Use Refresh now, or wait for the daily refresh.
          </p>
        ) : null}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-2 pr-4">List</th>
                <th className="py-2 pr-4">People</th>
                <th className="py-2 pr-4">Last good download</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {listHealth.map((row) => (
                <tr key={row.source} className="border-t border-[#f0f3fa] align-top">
                  <td className="py-2 pr-4 font-semibold text-indigo">{row.label}</td>
                  <td className="py-2 pr-4">{row.entryCount.toLocaleString("en-US")}</td>
                  <td className="py-2 pr-4">{row.lastOkAt ? row.lastOkAt.toISOString().slice(0, 16).replace("T", " ") : "Never"}</td>
                  <td className={`py-2 ${row.status === "ok" && !row.stale ? "" : "text-amber-800"}`}>
                    {row.status === "ok" ? (row.stale ? "More than a week old" : "OK") : row.status === "never" ? "Not downloaded" : `Failed: ${row.error}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canManage ? (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <form action={actionRefreshSanctionsLists}>
              <button type="submit" className="btn-secondary !px-4 !py-2 text-xs">
                Refresh now
              </button>
            </form>
            <form action={actionSaveKycRetention} className="flex flex-wrap items-end gap-2">
              <label className="text-xs font-semibold text-muted">
                Delete uploaded documents this many days after the decision
                <input name="days" type="number" min={7} max={3650} defaultValue={retentionDays} className="mt-1 w-28 rounded-lg border border-border px-3 py-2 text-sm text-indigo" />
              </label>
              <button type="submit" className="btn-secondary !px-4 !py-2 text-xs">
                Save
              </button>
            </form>
          </div>
        ) : (
          <p className="mt-3 text-xs text-muted">Uploaded documents are deleted {retentionDays} days after the decision.</p>
        )}
        <div className="mt-4 rounded-xl border border-border p-3 text-sm">
          <p className="font-semibold text-indigo">How a possible match is reviewed</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs text-muted">
            <li>An admin with the Override sanctions matches permission opens every uploaded document (each opening is recorded).</li>
            <li>For each possible match they compare the documents with the listing and record &quot;different person&quot; with what differs and a note, or &quot;cannot rule out&quot;.</li>
            <li>All different: a clearance{secondApproval ? ", which a second admin with the same permission approves before payouts resume" : " that takes effect at once"}. Any &quot;cannot rule out&quot;: the match is confirmed and payouts stay stopped.</li>
            <li>Cleared listings stay cleared for that person; a new listing starts a new review. Every step needs the admin password and is kept in the history.</li>
          </ol>
          {canOverrideSanctions ? (
            <form action={actionSaveSanctionsApproval} className="mt-2 flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-indigo">
                <input type="checkbox" name="secondApproval" value="1" defaultChecked={secondApproval} />
                Require a second admin to approve a clearance
              </label>
              <input name="stepUpPassword" type="password" required placeholder="Your admin password" aria-label="Admin password" className="rounded-lg border border-border px-2 py-1 text-xs" />
              <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                Save
              </button>
            </form>
          ) : (
            <p className="mt-2 text-xs text-muted">Second approval is {secondApproval ? "on" : "off"}.</p>
          )}
        </div>
      </AdminCollapse>
      ) : null}
    </div>
  );
}

type ReviewRow = {
  id: string;
  status: string;
  findingsJson: unknown;
  summary: string;
  reviewer: string;
  reviewedAt: Date;
  approver: string;
  approvedAt: Date | null;
  note: string;
};

const REVIEW_STATUS: Record<string, string> = {
  pending_approval: "Clearance waiting for a second admin",
  approved: "Cleared: a different person",
  returned: "Returned to the reviewer",
  confirmed_match: "Match confirmed: payouts stopped",
  revoked: "Revoked",
};

function SanctionsReviewPanel({
  submissionId,
  state,
  reviews,
  documents,
  openedByMe,
  canReview,
  canOpenDocuments,
  me,
}: {
  submissionId: string;
  state: Awaited<ReturnType<typeof sanctionsState>> | null;
  reviews: ReviewRow[];
  documents: { id: string; label: string; createdAt: Date }[];
  openedByMe: (document: { id: string; createdAt: Date }) => boolean;
  canReview: boolean;
  canOpenDocuments: boolean;
  me: string;
}) {
  if (!state && reviews.length === 0) return null;
  const open = (state?.open ?? []) as { source: string; sourceId: string; listedName?: string; dobs?: string[]; countries?: string[] }[];
  const pending = reviews.find((row) => row.status === "pending_approval");
  const unopened = documents.filter((document) => !openedByMe(document));
  const inputClass = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo";
  return (
    <div className="mt-3 rounded-xl border border-amber-200 bg-white p-3 text-xs">
      <p className="font-semibold text-indigo">Sanctions review</p>
      {reviews.length > 0 ? (
        <ul className="mt-2 space-y-2">
          {reviews.map((row) => (
            <li key={row.id} className="rounded-lg bg-[#f7f8fc] p-2">
              <p className="font-semibold text-indigo">
                {REVIEW_STATUS[row.status] ?? row.status} · reviewed by {row.reviewer} on {row.reviewedAt.toISOString().slice(0, 10)}
                {row.approver && row.status !== "pending_approval" ? ` · ${row.status === "returned" ? "returned" : "approved"} by ${row.approver}` : ""}
              </p>
              <p className="mt-1 text-muted">{row.summary}</p>
              <ul className="mt-1 space-y-0.5">
                {((Array.isArray(row.findingsJson) ? row.findingsJson : []) as SanctionsFinding[]).map((finding) => (
                  <li key={`${finding.source}-${finding.sourceId}`}>
                    {finding.source.toUpperCase()} {finding.sourceId} ({finding.listedName}):{" "}
                    {finding.finding === "different"
                      ? `different person · differs: ${finding.differs.map((id) => DIFFERING_DETAILS.find((detail) => detail.id === id)?.label ?? id).join(", ")}`
                      : "cannot rule out"}
                    {finding.note ? ` · ${finding.note}` : ""}
                  </li>
                ))}
              </ul>
              {row.note ? <p className="mt-1 text-muted">Note: {row.note}</p> : null}
              {canReview && row.status === "pending_approval" && row.reviewer !== me ? (
                <form action={actionDecideSanctionsReview} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="reviewId" value={row.id} />
                  <label className="text-xs font-semibold text-muted">
                    Note (needed to return it)
                    <input name="note" className="mt-1 w-56 rounded-lg border border-border px-2 py-1 text-xs" />
                  </label>
                  <input name="stepUpPassword" type="password" required placeholder="Your admin password" aria-label="Admin password" className="rounded-lg border border-border px-2 py-1 text-xs" />
                  <button type="submit" name="decision" value="approve" className="btn-primary !px-3 !py-1.5 text-xs">
                    Approve clearance
                  </button>
                  <button type="submit" name="decision" value="return" className="btn-secondary !px-3 !py-1.5 text-xs">
                    Return
                  </button>
                </form>
              ) : null}
              {canReview && row.status === "pending_approval" && row.reviewer === me ? (
                <p className="mt-1 text-muted">Waiting for another admin to approve your clearance.</p>
              ) : null}
              {canReview && (row.status === "approved" || row.status === "confirmed_match") ? (
                <details className="mt-1">
                  <summary className="cursor-pointer font-semibold text-amber-800">Revoke</summary>
                  <form action={actionRevokeSanctionsReview} className="mt-1 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="reviewId" value={row.id} />
                    <input name="note" required minLength={10} placeholder="Why" className="w-64 rounded-lg border border-border px-2 py-1 text-xs" />
                    <input name="stepUpPassword" type="password" required placeholder="Your admin password" aria-label="Admin password" className="rounded-lg border border-border px-2 py-1 text-xs" />
                    <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
                      Revoke
                    </button>
                  </form>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {open.length > 0 && !pending && !state?.confirmed ? (
        canReview ? (
          <form action={actionSubmitSanctionsReview} className="mt-3 space-y-3">
            <input type="hidden" name="submissionId" value={submissionId} />
            <div>
              <p className="font-semibold text-indigo">1. Open every document</p>
              {documents.length === 0 ? (
                <p className="text-amber-800">No document is stored. Reject the KYC with a reason so the influencer uploads it again.</p>
              ) : (
                <ul className="mt-1 space-y-0.5">
                  {documents.map((document) => (
                    <li key={document.id}>
                      {canOpenDocuments ? (
                        <a href={`/admin/kyc/file/${document.id}`} target="_blank" rel="noopener" className="font-semibold text-violet hover:underline">
                          {document.label}
                        </a>
                      ) : (
                        <span className="font-semibold text-indigo">{document.label} (needs Open KYC documents)</span>
                      )}{" "}
                      {openedByMe(document) ? <span className="text-emerald-700">· opened</span> : <span className="text-amber-800">· not opened yet</span>}
                    </li>
                  ))}
                </ul>
              )}
              {unopened.length > 0 ? <p className="mt-1 text-muted">Reload this page after opening them.</p> : null}
            </div>
            <div className="space-y-3">
              <p className="font-semibold text-indigo">2. Compare each possible match with the documents</p>
              {open.map((match) => {
                const key = `${match.source}:${match.sourceId}`;
                return (
                  <fieldset key={key} className="rounded-lg border border-border p-2">
                    <legend className="px-1 font-semibold text-indigo">
                      {match.source.toUpperCase()} {match.sourceId} · {match.listedName}
                      {match.dobs?.length ? ` · born ${match.dobs.slice(0, 3).join(", ")}` : ""}
                      {match.countries?.length ? ` · ${match.countries.slice(0, 3).join(", ")}` : ""}
                    </legend>
                    <div className="flex flex-wrap gap-4">
                      <label className="flex items-center gap-1">
                        <input type="radio" name={`finding:${key}`} value="different" required /> Different person
                      </label>
                      <label className="flex items-center gap-1">
                        <input type="radio" name={`finding:${key}`} value="unsure" /> Cannot rule out
                      </label>
                    </div>
                    <p className="mt-2 text-muted">What differs from the listing</p>
                    <div className="flex flex-wrap gap-3">
                      {DIFFERING_DETAILS.map((detail) => (
                        <label key={detail.id} className="flex items-center gap-1">
                          <input type="checkbox" name={`differs:${key}`} value={detail.id} /> {detail.label}
                        </label>
                      ))}
                    </div>
                    <label className="mt-2 block font-semibold text-muted">
                      What the documents show
                      <textarea name={`note:${key}`} rows={2} className={inputClass} />
                    </label>
                  </fieldset>
                );
              })}
            </div>
            <label className="block font-semibold text-muted">
              3. Summary of the review
              <textarea name="summary" required minLength={10} rows={2} className={inputClass} />
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <input name="stepUpPassword" type="password" required placeholder="Your admin password" aria-label="Admin password" className="rounded-lg border border-border px-2 py-1 text-xs" />
              <button type="submit" className="btn-primary !px-3 !py-1.5 text-xs" disabled={unopened.length > 0 || documents.length === 0}>
                Submit review
              </button>
            </div>
          </form>
        ) : (
          <p className="mt-2 text-muted">An admin with the Override sanctions matches permission must review this match.</p>
        )
      ) : null}
    </div>
  );
}
