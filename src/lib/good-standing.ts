/**
 * Good standing: an influencer is paid only when BOTH checks have passed.
 *  - ID pass: the identity check done by the country's gateway (Stripe, Kora), the fallback vendor
 *    (Smile ID, Didit) or an admin. Stored as Creator.identityVerified, with the checker kept in
 *    CreatorKycSubmission.verifiedByProvider. An expired ID clears it (kycPayoutBlock).
 *  - Bank pass: the payout account's holder name was checked by the gateway (match), the gateway
 *    verified the account itself (Stripe: gateway_verified), or the gateway could not report a name and
 *    the influencer confirmed the account with two-step verification (cannot_verify). An account no one
 *    has checked yet (unchecked), a mismatch or an invalid account fails until admin clears the name check.
 * Changing bank details writes a new name check, so the bank pass is re-earned on every change.
 */
import { gatewayAccountReady, type GatewayAccountRow } from "@/lib/payout-gateway-accounts";

export const BANK_PASS_CHECKS = ["match", "gateway_verified", "cannot_verify"] as const;

export type StandingAccount = GatewayAccountRow & { nameCheck?: string | null };

export type GoodStanding = { idPass: boolean; bankPass: boolean; reasons: string[] };

export function goodStanding(input: {
  identityVerified: boolean;
  accounts: readonly StandingAccount[] | null | undefined;
  /** Admin decision on the name check, if any. */
  nameOverride?: "clear" | "block" | null;
}): GoodStanding {
  const ready = (input.accounts ?? []).filter((row) => gatewayAccountReady([row], row.gateway));
  // Stripe verifies the person while opening the payout account, so a verified Stripe account is both passes.
  const stripeVerified = ready.some((row) => row.gateway === "stripe" && row.status === "VERIFIED");
  const idPass = input.identityVerified || stripeVerified;
  const bankPass =
    input.nameOverride !== "block" &&
    ready.some(
      (row) =>
        (row.gateway === "stripe" && row.status === "VERIFIED") ||
        (BANK_PASS_CHECKS as readonly string[]).includes(row.nameCheck ?? "") ||
        input.nameOverride === "clear",
    );
  const reasons: string[] = [];
  if (!idPass) reasons.push("The identity check has not passed yet.");
  if (ready.length > 0 && !bankPass) reasons.push("The payout account has not been verified yet.");
  return { idPass, bankPass, reasons };
}
