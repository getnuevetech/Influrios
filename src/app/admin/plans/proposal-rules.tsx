import Link from "next/link";
import { actionSaveCollaborationSettings } from "@/app/admin/collaborations/actions";
import { getCollaborationSettings } from "@/lib/collaborations";

const inputClass = "mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal";

/** Plans & features: the rules for creator-to-creator proposals (moved from the Proposals page). */
export async function ProposalRulesForm({ canEdit }: { canEdit: boolean }) {
  const settings = await getCollaborationSettings().catch(() => null);
  return (
    <div id="proposal-rules">
      {settings ? (
        <form action={actionSaveCollaborationSettings} className="mt-6 space-y-3 rounded-2xl border border-[#E4EBFF] bg-white p-5">
          <h2 className="font-display text-lg font-bold text-indigo">Proposal rules</h2>
          <label className="block text-sm font-semibold text-indigo">
            Days that count toward the plan limit
            <input
              name="windowDays"
              type="number"
              min={1}
              max={365}
              defaultValue={settings.windowDays}
              disabled={!canEdit}
              className={inputClass}
            />
            <span className="mt-1 block text-xs font-normal text-muted">
              A sent proposal inside this many days counts toward{" "}
              <Link href="/admin/plans" className="font-semibold text-violet">
                the plan&apos;s &ldquo;Proposals per window&rdquo; limit
              </Link>
              . This does not set a contract fee.
            </span>
          </label>
          <label className="block text-sm font-semibold text-indigo">
            Choices for Commercial framing
            <textarea
              name="commercialOptions"
              rows={5}
              defaultValue={settings.commercialOptions}
              disabled={!canEdit}
              className={inputClass}
            />
            <span className="mt-1 block text-xs font-normal text-muted">
              One choice per line, up to 12 lines of 80 characters. These are the options on Propose a collaboration.
              They are not the gross amount or the milestone split on a signed agreement.
            </span>
          </label>
          {canEdit ? (
            <button type="submit" className="btn-primary w-fit">
              Save proposal rules
            </button>
          ) : null}
        </form>
      ) : null}
      {!settings ? <p className="text-sm text-amber-800">Proposal rules are unavailable.</p> : null}
    </div>
  );
}
