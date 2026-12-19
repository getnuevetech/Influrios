import { actionDeleteContractDocument, actionVoidContractDocument } from "@/app/admin/contracts/actions";
import { contractMayBeDeleted, contractMayBeVoided } from "@/lib/signed-funding";

/** Delete an unused draft or void a sent agreement, from the Deals list (formerly the queue on Contracts). */
export function AgreementCleanupForms({ id, status, fundingId }: { id: string; status: string; fundingId?: string | null }) {
  const canDeleteDraft = contractMayBeDeleted(status);
  const canVoid = contractMayBeVoided(status, fundingId);
  if (!canDeleteDraft && !canVoid) return null;
  return (
    <div className="mt-2 flex flex-wrap items-end gap-4">
      {canDeleteDraft ? (
        <form action={actionDeleteContractDocument} className="flex items-center gap-2">
          <input type="hidden" name="id" value={id} />
          <label className="flex items-center gap-1 text-[11px] text-muted">
            <input type="checkbox" name="confirm" className="accent-rose-600" />
            Delete this unused draft
          </label>
          <button type="submit" className="text-[11px] font-semibold text-rose-700">
            Delete draft
          </button>
        </form>
      ) : null}
      {canVoid ? (
        <form action={actionVoidContractDocument} className="flex items-center gap-2">
          <input type="hidden" name="id" value={id} />
          <input name="reason" required minLength={8} placeholder="Void reason" className="w-40 rounded border border-border px-1 py-1 text-[11px]" aria-label="Void reason" />
          <button type="submit" className="text-[11px] font-semibold text-rose-700">
            Void agreement
          </button>
        </form>
      ) : null}
    </div>
  );
}
