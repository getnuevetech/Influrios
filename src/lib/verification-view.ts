/**
 * The member Verification page (/account/verification): one row per check, each read from the place
 * where that check is really done. Nothing here marks a check done or in review on its own.
 */

export type VerificationStatus = "not_started" | "in_progress" | "in_review" | "action_required" | "verified" | "not_needed";

export type VerificationRow = {
  key: "email" | "individual_identity" | "entity" | "authority" | "tax_information" | "connect" | "bank";
  label: string;
  /** What the check is, in plain words. */
  description: string;
  status: VerificationStatus;
  /** A line under the description for states that need explaining (in review, blocked, not needed). */
  note: string;
  action: { href: string; label: string } | null;
};

export const VERIFICATION_STATUS_LABEL: Record<VerificationStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  in_review: "In review",
  action_required: "Action needed",
  verified: "Verified",
  not_needed: "Not needed yet",
};

export const VERIFICATION_STATUS_TONE: Record<VerificationStatus, "neutral" | "success" | "info" | "warn" | "violet"> = {
  not_started: "neutral",
  in_progress: "violet",
  in_review: "info",
  action_required: "warn",
  verified: "success",
  not_needed: "neutral",
};

/** Gateway account row status (UNVERIFIED | PENDING | VERIFIED | RESTRICTED) to a check status. */
export function payoutAccountStatus(gatewayStatus: string | null | undefined): VerificationStatus {
  switch ((gatewayStatus ?? "").toUpperCase()) {
    case "VERIFIED":
      return "verified";
    case "PENDING":
      return "in_review";
    case "RESTRICTED":
      return "action_required";
    case "UNVERIFIED":
      return "in_progress";
    default:
      return "not_started";
  }
}

/** Influencer identity: the Creator flag, else the latest KYC submission. */
export function identityStatus(input: { verified: boolean; kycStatus?: string | null }): VerificationStatus {
  if (input.verified) return "verified";
  switch (input.kycStatus) {
    case "submitted":
    case "pending_gateway":
      return "in_review";
    case "rejected":
      return "action_required";
    case "verified":
      return "verified";
    default:
      return "not_started";
  }
}

/** BusinessVerification.status (draft | submitted | needs_info | verified | rejected) to a check status. */
export function businessStatus(status: string | null | undefined): VerificationStatus {
  switch (status) {
    case "submitted":
      return "in_review";
    case "needs_info":
    case "rejected":
      return "action_required";
    case "verified":
      return "verified";
    case "draft":
      return "in_progress";
    default:
      return "not_started";
  }
}

export type InfluencerPayoutFacts = {
  /** The country's payout gateway code, or "" when the country has no payout gateway yet. */
  gateway: string;
  gatewayName: string;
  /** Where the influencer sets up this gateway's payout account and bank. */
  setupHref: string;
  /** The gateway collects the bank inside its own account onboarding (a verified account has a bank). */
  bankInsideAccount: boolean;
  /** The influencer's account on that gateway, if any. */
  account: { status: string; beneficiaryId: string; nameCheck: string } | null;
  /** Bank method saved on the payout profile (UNVERIFIED | PENDING | VERIFIED | ...). */
  profileBankStatus: string;
  /** Back from the gateway's hosted page; the page reads the gateway again rather than trusting the return. */
  returned: boolean;
};

export function verificationRows(input: {
  business: boolean;
  emailVerified: boolean;
  identity: VerificationStatus;
  businessVerification: VerificationStatus;
  payout: InfluencerPayoutFacts | null;
}): VerificationRow[] {
  const rows: VerificationRow[] = [];
  rows.push({
    key: "email",
    label: "Email",
    description: "Confirms the email you sign in with.",
    status: input.emailVerified ? "verified" : "action_required",
    note: "",
    action: input.emailVerified ? null : { href: "/account/verify", label: "Confirm email" },
  });
  const idHref = input.business ? "/business/verification" : "/dashboard/kyc";
  rows.push({
    key: "individual_identity",
    label: "Individual identity",
    description: input.business ? "An ID check for the person who runs this account." : "An ID check, so payouts go to the right person.",
    status: input.identity,
    note: input.identity === "in_review" ? "Your ID is being reviewed. Nothing to do for now." : "",
    action:
      input.identity === "not_started"
        ? { href: idHref, label: "Verify identity" }
        : input.identity === "action_required" || input.identity === "in_progress"
          ? { href: idHref, label: "Continue" }
          : null,
  });
  if (input.business) {
    const action = businessAction(input.businessVerification);
    rows.push({
      key: "entity",
      label: "Business entity",
      description: "Your company's registration details and documents.",
      status: input.businessVerification,
      note: input.businessVerification === "in_review" ? "Influrios is reviewing your business. Nothing to do for now." : "",
      action,
    });
    rows.push({
      key: "authority",
      label: "Authority to act",
      description: "Shows you can act for the company. Checked with your business verification.",
      status: input.businessVerification,
      note: "",
      action,
    });
  }
  rows.push({
    key: "tax_information",
    label: "Tax information",
    description: "Tax forms for payouts or payments.",
    status: "not_needed",
    note: "Influrios does not ask for tax forms yet. If your country needs one, it will appear here.",
    action: null,
  });
  if (!input.business && input.payout) rows.push(...payoutRows(input.payout));
  return rows;
}

function businessAction(status: VerificationStatus) {
  if (status === "verified" || status === "in_review") return null;
  return { href: "/business/verification", label: status === "not_started" ? "Verify business" : "Continue" };
}

function payoutRows(payout: InfluencerPayoutFacts): VerificationRow[] {
  const href = payout.setupHref;
  const by = payout.gatewayName ? ` with ${payout.gatewayName}` : "";
  if (!payout.gateway) {
    const none = "Payouts are not available in your country yet.";
    return [
      { key: "connect", label: "Payout account", description: "The account that pays you.", status: "not_started", note: none, action: null },
      { key: "bank", label: "Bank destination", description: "The bank account in your own name that payouts go to.", status: "not_started", note: "", action: null },
    ];
  }
  const accountStatus = payoutAccountStatus(payout.account?.status);
  const connect: VerificationRow = {
    key: "connect",
    label: "Payout account",
    description: `Your payout account${by}, opened in your name.`,
    status: accountStatus,
    note:
      accountStatus === "in_review"
        ? `${payout.gatewayName || "The provider"} is checking your details. This updates when they finish.`
        : accountStatus === "action_required"
          ? `${payout.gatewayName || "The provider"} needs more from you before it can pay you.`
          : payout.returned && accountStatus !== "verified"
            ? "We are checking your payout setup again."
            : "",
    action:
      accountStatus === "not_started"
        ? { href, label: "Set up payout account" }
        : accountStatus === "verified" || accountStatus === "in_review"
          ? null
          : { href, label: "Resume payout setup" },
  };
  const bankStatus = bankDestinationStatus(payout);
  // Where the bank is added separately it can be added once the account is open, before review ends.
  const accountReady = accountStatus === "verified" || (!payout.bankInsideAccount && Boolean(payout.account));
  const bank: VerificationRow = {
    key: "bank",
    label: "Bank destination",
    description: "The bank account in your own name that payouts go to.",
    status: bankStatus,
    note:
      bankStatus === "action_required"
        ? "The bank account name does not match your verified name. Payouts wait until this is fixed; contact support."
        : bankStatus === "in_review"
          ? "Your bank account is being checked."
          : bankStatus === "not_started" && !accountReady
            ? "You can add it once your payout account is open."
            : "",
    action: bankStatus === "not_started" && accountReady ? { href, label: "Add bank account" } : null,
  };
  return [connect, bank];
}

function bankDestinationStatus(payout: InfluencerPayoutFacts): VerificationStatus {
  if (payout.account?.beneficiaryId) return payout.account.nameCheck === "mismatch" ? "action_required" : "verified";
  if (payout.bankInsideAccount && payout.account?.status === "VERIFIED") return "verified";
  const profile = (payout.profileBankStatus ?? "").toUpperCase();
  if (profile === "VERIFIED") return "verified";
  if (profile === "PENDING") return "in_review";
  return "not_started";
}
