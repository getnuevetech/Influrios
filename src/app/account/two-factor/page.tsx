import Link from "next/link";
import { redirect } from "next/navigation";
import { actionConfirmMemberAuthenticator, actionReplaceMemberAuthenticator } from "@/app/account/two-factor-actions";
import { AuthenticatorSetup } from "@/components/admin-authenticator-setup";
import { getAccountSession } from "@/lib/accounts";
import { TWO_FACTOR_PATH, beginMemberEnrollment, memberTwoFactorStatus, safeReturnPath } from "@/lib/member-2fa";

export const dynamic = "force-dynamic";
export const metadata = { title: "Two-step verification" };

type Props = { searchParams: Promise<{ next?: string; error?: string; setup?: string; required?: string; enabled?: string }> };

const codeInput = "mt-1 block w-36 rounded-lg border border-border px-3 py-2 text-center font-mono text-lg tracking-[0.3em] text-indigo";

export default async function TwoFactorPage({ searchParams }: Props) {
  const params = await searchParams;
  const session = await getAccountSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(TWO_FACTOR_PATH)}`);
  const next = params.next ? safeReturnPath(params.next) : "";
  const status = await memberTwoFactorStatus(session.id);
  const setup = !status.enabled && (params.setup || params.required) ? await beginMemberEnrollment(session.id) : null;

  return (
    <div className="mx-auto max-w-xl space-y-5 px-4 py-14">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-violet">Account security</p>
        <h1 className="mt-2 font-display text-3xl font-bold text-indigo">Two-step verification</h1>
        <p className="mt-2 text-sm text-muted">
          Influrios asks for a code from an authenticator app on your phone before anything sensitive: payments and funding,
          payouts and bank details, plan billing, signing agreements, identity checks, and changes to your personal or
          contact details.
        </p>
      </div>

      {params.required && !status.enabled ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Set up two-step verification to continue. It takes about a minute.
        </p>
      ) : null}
      {params.error ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{params.error}</p>
      ) : null}
      {params.enabled ? (
        <p className="rounded-xl bg-[#EAF8F2] px-3 py-2 text-sm font-semibold text-[#087B5A]">
          Two-step verification is on.{next ? " Go back and submit again to continue." : ""}
        </p>
      ) : null}

      <section className="card-surface space-y-4 p-5">
        {status.enabled ? (
          <>
            <p className="text-sm text-indigo">
              <span className="font-semibold">On</span>
              {status.enabledAt
                ? ` since ${new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(status.enabledAt)}`
                : ""}
              .
            </p>
            {next ? (
              <Link href={next} className="btn-primary inline-flex w-fit !py-2 text-sm">
                Continue
              </Link>
            ) : null}
            <form action={actionReplaceMemberAuthenticator} className="flex flex-wrap items-end gap-3 border-t border-border pt-4">
              <label className="text-xs font-semibold text-muted">
                New phone? Enter a current code to set it up again
                <input name="code" required inputMode="numeric" autoComplete="one-time-code" maxLength={7} className={codeInput} />
              </label>
              <button type="submit" className="btn-secondary !py-2 text-sm">
                Move to a new phone
              </button>
            </form>
            <p className="text-xs text-muted">Lost your phone? Contact Influrios support to reset it after we confirm it is you.</p>
          </>
        ) : setup ? (
          <>
            <AuthenticatorSetup url={setup.url} secret={setup.secret} />
            <form action={actionConfirmMemberAuthenticator} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="next" value={next} />
              <label className="text-xs font-semibold text-muted">
                6-digit code
                <input name="code" required inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus className={codeInput} />
              </label>
              <button type="submit" className="btn-primary !py-2 text-sm">
                Turn on
              </button>
            </form>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">Not set up yet. You need it before any payment, payout or change to sensitive details.</p>
            <Link href={`${TWO_FACTOR_PATH}?setup=1`} className="btn-primary inline-flex w-fit !py-2 text-sm">
              Set up authenticator
            </Link>
          </>
        )}
      </section>
    </div>
  );
}
