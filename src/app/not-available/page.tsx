import Link from "next/link";
import { actionChooseCountry, actionJoinWaitlist } from "@/app/not-available/actions";
import { AccountAccessFrame } from "@/components/auth/access-frame";
import { CountrySelect } from "@/components/country-select";
import { countryByCode } from "@/lib/countries";
import { launchCountryCode, launchStatusOf } from "@/lib/launch-countries";
import { visitorCountry } from "@/lib/visitor-country";
import { renderWording } from "@/lib/wording/render";
import { getWording } from "@/lib/wording/store";

export const dynamic = "force-dynamic";
export const metadata = { title: "Coming to your country", robots: { index: false } };

type Props = { searchParams: Promise<{ next?: string; country?: string; joined?: string; name?: string; error?: string }> };

const input = "mt-1 w-full rounded-xl border border-[#E4E9F5] px-3 py-3 text-sm font-normal outline-none focus:border-violet";

export default async function NotAvailablePage({ searchParams }: Props) {
  const params = await searchParams;
  const next = params.next && params.next.startsWith("/") && !params.next.startsWith("//") ? params.next : "/";
  const visitor = await visitorCountry();
  const asked = launchCountryCode(params.country);
  const code = (asked && countryByCode(asked) ? asked : null) ?? visitor.code;
  const name = countryByCode(code)?.name ?? "";
  const status = code ? await launchStatusOf(code) : null;
  const wording = await getWording();
  const say = (key: string, values: Record<string, string> = {}) => renderWording(wording[key] ?? "", values);
  // The visitor's country is open after all (they chose another, or it went live): carry on.
  const open = Boolean(code) && status !== "off";

  return (
    <AccountAccessFrame>
      <div>
        <h1 className="font-display text-4xl font-bold leading-tight text-[#1B1464]">
          {name ? say("availability.title", { country: name }) : say("availability.unknownTitle")}
        </h1>
        <p className="mt-4 max-w-xl text-base text-[#475467]">{say("availability.body", { country: name || "your country" })}</p>
        <p className="mt-6 text-sm text-[#667085]">
          <Link href="/" className="font-semibold text-[#6D4AFF] underline">
            Look around Influrios
          </Link>
        </p>
      </div>
      <div className="rounded-[28px] bg-white p-6 shadow-sm ring-1 ring-[#E7ECF5]">
        {open ? (
          <div>
            <h2 className="font-display text-2xl font-bold text-[#1B1464]">Influrios is open in {name}</h2>
            <Link href={next} className="mt-4 inline-block rounded-xl bg-[#6D4AFF] px-5 py-3 text-sm font-semibold text-white">
              Continue
            </Link>
          </div>
        ) : params.joined ? (
          <div role="status">
            <h2 className="font-display text-2xl font-bold text-[#1B1464]">You&apos;re on the list</h2>
            <p className="mt-2 text-sm text-[#475467]">
              {say("availability.thanks", { name: (params.name ?? "").slice(0, 60) || "there", country: name || "your country" })}
            </p>
          </div>
        ) : (
          <form action={actionJoinWaitlist} className="space-y-4">
            <input type="hidden" name="next" value={next} />
            {params.error ? <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">{params.error}</p> : null}
            <label className="block text-sm font-semibold text-[#1B1464]">
              Name
              <input name="name" required maxLength={120} autoComplete="name" className={input} />
            </label>
            <label className="block text-sm font-semibold text-[#1B1464]">
              Email
              <input name="email" type="email" required maxLength={254} autoComplete="email" className={input} />
            </label>
            <label className="block text-sm font-semibold text-[#1B1464]">
              Country
              <CountrySelect name="country" valueKind="code" required defaultValue={code ?? ""} className={input} />
            </label>
            <label className="block text-sm font-semibold text-[#1B1464]">
              I am
              <select name="audience" defaultValue="influencer" className={input}>
                <option value="influencer">An influencer</option>
                <option value="business">A business</option>
              </select>
            </label>
            {/* Left empty by people; bots fill it. */}
            <div aria-hidden="true" className="hidden">
              <label>
                Website
                <input name="website" tabIndex={-1} autoComplete="off" />
              </label>
            </div>
            <button type="submit" className="w-full rounded-xl bg-[#6D4AFF] py-3 text-sm font-semibold text-white">
              {say("availability.button")}
            </button>
            <p className="text-xs text-[#667085]">{say("availability.privacy")}</p>
          </form>
        )}
        {!open && !params.joined ? (
          <details className="mt-6 text-sm text-[#475467]">
            <summary className="cursor-pointer font-semibold text-[#6D4AFF]">Not in {name || "this country"}? Choose your country</summary>
            <form action={actionChooseCountry} className="mt-3 flex flex-wrap items-end gap-2">
              <input type="hidden" name="next" value={next} />
              <label className="block flex-1 text-xs font-semibold text-[#667085]">
                Your country
                <CountrySelect name="country" valueKind="code" required className={input} />
              </label>
              <button type="submit" className="rounded-xl border border-[#E4E9F5] px-4 py-3 text-sm font-semibold text-[#1B1464]">
                Continue
              </button>
            </form>
            <p className="mt-2 text-xs text-[#667085]">Your ID check must match the country you choose.</p>
          </details>
        ) : null}
      </div>
    </AccountAccessFrame>
  );
}
