import { actionSaveAccountPolicy } from "@/app/admin/accounts/actions";
import { DEFAULT_SITE_CONFIG } from "@/lib/site-config";

export type AdminAccountRow = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  planTier: string;
  passwordHash: string | null;
  emailVerifiedAt: Date | null;
  suspendedAt: Date | null;
  createdAt: Date;
  consentVersion: string | null;
  locationLabel: string;
  /** Influencer handle or business company name */
  secondaryLabel: string | null;
  /** Business profile contact person (reference only; not login) */
  contactLabel: string | null;
  /** Creator slug when this login has an influencer profile */
  creatorSlug?: string | null;
  /** Creator.identityVerified — payout / contract identity gate */
  identityVerified?: string | null;
  /** Latest document or gateway KYC submission status, if any */
  kycSubmissionStatus?: string | null;
};



export function AccountPolicyForm({
  canEdit,
  consentVersion,
  consentCopy,
  passwordMinLength,
  section,
}: {
  canEdit: boolean;
  consentVersion: string;
  consentCopy: string;
  passwordMinLength: number;
  section: "influencer" | "business";
}) {
  return (
    <form action={actionSaveAccountPolicy} className="mt-6 space-y-3 rounded-2xl border border-[#E4EBFF] bg-white p-5">
      <input type="hidden" name="section" value={section} />
      <h2 className="font-display text-lg font-bold text-indigo">Registration policy</h2>
      <p className="text-sm text-muted">
        Shared for influencer and business sign-ups. New accounts record this consent version. Existing consents stay on
        the version they accepted.
      </p>
      <label className="block text-sm font-semibold text-indigo">
        Consent version
        <input
          name="consentVersion"
          defaultValue={consentVersion || DEFAULT_SITE_CONFIG.consentVersion}
          disabled={!canEdit}
          className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal"
        />
      </label>
      <label className="block text-sm font-semibold text-indigo">
        Consent text
        <textarea
          name="consentCopy"
          defaultValue={consentCopy || DEFAULT_SITE_CONFIG.consentCopy}
          disabled={!canEdit}
          rows={3}
          className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal"
        />
      </label>
      <label className="block text-sm font-semibold text-indigo">
        Minimum password length
        <input
          name="passwordMinLength"
          type="number"
          min={8}
          max={64}
          defaultValue={passwordMinLength}
          disabled={!canEdit}
          className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-normal"
        />
      </label>
      {canEdit ? (
        <button type="submit" className="btn-primary">
          Save policy
        </button>
      ) : null}
    </form>
  );
}
