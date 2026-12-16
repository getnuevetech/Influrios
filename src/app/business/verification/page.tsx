import Link from "next/link";
import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { redirect } from "next/navigation";
import { actionSubmitBusinessVerification } from "@/app/business/verification/actions";
import { CountrySelect } from "@/components/country-select";
import { getAccountSession } from "@/lib/accounts";
import { getWorkspace } from "@/lib/business";
import { BUSINESS_DOCUMENT_KINDS, loadBusinessVerification, type BusinessPerson } from "@/lib/business-verification";

export const dynamic = "force-dynamic";
export const metadata = { title: "Business verification" };

const STATUS: Record<string, { title: string; detail: string; tone: string }> = {
  draft: { title: "Not started", detail: "Verify your business to fund collaborations.", tone: "border-border bg-white text-indigo" },
  submitted: { title: "In review", detail: "We are reviewing your business. You will be notified when it is done, usually within two business days.", tone: "border-sky-200 bg-sky-50 text-sky-900" },
  needs_info: { title: "More information needed", detail: "", tone: "border-amber-200 bg-amber-50 text-amber-900" },
  verified: { title: "Verified", detail: "Your business is verified. You can fund collaborations.", tone: "border-emerald-200 bg-emerald-50 text-emerald-900" },
  rejected: { title: "Not verified", detail: "", tone: "border-rose-200 bg-rose-50 text-rose-900" },
};

const input = "mt-1 w-full rounded-xl border border-border px-3 py-2 text-sm font-normal";

export default async function BusinessVerificationPage({ searchParams }: { searchParams: Promise<{ submitted?: string; error?: string }> }) {
  // Bank, identity and verification details are shown and changed only after two-step verification (M8).
  await requireSensitiveStepUp({ returnTo: "/business/verification" });
  const params = await searchParams;
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/business/verification");
  if (account.role !== "BUSINESS" && account.role !== "AGENCY") redirect("/creator");
  const workspace = await getWorkspace(account.id);
  const row = await loadBusinessVerification(workspace.businessId).catch(() => null);
  const status = row?.status ?? "draft";
  const banner = STATUS[status] ?? STATUS.draft!;
  const people = ((row?.peopleJson as BusinessPerson[] | undefined) ?? []).slice(0, 4);
  const editable = status === "draft" || status === "needs_info";
  const hasDoc = (kind: string) => (row?.documents ?? []).some((doc) => doc.kind === kind);

  return (
    <div className="mx-auto max-w-2xl">
      <Link href="/business/home" className="text-sm font-semibold text-violet hover:underline">
        ← Dashboard
      </Link>
      <h1 className="mt-2 font-display text-3xl font-bold">Business verification</h1>
      <p className="mt-2 text-sm text-muted">
        Before your business funds a collaboration, we confirm who it is and who runs and owns it. This protects the influencers you
        work with and is required by our payment partners. Your documents are stored encrypted and only our compliance team sees them.
      </p>
      <div className={`mt-4 rounded-2xl border px-4 py-3 text-sm ${banner.tone}`}>
        <p className="font-semibold">{banner.title}</p>
        <p className="mt-1">{status === "needs_info" || status === "rejected" ? row?.reviewNote || banner.detail : banner.detail}</p>
      </div>
      {params.submitted ? <p className="mt-4 text-sm font-semibold text-emerald-700">Thank you. Your business verification was submitted.</p> : null}
      {params.error ? <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">{params.error}</p> : null}

      {editable ? (
        <form action={actionSubmitBusinessVerification} className="mt-6 space-y-6 rounded-3xl border border-[#E6ECF7] bg-white p-6">
          <fieldset className="space-y-4">
            <legend className="font-display text-lg font-bold text-indigo">Company</legend>
            <label className="block text-sm font-semibold text-indigo">
              Legal company name
              <input name="legalName" required defaultValue={row?.legalName ?? workspace.name} className={input} />
            </label>
            <label className="block text-sm font-semibold text-indigo">
              Trading name (if different)
              <input name="tradingName" defaultValue={row?.tradingName ?? ""} className={input} />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-indigo">
                Registration number
                <input name="registrationNumber" required defaultValue={row?.registrationNumber ?? ""} placeholder="e.g. RC 1234567, 12-3456789" className={input} />
              </label>
              <label className="block text-sm font-semibold text-indigo">
                Country of registration
                <CountrySelect name="countryCode" valueKind="code" required defaultValue={row?.countryCode ?? ""} />
              </label>
            </div>
            <label className="block text-sm font-semibold text-indigo">
              Registered address
              <input name="addressLine1" required defaultValue={row?.addressLine1 ?? ""} placeholder="Street and number" className={input} />
            </label>
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="block text-sm font-semibold text-indigo">
                City
                <input name="city" required defaultValue={row?.city ?? ""} className={input} />
              </label>
              <label className="block text-sm font-semibold text-indigo">
                State / region
                <input name="region" defaultValue={row?.region ?? ""} className={input} />
              </label>
              <label className="block text-sm font-semibold text-indigo">
                Postal code
                <input name="postalCode" defaultValue={row?.postalCode ?? ""} className={input} />
              </label>
            </div>
            <label className="block text-sm font-semibold text-indigo">
              Website
              <input name="website" type="url" defaultValue={row?.website ?? ""} placeholder="https://" className={input} />
            </label>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="font-display text-lg font-bold text-indigo">Directors and owners</legend>
            <p className="text-sm text-muted">List every director, and anyone who owns 25% or more of the company.</p>
            {[0, 1, 2, 3].map((index) => {
              const person = people[index];
              return (
                <div key={index} className="grid gap-3 rounded-2xl border border-border p-3 sm:grid-cols-[2fr_1.2fr_1.3fr_0.8fr]">
                  <label className="block text-xs font-semibold text-indigo">
                    Full name
                    <input name={`person${index}_name`} required={index === 0} defaultValue={person?.name ?? ""} className={input} />
                  </label>
                  <label className="block text-xs font-semibold text-indigo">
                    Date of birth
                    <input name={`person${index}_dob`} type="date" defaultValue={person?.dateOfBirth ?? ""} className={input} />
                  </label>
                  <label className="block text-xs font-semibold text-indigo">
                    Role
                    <select name={`person${index}_role`} defaultValue={person?.role ?? "director"} className={input}>
                      <option value="director">Director</option>
                      <option value="owner">Owner (25%+)</option>
                      <option value="director_owner">Director and owner</option>
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-indigo">
                    Owns %
                    <input name={`person${index}_pct`} inputMode="decimal" defaultValue={person?.ownershipPct ?? ""} className={input} />
                  </label>
                </div>
              );
            })}
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="font-display text-lg font-bold text-indigo">Documents</legend>
            <p className="text-sm text-muted">JPG, PNG, WEBP or PDF, up to 8 MB each.</p>
            {BUSINESS_DOCUMENT_KINDS.map((doc) => (
              <label key={doc.kind} className="block text-sm font-semibold text-indigo">
                {doc.label}
                {doc.required ? "" : " (optional)"}
                {hasDoc(doc.kind) ? <span className="ml-2 text-xs font-normal text-emerald-700">Uploaded. Choose a file only to replace it.</span> : null}
                <input
                  name={`doc_${doc.kind}`}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  required={doc.required && !hasDoc(doc.kind)}
                  className="mt-1 block w-full text-sm font-normal"
                />
              </label>
            ))}
          </fieldset>

          <button type="submit" className="w-full rounded-full bg-indigo px-5 py-3 text-sm font-bold text-white">
            Submit for verification
          </button>
        </form>
      ) : row ? (
        <div className="mt-6 rounded-3xl border border-[#E6ECF7] bg-white p-6 text-sm">
          <p className="font-semibold text-indigo">{row.legalName}</p>
          <p className="mt-1 text-muted">
            {row.registrationNumber} · {row.countryCode} · {[row.addressLine1, row.city, row.region, row.postalCode].filter(Boolean).join(", ")}
          </p>
          <p className="mt-3 text-muted">{people.map((person) => person.name).join(", ")}</p>
        </div>
      ) : null}
    </div>
  );
}
