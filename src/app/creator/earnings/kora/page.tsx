import Link from "next/link";
import { redirect } from "next/navigation";
import { actionSaveKoraPayout } from "@/app/creator/earnings/kora/actions";
import { getAccountSession } from "@/lib/accounts";
import { countryCodeFromLocation } from "@/lib/contract-wizard";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { prisma } from "@/lib/db";
import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { decodeKoraDestination, KORA_PAYOUT_METHODS, koraPayoutOptions, maskKoraDestination } from "@/lib/providers/kora-payouts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Payout account · Influrios" };

const inputClass = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo";

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

const NAME_CHECK: Record<string, string> = {
  match: "Kora confirmed the account is in your verified name.",
  gateway_verified: "Kora confirmed the account is in your verified name.",
  mismatch: "The name on this account does not match your verified name. Payouts wait until this is resolved; use an account in your own name or contact support.",
  unchecked: "Kora can't check the account name here automatically. Influrios reviews it before the first payout.",
  cannot_verify: "Kora could not check the account name. Influrios reviews it before the first payout.",
};

export default async function KoraPayoutPage({ searchParams }: Props) {
  // Bank and wallet details are shown and changed only after two-step verification (M8).
  await requireSensitiveStepUp({ returnTo: "/creator/earnings/kora" });
  const params = await searchParams;
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/creator/earnings/kora");
  const creator = await prisma.creator.findUnique({
    where: { userId: account.id },
    select: { id: true, locationCountry: true, payoutGatewayAccounts: { where: { gateway: "kora" }, select: { beneficiaryId: true, nameCheck: true, holderName: true } } },
  });
  if (!creator) redirect("/claim");
  const country = countryCodeFromLocation(creator.locationCountry ?? null) ?? "";
  const countryName = corridorCountryByCode(country)?.name ?? country;
  const methods = KORA_PAYOUT_METHODS[country] ?? [];
  const link = creator.payoutGatewayAccounts[0] ?? null;
  const current = decodeKoraDestination(link?.beneficiaryId);
  const [banks, operators] = await Promise.all([
    methods.includes("bank") ? koraPayoutOptions(country, "bank").catch(() => []) : Promise.resolve([]),
    methods.includes("momo") ? koraPayoutOptions(country, "momo").catch(() => []) : Promise.resolve([]),
  ]);

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div>
        <Link href="/creator/earnings#payouts" className="text-sm font-semibold text-violet hover:underline">
          ← Earnings
        </Link>
        <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Payout account</h1>
        <p className="mt-2 text-sm text-muted">
          Payouts for {countryName || "your country"} go through Kora, to a bank account or mobile money wallet in your own name.
        </p>
      </div>
      {params.error ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">{params.error}</p> : null}
      {params.saved ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">Saved.</p> : null}

      {methods.length === 0 ? (
        <p className="text-sm text-muted">Kora does not pay out in your country. Your payouts are set up on the Earnings page.</p>
      ) : (
        <>
          {current ? (
            <article className="rounded-2xl border border-[#E4EBFF] bg-white p-4 text-sm">
              <h2 className="font-display text-lg font-bold text-indigo">Current payout account</h2>
              <p className="mt-1 text-indigo">
                {maskKoraDestination(current)}
                {link?.holderName ? ` · ${link.holderName}` : ""}
              </p>
              {NAME_CHECK[link?.nameCheck ?? ""] ? (
                <p className={`mt-2 ${link?.nameCheck === "mismatch" ? "text-amber-800" : "text-muted"}`}>{NAME_CHECK[link?.nameCheck ?? ""]}</p>
              ) : null}
            </article>
          ) : null}
          <article className="rounded-2xl border border-[#E4EBFF] bg-white p-4">
            <h2 className="font-display text-lg font-bold text-indigo">{current ? "Change payout account" : "Add payout account"}</h2>
            <p className="mt-1 text-xs text-muted">Changing it checks the account name again before the next payout.</p>
            {methods.includes("bank") ? (
              <form action={actionSaveKoraPayout} className="mt-4 space-y-3">
                <input type="hidden" name="method" value="bank" />
                <h3 className="text-sm font-semibold text-indigo">Bank account</h3>
                <label className="block text-xs font-semibold text-muted">
                  Bank
                  {banks.length ? (
                    <select name="bank" required defaultValue={current?.method === "bank" ? current.code : ""} className={inputClass}>
                      <option value="" disabled>
                        Choose your bank
                      </option>
                      {banks.map((bank) => (
                        <option key={bank.code} value={bank.code}>
                          {bank.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input name="bank" required placeholder="Bank code" className={inputClass} />
                  )}
                </label>
                <label className="block text-xs font-semibold text-muted">
                  Account number
                  <input name="number" required inputMode="numeric" autoComplete="off" className={inputClass} />
                </label>
                <button type="submit" className="btn-primary !px-4 !py-2 text-sm">
                  Save bank account
                </button>
              </form>
            ) : null}
            {methods.includes("momo") ? (
              <form action={actionSaveKoraPayout} className="mt-6 space-y-3 border-t border-[#E4EBFF] pt-4">
                <input type="hidden" name="method" value="momo" />
                <h3 className="text-sm font-semibold text-indigo">Mobile money</h3>
                <label className="block text-xs font-semibold text-muted">
                  Provider
                  {operators.length ? (
                    <select name="operator" required defaultValue={current?.method === "momo" ? current.code : ""} className={inputClass}>
                      <option value="" disabled>
                        Choose your provider
                      </option>
                      {operators.map((operator) => (
                        <option key={operator.code} value={operator.code}>
                          {operator.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input name="operator" required placeholder="Provider code" className={inputClass} />
                  )}
                </label>
                <label className="block text-xs font-semibold text-muted">
                  Mobile money number, with country code
                  <input name="number" required inputMode="tel" autoComplete="tel" className={inputClass} />
                </label>
                <button type="submit" className="btn-primary !px-4 !py-2 text-sm">
                  Save mobile money
                </button>
              </form>
            ) : null}
          </article>
        </>
      )}
    </div>
  );
}
