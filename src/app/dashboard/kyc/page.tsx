import Link from "next/link";
import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { actionSubmitDocumentKyc, actionSubmitKoraKyc } from "@/app/dashboard/kyc/actions";
import { koraIdTypesFor } from "@/lib/providers/kora-identity";
import { getCreatorSessionDraft } from "@/lib/claim";
import { countryCodeFromLocation } from "@/lib/contract-wizard";
import { corridorCountryByCode } from "@/lib/corridor-countries";
import { prisma } from "@/lib/db";
import { kycDetailsRecord, listKycRequirements } from "@/lib/kyc-document";
import { resolveKycRoute, type KycRoute } from "@/lib/kyc-routing";
import { kycTypeByCode } from "@/lib/kyc-types";
import { redirect } from "next/navigation";
import { VendorKycLauncher } from "@/app/dashboard/kyc/vendor-kyc-launcher";

export const dynamic = "force-dynamic";
export const metadata = { title: "Identity KYC" };

const inputClass = "mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-indigo";

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

export default async function DashboardKycPage({ searchParams }: Props) {
  // Bank, identity and verification details are shown and changed only after two-step verification (M8).
  await requireSensitiveStepUp({ returnTo: "/dashboard/kyc" });
  let draft: Awaited<ReturnType<typeof getCreatorSessionDraft>> = null;
  let params: { saved?: string; error?: string } = {};
  try {
    draft = await getCreatorSessionDraft();
    params = await searchParams;
  } catch (error) {
    console.error("dashboard/kyc session", error);
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-10">
        <h1 className="font-display text-2xl font-bold text-indigo">Identity KYC</h1>
        <p className="text-sm text-amber-800">Could not load your session. Sign in again, then reopen Identity KYC.</p>
        <Link href="/login?next=/dashboard/kyc" className="text-sm font-semibold text-violet hover:underline">
          Sign in
        </Link>
      </div>
    );
  }
  if (!draft) redirect("/claim");

  const countryCode = countryCodeFromLocation(draft.locationCountry) ?? "";
  let country = null as ReturnType<typeof corridorCountryByCode>;
  let route = null as KycRoute | null;
  let requirements = [] as Awaited<ReturnType<typeof listKycRequirements>>;
  let submission = null as {
    kycModel: string;
    status: string;
    detailsJson: unknown;
    gatewaySessionUrl: string;
    legalName: string;
    dateOfBirth: string;
    rejectionReason: string;
    documents: { requirementId: string; expiresAt: Date | null }[];
  } | null;
  let creator = null as { id: string } | null;
  let loadError: string | null = null;

  try {
    country = corridorCountryByCode(countryCode);
    const loaded = await Promise.all([
      countryCode ? resolveKycRoute(countryCode).catch(() => null) : Promise.resolve(null),
      listKycRequirements(countryCode || null).catch(() => [] as Awaited<ReturnType<typeof listKycRequirements>>),
      prisma.creatorKycSubmission
        .findUnique({ where: { creatorSlug: draft.slug }, include: { documents: true } })
        .catch(() => null),
      prisma.creator.findUnique({ where: { slug: draft.slug }, select: { id: true } }).catch(() => null),
    ]);
    route = loaded[0];
    requirements = loaded[1] ?? [];
    submission = loaded[2]
      ? {
          kycModel: loaded[2].kycModel,
          status: loaded[2].status,
          detailsJson: loaded[2].detailsJson,
          gatewaySessionUrl: loaded[2].gatewaySessionUrl,
          legalName: loaded[2].legalName,
          dateOfBirth: loaded[2].dateOfBirth,
          rejectionReason: loaded[2].rejectionReason,
          documents: loaded[2].documents ?? [],
        }
      : null;
    creator = loaded[3];
  } catch (error) {
    console.error("dashboard/kyc load", error);
    loadError = error instanceof Error ? error.message : "Could not load KYC.";
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-10">
        <Link href="/dashboard" className="text-sm font-semibold text-violet hover:underline">
          ← Dashboard
        </Link>
        <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Identity KYC</h1>
        <p className="text-sm text-amber-800">{loadError}</p>
      </div>
    );
  }

  const kyc = countryCode ? kycTypeByCode(route?.type) : null;
  const details = kycDetailsRecord(submission?.detailsJson);
  const uploaded = new Set(
    submission?.kycModel === "government_id" ? (submission.documents ?? []).map((document) => document.requirementId) : [],
  );
  const expiryOf = (requirementId: string) =>
    submission?.documents.find((document) => document.requirementId === requirementId)?.expiresAt?.toISOString().slice(0, 10) ?? "";

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <div>
        <Link href="/dashboard" className="text-sm font-semibold text-violet hover:underline">
          ← Dashboard
        </Link>
        <h1 className="mt-2 font-display text-2xl font-bold text-indigo">Identity KYC</h1>
        <p className="mt-2 text-sm text-muted">
          {country ? route?.reason ?? "" : "Set your country on your profile before submitting KYC."}
        </p>
      </div>
      {params.saved ? <p className="text-sm font-semibold text-emerald-700">Saved ({params.saved}).</p> : null}
      {params.error ? <p className="text-sm font-semibold text-amber-800">{params.error}</p> : null}

      {submission?.status === "verified" ? (
        // KYC is done once. It is not asked for again, even if the KYC type configured for the
        // influencer's country changes later.
        <article className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          <h2 className="font-display text-lg font-bold text-emerald-900">KYC completed</h2>
          <p className="mt-1 text-sm text-emerald-900">Your identity check is complete. You do not need to do it again.</p>
        </article>
      ) : !kyc ? (
        <p className="text-sm text-muted">Add your country to your profile, then come back to complete KYC.</p>
      ) : kyc.code === "gateway" ? (
        <article className="rounded-2xl border border-[#E4EBFF] bg-white p-4">
          <h2 className="font-display text-lg font-bold text-indigo">KYC by {route?.gatewayName ?? "your payment gateway"}</h2>
          {route?.gateway === "kora" ? (
            // Kora looks the ID number up in the national register; the result is decided in code.
            <>
              <p className="mt-2 text-sm text-muted">
                Enter your ID number and your name and date of birth exactly as they appear on your ID. Kora checks them
                against the national register. If anything does not match, our team reviews it; you are not rejected
                automatically.
              </p>
              {submission?.kycModel === "gateway" && submission.status === "submitted" ? (
                <p className="mt-2 text-sm font-semibold text-amber-800">Your ID check is waiting for review by our team.</p>
              ) : null}
              <form action={actionSubmitKoraKyc} className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="block text-sm font-semibold text-indigo">
                  ID type
                  <select name="idType" className={inputClass} required>
                    {koraIdTypesFor(countryCode).map((type) => (
                      <option key={type.code} value={type.code}>
                        {type.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm font-semibold text-indigo">
                  ID number
                  <input name="idNumber" inputMode="numeric" autoComplete="off" required className={inputClass} />
                </label>
                <label className="block text-sm font-semibold text-indigo">
                  Full legal name
                  <input name="legalName" defaultValue={submission?.legalName ?? ""} required className={inputClass} />
                </label>
                <label className="block text-sm font-semibold text-indigo">
                  Date of birth
                  <input type="date" name="dateOfBirth" defaultValue={submission?.dateOfBirth ?? ""} required className={inputClass} />
                </label>
                <label className="flex items-start gap-2 text-sm text-indigo sm:col-span-2">
                  <input type="checkbox" name="consent" value="1" required className="mt-1" />
                  I agree that Influrios and Kora may check these details against the national ID register.
                </label>
                <button type="submit" className="btn-primary inline-flex w-fit !px-4 !py-2 text-sm">
                  Check my ID
                </button>
              </form>
            </>
          ) : route?.gateway === "stripe" ? (
            // Stripe checks identity during payout setup, so there is one check, not two.
            <>
              <p className="mt-2 text-sm text-muted">
                Stripe checks your identity when you set up payouts. Finish Stripe payout setup and your KYC is marked
                complete automatically. You only do this once.
              </p>
              <Link href="/creator/earnings#payouts" className="btn-primary mt-4 inline-flex !px-4 !py-2 text-sm">
                Set up payouts with Stripe
              </Link>
            </>
          ) : (
            <>
              <p className="mt-2 text-sm text-muted">
                {route?.gatewayName ?? "Your payment gateway"} checks your identity when you set up payouts. Your KYC is
                marked complete when {route?.gatewayName ?? "the gateway"} reports it done.
              </p>
              <Link href="/creator/earnings#payouts" className="btn-primary mt-4 inline-flex !px-4 !py-2 text-sm">
                Set up payouts
              </Link>
            </>
          )}
        </article>
      ) : kyc.code === "vendor" ? (
        <article className="rounded-2xl border border-[#E4EBFF] bg-white p-4">
          <h2 className="font-display text-lg font-bold text-indigo">ID check by {route?.vendor?.vendorName ?? "our ID-check partner"}</h2>
          <p className="mt-2 text-sm text-muted">
            {route?.vendor?.vendorName ?? "Our ID-check partner"} asks for a photo of your ID and a live selfie on its own
            secure screen. Influrios does not store these photos. Your KYC is marked complete when the check passes.
          </p>
          {submission?.kycModel === "vendor" && submission.status === "pending_gateway" ? (
            <p className="mt-3 rounded-lg bg-[#F5F7FF] p-3 text-sm text-indigo">
              Your last check is still in progress. If you closed the screen before finishing, start it again.
            </p>
          ) : null}
          {submission?.kycModel === "vendor" && submission.status === "rejected" && submission.rejectionReason ? (
            <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <span className="font-semibold">The last check did not pass:</span> {submission.rejectionReason}
            </p>
          ) : null}
          <VendorKycLauncher
            vendorName={route?.vendor?.vendorName ?? "Our ID-check partner"}
            label={submission?.kycModel === "vendor" ? "Start the ID check again" : "Start ID check"}
          />
        </article>
      ) : kyc.code === "government_id" ? (
        <article className="rounded-2xl border border-[#E4EBFF] bg-white p-4">
          <h2 className="font-display text-lg font-bold text-indigo">{kyc.label}</h2>
          <p className="mt-2 text-sm text-muted">
            Enter the details and upload the documents configured for this KYC type.
            {submission?.status === "verified"
              ? " This submission is verified."
              : submission?.status === "rejected"
                ? " The last submission was rejected. Fix what is described below and submit it again."
                : submission?.status === "submitted"
                  ? " This submission is waiting for review."
                  : ""}
          </p>
          {submission?.status === "rejected" && submission.rejectionReason ? (
            <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <span className="font-semibold">Reason:</span> {submission.rejectionReason}
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted">
            Each file must be JPG, PNG, WEBP, or PDF and 8 MB or smaller. Files are stored encrypted and deleted after the review period.
          </p>
          {creator ? null : (
            <p className="mt-2 text-xs text-muted">Your directory profile is created when the card is published.</p>
          )}
          {requirements.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Document KYC has no required details or documents yet.</p>
          ) : submission?.status === "verified" ? (
            <ul className="mt-3 space-y-1 text-sm text-indigo">
              {requirements.map((requirement) => (
                <li key={requirement.id}>
                  {requirement.label}
                  {requirement.kind === "detail" ? `: ${details[requirement.id] ?? ""}` : uploaded.has(requirement.id) ? " uploaded" : ""}
                </li>
              ))}
            </ul>
          ) : (
            <form action={actionSubmitDocumentKyc} encType="multipart/form-data" className="mt-4 space-y-3">
              <label className="block text-xs font-semibold text-muted">
                Full legal name, as on your ID
                <input name="legalName" required defaultValue={submission?.legalName ?? ""} autoComplete="name" className={inputClass} />
              </label>
              <label className="block text-xs font-semibold text-muted">
                Date of birth
                <input name="dateOfBirth" type="date" required defaultValue={submission?.dateOfBirth ?? ""} autoComplete="bday" className={inputClass} />
              </label>
              {requirements.map((requirement) =>
                requirement.kind === "detail" ? (
                  <label key={requirement.id} className="block text-xs font-semibold text-muted">
                    {requirement.label}
                    {requirement.required ? "" : " (optional)"}
                    <input
                      name={`detail:${requirement.id}`}
                      defaultValue={details[requirement.id] ?? ""}
                      required={requirement.required}
                      className={inputClass}
                    />
                  </label>
                ) : (
                  <label key={requirement.id} className="block text-xs font-semibold text-muted">
                    {requirement.label}
                    {requirement.required ? "" : " (optional)"}
                    {uploaded.has(requirement.id) ? " · already uploaded" : ""}
                    <input
                      type="file"
                      name={`document:${requirement.id}`}
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      required={requirement.required && !uploaded.has(requirement.id)}
                      className={inputClass}
                    />
                    {requirement.requiresExpiry ? (
                      <span className="mt-2 block">
                        Expiry date
                        <input
                          type="date"
                          name={`expiry:${requirement.id}`}
                          defaultValue={expiryOf(requirement.id)}
                          required={requirement.required && !uploaded.has(requirement.id)}
                          className={inputClass}
                        />
                      </span>
                    ) : null}
                  </label>
                ),
              )}
              <button type="submit" className="btn-primary !px-4 !py-2 text-sm">
                Submit KYC
              </button>
            </form>
          )}
        </article>
      ) : null}
    </div>
  );
}
