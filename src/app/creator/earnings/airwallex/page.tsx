import Link from "next/link";
import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { redirect } from "next/navigation";
import { actionAcceptAirwallexTerms, actionContinueAirwallexIdentity, actionSaveAirwallexBank } from "@/app/creator/earnings/airwallex/actions";
import { getAccountSession } from "@/lib/accounts";
import { prisma } from "@/lib/db";
import { airwallexBankForm, airwallexOnboardingState, refreshAirwallexAccountStatus } from "@/lib/providers/airwallex-onboarding";

export const dynamic = "force-dynamic";
export const metadata = { title: "Payout account · Influrios" };

const inputClass = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo";

type Props = { searchParams: Promise<{ saved?: string; error?: string; returned?: string }> };

const STEPS = [
  { id: "identity", label: "Identity" },
  { id: "terms", label: "Terms" },
  { id: "bank", label: "Bank account" },
  { id: "done", label: "Ready" },
] as const;

const NAME_CHECK: Record<string, string> = {
  match: "Airwallex confirmed the account is in your name.",
  mismatch: "Airwallex could not match the account name to your verified name. Payouts wait until this is resolved; contact support.",
  cannot_verify: "Airwallex could not check the account name with your bank. Payouts can go ahead.",
  unchecked: "",
};

export default async function AirwallexPayoutPage({ searchParams }: Props) {
  // Bank, identity and verification details are shown and changed only after two-step verification (M8).
  await requireSensitiveStepUp({ returnTo: "/creator/earnings/airwallex" });
  const params = await searchParams;
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/creator/earnings/airwallex");
  const creator = await prisma.creator.findUnique({ where: { userId: account.id }, select: { id: true } });
  if (!creator) redirect("/claim");
  // Returning from Airwallex's identity check, or an account still in review: read its status first.
  let state = await airwallexOnboardingState(creator.id);
  if (state.accountId && (params.returned || state.accountStatus !== "VERIFIED")) {
    await refreshAirwallexAccountStatus(creator.id).catch(() => null);
    state = await airwallexOnboardingState(creator.id);
  }
  const form = state.step === "bank" ? await airwallexBankForm(creator.id) : null;
  const current = STEPS.findIndex((step) => step.id === state.step);

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div>
        <Link href="/creator/earnings#payouts" className="text-sm font-semibold text-violet hover:underline">
          ← Earnings
        </Link>
        <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Payout account</h1>
        <p className="mt-2 text-sm text-muted">
          Payouts for {state.countryName || "your country"} go through Airwallex, to a bank account in your own name
          {state.currency ? ` in ${state.currency}` : ""}.
        </p>
      </div>
      <ol className="flex flex-wrap gap-2 text-xs font-semibold">
        {STEPS.map((step, index) => (
          <li
            key={step.id}
            className={`rounded-full px-3 py-1 ${index < current ? "bg-emerald-50 text-emerald-800" : index === current ? "bg-violet text-white" : "bg-[#f1f3f9] text-muted"}`}
          >
            {index + 1}. {step.label}
          </li>
        ))}
      </ol>
      {params.saved ? <p className="text-sm font-semibold text-emerald-700">Saved.</p> : null}
      {params.error ? <p className="text-sm font-semibold text-amber-800">{params.error}</p> : null}

      <article className="rounded-2xl border border-[#E4EBFF] bg-white p-5">
        <p className="text-sm text-indigo">{state.message}</p>

        {state.step === "identity" && state.mode === "ledger" ? (
          <Link href="/dashboard/kyc" className="btn-primary mt-4 inline-flex !px-4 !py-2 text-sm">
            Go to Identity KYC
          </Link>
        ) : null}
        {state.step === "identity" && state.mode === "full" ? (
          <form action={actionContinueAirwallexIdentity} className="mt-4">
            <button type="submit" className="btn-primary !px-4 !py-2 text-sm">
              Continue the Airwallex identity check
            </button>
          </form>
        ) : null}

        {state.step === "terms" ? (
          <form action={actionAcceptAirwallexTerms} className="mt-4 space-y-3">
            <p className="text-sm text-muted">
              {state.mode === "ledger"
                ? `Your payout account is opened in your verified name, ${state.legalName}. Influrios holds collaboration money and Airwallex pays it to your bank.`
                : "Airwallex opens an account in your name and checks your identity. You are taken to Airwallex to finish."}
            </p>
            <label className="flex items-start gap-2 text-sm text-indigo">
              <input type="checkbox" name="agree" value="1" required className="mt-1" />
              <span>
                I have read and accept the{" "}
                <a href={state.termsUrl} target="_blank" rel="noopener" className="font-semibold text-violet hover:underline">
                  {state.mode === "ledger" ? "Airwallex Global Recipient Agreement" : "Airwallex terms of service"}
                </a>
                . Airwallex records when and from where I accepted.
              </span>
            </label>
            <button type="submit" className="btn-primary !px-4 !py-2 text-sm">
              Accept and open my payout account
            </button>
          </form>
        ) : null}

        {state.step === "bank" ? (
          form?.ok ? (
            <form action={actionSaveAirwallexBank} className="mt-4 space-y-3">
              <p className="text-sm text-muted">
                Account name: <span className="font-semibold text-indigo">{state.legalName}</span>. The account must be in this name;
                Airwallex checks it before saving.
              </p>
              {form.fields.map((field) =>
                field.kind === "select" ? (
                  <label key={field.path} className="block text-xs font-semibold text-muted">
                    {field.label}
                    {field.required ? "" : " (optional)"}
                    <select name={field.path} required={field.required} defaultValue={field.defaultValue} className={inputClass}>
                      <option value="">Choose…</option>
                      {field.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label key={field.path} className="block text-xs font-semibold text-muted">
                    {field.label}
                    {field.required ? "" : " (optional)"}
                    <input name={field.path} required={field.required} defaultValue={field.defaultValue} placeholder={field.placeholder} className={inputClass} />
                    {field.description && field.description !== field.label ? <span className="mt-1 block font-normal">{field.description}</span> : null}
                  </label>
                ),
              )}
              <button type="submit" className="btn-primary !px-4 !py-2 text-sm">
                Check and save bank account
              </button>
            </form>
          ) : (
            <p className="mt-3 text-sm text-amber-800">{form?.error ?? "The bank form could not be loaded. Try again shortly."}</p>
          )
        ) : null}

        {state.step === "done" ? (
          <div className="mt-3 space-y-1 text-sm">
            <p className="text-indigo">Bank account saved for {state.legalName || "you"}.</p>
            {NAME_CHECK[state.nameCheck] ? <p className={state.nameCheck === "mismatch" ? "text-amber-800" : "text-muted"}>{NAME_CHECK[state.nameCheck]}</p> : null}
            <Link href="/creator/earnings#payouts" className="btn-secondary mt-3 inline-flex !px-4 !py-2 text-sm">
              Back to earnings
            </Link>
          </div>
        ) : null}
      </article>
    </div>
  );
}
