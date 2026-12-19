import Link from "next/link";
import { actionSetCollaborationStatus } from "@/app/admin/collaborations/actions";
import { hasPermission, type AdminSession } from "@/lib/admin-auth";
import { collaborationStatusChoices, listCollaborations } from "@/lib/collaborations";
import { prisma } from "@/lib/db";
import { getDirectory, indexCreatorsBySlug } from "@/lib/directory";

/**
 * Deals -> Proposals: creator-to-creator proposals before any agreement (formerly its own Proposals page). The
 * proposal rules (plan window, commercial framing choices) are on Plans & features.
 */
export async function ProposalsList({ session }: { session: AdminSession }) {
  const canEdit = hasPermission(session, "collaborations.edit");
  let records: Awaited<ReturnType<typeof listCollaborations>> = [];
  let dbError = false;
  try {
    records = await listCollaborations();
  } catch (error) {
    console.error("admin proposals", error);
    dbError = true;
  }
  const directory = await getDirectory().catch(() => null);
  const bySlug = indexCreatorsBySlug(directory?.creators ?? []);
  const proposalIds = records.map((record) => record.id);
  const agreements = proposalIds.length
    ? await prisma.contractDocument
        .findMany({
          where: { collaborationId: { in: proposalIds } },
          orderBy: { createdAt: "desc" },
          select: { id: true, collaborationId: true, status: true, fundingId: true },
        })
        .catch(() => [])
    : [];
  const agreementByProposal = new Map<string, (typeof agreements)[number]>();
  for (const agreement of agreements) {
    if (agreement.collaborationId && !agreementByProposal.has(agreement.collaborationId)) {
      agreementByProposal.set(agreement.collaborationId, agreement);
    }
  }
  return (
    <>
      <p className="mt-4 max-w-3xl text-sm text-muted">
        Creator-to-creator proposals, before any agreement. Campaign invitations, signed agreements and funding are on the
        other tabs. Proposal rules (the plan window and the commercial framing choices) are on{" "}
        <Link href="/admin/plans#proposal-rules" className="font-semibold text-violet hover:underline">
          Plans &amp; features
        </Link>
        .
      </p>
      {dbError ? <p className="mt-4 text-sm text-amber-800">The database is unavailable, so proposals cannot be listed.</p> : null}
      <div className="mt-6 overflow-x-auto rounded-2xl border border-[#E4EBFF] bg-white">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-[#E4EBFF] text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-3 font-semibold">Proposal</th>
              <th className="px-4 py-3 font-semibold">People</th>
              <th className="px-4 py-3 font-semibold">Agreement</th>
              <th className="px-4 py-3 font-semibold">Proposal status</th>
            </tr>
          </thead>
          <tbody>
            {records.map((record) => {
              const initiator = bySlug.get(record.initiatorSlug);
              const recipient = bySlug.get(record.recipientSlug);
              const agreement = agreementByProposal.get(record.id);
              const nextStatuses = collaborationStatusChoices(record.status);
              const closed = nextStatuses.length <= 1;
              return (
                <tr key={record.id} className="border-b border-[#E4EBFF] last:border-0">
                  <td className="px-4 py-3">
                    <Link href={`/admin/deals/${record.id}`} className="font-semibold text-indigo hover:text-violet">
                      {record.title}
                    </Link>
                    <p className="text-xs text-muted">Framing: {record.commercial || "Not set"}</p>
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {initiator?.displayName ?? record.initiatorSlug} → {recipient?.displayName ?? record.recipientSlug}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {agreement ? (
                      <Link href={`/admin/deals/${agreement.id}`} className="font-semibold text-violet hover:underline">
                        {agreement.status}
                        {agreement.fundingId ? " · funding linked" : " · no funding yet"}
                      </Link>
                    ) : (
                      <span className="text-muted">No agreement yet</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {closed ? (
                      <p className="text-xs text-muted">{record.status}. This proposal is closed.</p>
                    ) : (
                      <form action={actionSetCollaborationStatus} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="id" value={record.id} />
                        <label className="text-xs text-muted">
                          Reason
                          <input
                            name="reason"
                            required
                            minLength={8}
                            aria-label={`Reason for changing ${record.title}`}
                            disabled={!canEdit}
                            className="mt-1 block w-40 rounded-lg border border-border px-2 py-1 text-xs"
                          />
                        </label>
                        <label className="text-xs text-muted">
                          Next status
                          <select name="status" defaultValue={record.status} disabled={!canEdit} className="mt-1 block rounded-lg border border-border px-2 py-1">
                            {nextStatuses.map((status) => (
                              <option key={status} value={status}>
                                {status}
                              </option>
                            ))}
                          </select>
                        </label>
                        {canEdit ? (
                          <button type="submit" className="text-xs font-semibold text-violet">
                            Update proposal
                          </button>
                        ) : null}
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
            {records.length === 0 && !dbError ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-muted">
                  No creator-to-creator proposals yet. Signed campaign agreements are on the Agreements tab.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  );
}
