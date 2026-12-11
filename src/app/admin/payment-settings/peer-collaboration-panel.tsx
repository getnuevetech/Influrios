import { actionSavePeerSettings } from "@/app/admin/payment-settings/actions";
import { AdminCollapse } from "@/components/admin-collapse";
import { getPeerSettings, PEER_CURRENCY } from "@/lib/peer-collaboration";

/** Fees & policies: how a paired collaboration between influencers (no business) is valued and its fees shared. */
export async function PeerCollaborationPanel({ canManage }: { canManage: boolean }) {
  const settings = await getPeerSettings();
  const minimum = (settings.minimumValueCents[PEER_CURRENCY] ?? 0) / 100;
  return (
    <div className="mx-auto max-w-5xl">
      <AdminCollapse
        title="Paired collaborations (influencers only)"
        subtitle={`Valued at least ${minimum.toLocaleString("en-US")} ${PEER_CURRENCY} · fees shared ${settings.splitMethod === "equal" ? "equally" : "by audience"}`}
      >
        <div className="space-y-3 text-sm">
          <p className="text-muted">
            When 2–3 influencers collaborate with no business paying, the collaboration is valued (never charged) so the value-based fees can be worked out.
            Its fees are the <span className="font-semibold">Paired Collaboration Fee</span> and the <span className="font-semibold">Paired Platform Fee</span> fee rules
            above (payer: Split). Each member pays their share when they sign. Members can agree a different split; if anyone disagrees, the default below applies.
          </p>
          <form action={actionSavePeerSettings} className="grid gap-3 sm:grid-cols-2">
            <label className="block font-semibold text-indigo">
              Minimum value ({PEER_CURRENCY})
              <input name="minimumValue" type="number" min={0} step={1} defaultValue={minimum} disabled={!canManage} className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-normal" />
              <span className="mt-1 block text-xs font-normal text-muted">The value used when the opportunity report&apos;s estimate is lower.</span>
            </label>
            <label className="block font-semibold text-indigo">
              Default fee split
              <select name="splitMethod" defaultValue={settings.splitMethod} disabled={!canManage} className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-normal">
                <option value="audience">By audience (fair: square-root weighting, nobody under half an equal share)</option>
                <option value="equal">Equally</option>
              </select>
            </label>
            {canManage ? (
              <button type="submit" className="btn-primary w-fit">
                Save
              </button>
            ) : null}
          </form>
        </div>
      </AdminCollapse>
    </div>
  );
}
