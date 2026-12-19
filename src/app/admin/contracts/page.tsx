import Link from "next/link";
import { actionSaveContractTemplate, actionSetContractAiSwitch } from "@/app/admin/contracts/actions";
import { productSwitch } from "@/lib/product-switches";
import { repairSignedAgreements } from "@/lib/signed-funding-apply";
import { canAccessModule, hasPermission } from "@/lib/admin-auth";
import { requireAnyAdminModule } from "@/app/admin/guard";
import { DealSettingsNotice, MilestoneTemplatesSection } from "@/app/admin/marketplace/deal-settings";
import { SigningPanel } from "@/app/admin/signing/signing-panel";
import { CONTRACT_VARIABLES, ensureContractTemplate } from "@/lib/contract-document";

export const dynamic = "force-dynamic";
export const metadata = { title: "Contracts · Admin" };

type Props = { searchParams: Promise<{ tab?: string; error?: string; saved?: string; mktSaved?: string; mktError?: string }> };

/**
 * Contracts: the agreement and milestone templates, and how agreements are signed. Every agreement, including the
 * ones awaiting a signature, is on Deals.
 */
export default async function AdminContractsPage({ searchParams }: Props) {
  const session = await requireAnyAdminModule(["contracts", "signing"]);
  const params = await searchParams;
  const canTemplates = canAccessModule(session, "contracts");
  const canSigning = canAccessModule(session, "signing");
  const tab = (params.tab === "signing" && canSigning) || !canTemplates ? "signing" : "templates";
  const dealParams = { mktSaved: params.mktSaved, mktError: params.mktError };

  return (
    <div>
      <h1 className="font-display text-3xl font-bold text-indigo">Contracts</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        The agreement template, default milestones, and how agreements are signed. Every agreement, signed or awaiting a
        signature, is on{" "}
        <Link href="/admin/deals" className="font-semibold text-violet hover:underline">
          Deals
        </Link>
        {" "}(filter Awaiting signature). A business or influencer cannot delete a contract; an unused draft can be deleted
        and a sent agreement voided from Deals, so the PDF and signatures stay on record.
      </p>
      <nav className="mt-4 flex gap-2" aria-label="Contract sections">
        {canTemplates ? (
          <Link href="/admin/contracts" className={`rounded-full px-4 py-2 text-sm font-bold ${tab === "templates" ? "bg-[#5836D6] text-white" : "bg-white text-indigo"}`}>
            Templates
          </Link>
        ) : null}
        {canSigning ? (
          <Link href="/admin/contracts?tab=signing" className={`rounded-full px-4 py-2 text-sm font-bold ${tab === "signing" ? "bg-[#5836D6] text-white" : "bg-white text-indigo"}`}>
            Signing
          </Link>
        ) : null}
      </nav>
      {tab === "signing" ? <SigningPanel session={session} params={{ saved: params.saved, error: params.error }} /> : <TemplatesTab session={session} params={params} dealParams={dealParams} />}
    </div>
  );
}

async function TemplatesTab({
  session,
  params,
  dealParams,
}: {
  session: Awaited<ReturnType<typeof requireAnyAdminModule>>;
  params: { saved?: string; error?: string };
  dealParams: { mktSaved?: string; mktError?: string };
}) {
  await repairSignedAgreements().catch(() => 0);
  const canEdit = hasPermission(session, "contracts.templates");
  const template = await ensureContractTemplate().catch(() => null);
  const aiOn = await productSwitch("contract_ai_tailor").catch(() => false);
  return (
    <>
      {params.saved ? (
        <p className="mt-3 text-sm font-semibold text-emerald-700">{params.saved === "ai-switch" ? "AI suggestions switch saved." : "Template saved."}</p>
      ) : null}
      {params.error ? <p className="mt-3 text-sm font-semibold text-amber-800">{params.error}</p> : null}
      <section className="mt-8">
        <h2 className="font-display text-xl font-bold text-indigo">Agreement template</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Variables in double braces are filled when a contract is sent. The PDF is stored on each party&apos;s account.
        </p>
        <form action={actionSaveContractTemplate} className="mt-4 space-y-3">
          <label className="block text-sm font-semibold text-indigo">
            Agreement
            <textarea
              name="body"
              required
              rows={18}
              defaultValue={template?.body ?? ""}
              disabled={!canEdit}
              className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-mono text-xs font-normal"
            />
          </label>
          <p className="text-xs text-muted">Variables: {CONTRACT_VARIABLES.map((key) => `{{${key}}}`).join(", ")}</p>
          {canEdit ? (
            <button type="submit" className="btn-primary !py-2 text-sm">
              Save template
            </button>
          ) : (
            <p className="text-sm text-muted">This access level can view the template. Editing needs the template permission.</p>
          )}
        </form>
      </section>
      <form action={actionSetContractAiSwitch} className="mt-8 flex flex-wrap items-center gap-3 rounded-2xl border border-[#E4EBFF] bg-white p-4 text-sm">
        <label className="flex items-center gap-2 font-semibold text-indigo">
          <input type="checkbox" name="on" defaultChecked={aiOn} disabled={!canEdit} className="accent-violet" />
          AI wording suggestions on contract drafts
        </label>
        <span className="text-xs text-muted">
          Adds Tailor this draft and Save as workspace template. Suggestions never sign or send anything; the
          member chooses whether to accept each one.
        </span>
        {canEdit ? (
          <button type="submit" className="btn-secondary !py-1.5 text-xs">
            Save
          </button>
        ) : null}
      </form>
      {canAccessModule(session, "marketplace") ? (
        <div className="mt-8 space-y-4">
          <DealSettingsNotice params={dealParams} />
          <MilestoneTemplatesSection session={session} params={dealParams} />
        </div>
      ) : null}
    </>
  );
}
