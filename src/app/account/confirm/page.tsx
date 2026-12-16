import Link from "next/link";
import { redirect } from "next/navigation";
import { actionConfirmSensitiveStep } from "@/app/account/two-factor-actions";
import { getAccountSession } from "@/lib/accounts";
import { CONFIRM_PATH, TWO_FACTOR_PATH, memberTwoFactorStatus, safeReturnPath } from "@/lib/member-2fa";

export const dynamic = "force-dynamic";
export const metadata = { title: "Confirm it's you" };

type Props = { searchParams: Promise<{ next?: string; error?: string }> };

export default async function ConfirmStepPage({ searchParams }: Props) {
  const params = await searchParams;
  const next = safeReturnPath(params.next);
  const session = await getAccountSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(`${CONFIRM_PATH}?next=${encodeURIComponent(next)}`)}`);
  if (!(await memberTwoFactorStatus(session.id)).enabled) {
    redirect(`${TWO_FACTOR_PATH}?required=1&next=${encodeURIComponent(next)}`);
  }

  return (
    <div className="mx-auto max-w-md px-4 py-14">
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-violet">Account security</p>
      <h1 className="mt-2 font-display text-3xl font-bold text-indigo">Confirm it&apos;s you</h1>
      <p className="mt-2 text-sm text-muted">
        Enter the 6-digit code from your authenticator app. You will go back to the page you were on; submit it again to
        continue.
      </p>
      {params.error ? (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{params.error}</p>
      ) : null}
      <form action={actionConfirmSensitiveStep} className="card-surface mt-6 space-y-3 p-6">
        <input type="hidden" name="next" value={next} />
        <label className="block text-sm font-semibold text-indigo">
          Authenticator code
          <input
            name="code"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            autoFocus
            className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-center font-mono text-lg tracking-[0.3em]"
          />
        </label>
        <button type="submit" className="btn-primary w-full">
          Confirm
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-muted">
        <Link href={next} className="font-semibold text-violet">
          Cancel
        </Link>
      </p>
    </div>
  );
}
