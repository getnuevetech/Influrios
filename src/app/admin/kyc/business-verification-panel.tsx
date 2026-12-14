import {
  actionRescreenBusinessVerification,
  actionAskBusinessForInfo,
  actionRejectBusiness,
  actionReviewBusinessVerification,
  actionVerifyBusiness,
  actionSetBusinessVerificationRequired,
} from "@/app/admin/kyc/actions";
import { AdminCollapse } from "@/components/admin-collapse";
import { BUSINESS_DOCUMENT_KINDS, businessVerificationRequired, type BusinessPerson } from "@/lib/business-verification";
import { prisma } from "@/lib/db";

const STATUS_LABEL: Record<string, string> = {
  draft: "Not submitted",
  submitted: "Waiting for review",
  needs_info: "More information asked",
  verified: "Verified",
  rejected: "Rejected",
};

const ROLE_LABEL: Record<string, string> = { director: "Director", owner: "Owner", director_owner: "Director and owner" };

type Match = { subject: string; kind: string; source: string; sourceId: string; listedName: string; score: number; programme: string };

/** Brands' business verification: review queue, documents, sanctions results and decisions. */
export async function BusinessVerificationPanel({
  canReview,
  canOverrideSanctions,
  canOpenDocuments,
}: {
  canReview: boolean;
  canOverrideSanctions: boolean;
  canOpenDocuments: boolean;
}) {
  const [rows, required] = await Promise.all([
    prisma.businessVerification
      .findMany({ where: { status: { not: "draft" } }, orderBy: [{ status: "asc" }, { updatedAt: "desc" }], include: { documents: { where: { purgedAt: null } } }, take: 100 })
      .catch(() => []),
    businessVerificationRequired().catch(() => true),
  ]);
  const waiting = rows.filter((row) => row.status === "submitted").length;
  const workspaces = await prisma.businessWorkspace
    .findMany({ where: { id: { in: rows.map((row) => row.workspaceId) } }, select: { id: true, name: true, owner: { select: { email: true } } } })
    .catch(() => []);
  const workspace = new Map(workspaces.map((row) => [row.id, row]));
  const input = "mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm";
  return (
    <div id="business-verification">
      <AdminCollapse
        title="Business verification (brands)"
        subtitle={`${waiting} waiting · funding ${required ? "requires" : "does not require"} verification`}
        defaultOpen={waiting > 0}
      >
        <form action={actionSetBusinessVerificationRequired} className="flex flex-wrap items-center gap-3 text-sm">
          <input type="hidden" name="required" value={required ? "0" : "1"} />
          <span className="text-muted">
            {required ? "Brands must be verified before they fund a collaboration." : "Brands can fund collaborations without verification."}
          </span>
          {canReview ? (
            <button type="submit" className="btn-secondary !px-3 !py-1.5 text-xs">
              {required ? "Stop requiring verification" : "Require verification"}
            </button>
          ) : null}
        </form>
        {rows.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No business has submitted verification yet.</p>
        ) : (
          <ul className="mt-4 space-y-4">
            {rows.map((row) => {
              const owner = workspace.get(row.workspaceId);
              const people = (Array.isArray(row.peopleJson) ? row.peopleJson : []) as BusinessPerson[];
              const matches = (Array.isArray(row.sanctionsMatchesJson) ? row.sanctionsMatchesJson : []) as Match[];
              return (
                <li key={row.id} className="rounded-2xl border border-border p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-indigo">
                      {row.legalName}
                      {row.tradingName ? ` (trading as ${row.tradingName})` : ""}
                    </p>
                    <span className="rounded-full bg-cloud px-2.5 py-0.5 text-xs font-semibold text-indigo">{STATUS_LABEL[row.status] ?? row.status}</span>
                  </div>
                  <p className="mt-1 text-muted">
                    Workspace {owner?.name ?? row.workspaceId} · {owner?.owner?.email ?? "no owner"} · submitted {row.submittedAt?.toISOString().slice(0, 10) ?? "—"}
                  </p>
                  <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                    <div><dt className="inline text-muted">Registration: </dt><dd className="inline">{row.registrationNumber} ({row.countryCode})</dd></div>
                    <div><dt className="inline text-muted">Address: </dt><dd className="inline">{[row.addressLine1, row.city, row.region, row.postalCode].filter(Boolean).join(", ")}</dd></div>
                    <div><dt className="inline text-muted">Website: </dt><dd className="inline">{row.website || "—"}</dd></div>
                  </dl>
                  <p className="mt-3 font-semibold text-indigo">Directors and owners</p>
                  <ul className="mt-1 list-disc pl-5">
                    {people.map((person) => (
                      <li key={person.name}>
                        {person.name} · {ROLE_LABEL[person.role] ?? person.role}
                        {person.ownershipPct ? ` · ${person.ownershipPct}%` : ""} · born {person.dateOfBirth || "—"}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 font-semibold text-indigo">Documents</p>
                  <ul className="mt-1 flex flex-wrap gap-2">
                    {BUSINESS_DOCUMENT_KINDS.map((doc) => {
                      const file = row.documents.find((item) => item.kind === doc.kind);
                      return file ? (
                        <li key={doc.kind}>
                          {canOpenDocuments ? (
                            <a href={`/admin/kyc/business-file/${file.id}`} target="_blank" rel="noreferrer" className="rounded-full border border-indigo px-3 py-1 text-xs font-semibold text-indigo">
                              {doc.label.split(" (")[0]}
                            </a>
                          ) : (
                            <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted">{doc.label.split(" (")[0]}</span>
                          )}
                        </li>
                      ) : (
                        <li key={doc.kind} className="rounded-full border border-border px-3 py-1 text-xs text-muted">
                          {doc.label.split(" (")[0]}: none
                        </li>
                      );
                    })}
                  </ul>
                  <div
                    className={`mt-3 rounded-xl border px-3 py-2 ${
                      row.sanctionsStatus === "clear" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : row.sanctionsStatus === "possible_match" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-amber-200 bg-amber-50 text-amber-900"
                    }`}
                  >
                    <p className="font-semibold">
                      Sanctions:{" "}
                      {row.sanctionsStatus === "clear"
                        ? "no match for the company or its people"
                        : row.sanctionsStatus === "possible_match"
                          ? `${matches.length} possible match${matches.length === 1 ? "" : "es"}`
                          : "not screened yet"}
                      {row.sanctionsCheckedAt ? ` (checked ${row.sanctionsCheckedAt.toISOString().slice(0, 10)})` : ""}
                    </p>
                    {matches.length ? (
                      <ul className="mt-1 list-disc pl-5">
                        {matches.map((match) => (
                          <li key={`${match.subject}-${match.source}-${match.sourceId}`}>
                            {match.subject} ({match.kind}) ↔ {match.listedName} · {match.source.toUpperCase()} {match.sourceId} · score {match.score}
                            {match.programme ? ` · ${match.programme}` : ""}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {canReview ? (
                      <form action={actionRescreenBusinessVerification} className="mt-2">
                        <input type="hidden" name="id" value={row.id} />
                        <button type="submit" className="text-xs font-semibold underline">Screen again</button>
                      </form>
                    ) : null}
                  </div>
                  {row.reviewNote ? (
                    <p className="mt-2 text-muted">
                      Last decision by {row.reviewedBy || "—"}: {row.reviewNote}
                    </p>
                  ) : null}
                  {canReview && row.status !== "verified" ? (
                    <form action={actionReviewBusinessVerification} className="mt-3 space-y-2">
                      <input type="hidden" name="id" value={row.id} />
                      <label className="block text-xs font-semibold text-indigo">
                        Note (sent to the business when asking for more information or rejecting; required to verify over a possible match)
                        <textarea name="note" rows={2} className={input} />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button type="submit" formAction={actionVerifyBusiness} className="rounded-full bg-indigo px-4 py-2 text-xs font-bold text-white" disabled={row.sanctionsStatus === "possible_match" && !canOverrideSanctions}>
                          Verify business
                        </button>
                        <button type="submit" formAction={actionAskBusinessForInfo} className="btn-secondary !px-3 !py-1.5 text-xs">Ask for more information</button>
                        <button type="submit" formAction={actionRejectBusiness} className="btn-secondary !px-3 !py-1.5 text-xs">Reject</button>
                      </div>
                      {row.sanctionsStatus === "possible_match" && !canOverrideSanctions ? (
                        <p className="text-xs text-rose-800">Only an admin with the sanctions override permission can verify a business with possible matches.</p>
                      ) : null}
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </AdminCollapse>
    </div>
  );
}
