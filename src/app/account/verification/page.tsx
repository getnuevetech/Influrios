import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusPill } from "@/components/dashboard-ui";
import { isBusinessRole } from "@/lib/account-audience";
import { getAccountSession } from "@/lib/accounts";
import { getWorkspace } from "@/lib/business";
import { countryCodeFromLocation } from "@/lib/contract-wizard";
import { prisma } from "@/lib/db";
import { GATEWAY_ACCOUNT_SELECT, gatewayAccount, normalizeGateway } from "@/lib/payout-gateway-accounts";
import { resolvePayoutOnboardingRail } from "@/lib/payout-readiness";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";
import { stripeConnectReady } from "@/lib/stripe-admin";
import {
  VERIFICATION_STATUS_LABEL,
  VERIFICATION_STATUS_TONE,
  businessStatus,
  identityStatus,
  verificationRows,
  type InfluencerPayoutFacts,
} from "@/lib/verification-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Verification" };

const GATEWAY_NAMES: Record<string, string> = { airwallex: "Airwallex", stripe: "Stripe" };

function gatewayName(code: string) {
  return GATEWAY_NAMES[code] ?? (code ? code.charAt(0).toUpperCase() + code.slice(1) : "");
}

export default async function VerificationPage({
  searchParams,
}: {
  searchParams: Promise<{ returned?: string; error?: string }>;
}) {
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/account/verification");
  const query = await searchParams;
  const business = isBusinessRole(account.role);

  const creator = business
    ? null
    : await prisma.creator
        .findUnique({
          where: { userId: account.id },
          select: {
            id: true,
            slug: true,
            locationCountry: true,
            identityVerified: true,
            payoutProfile: { select: { primaryStatus: true } },
            payoutGatewayAccounts: { select: { ...GATEWAY_ACCOUNT_SELECT, nameCheck: true } },
          },
        })
        .catch(() => null);

  let identity = identityStatus({ verified: false });
  let businessVerification = businessStatus(null);
  let payout: InfluencerPayoutFacts | null = null;

  if (business) {
    const workspace = await getWorkspace(account.id).catch(() => null);
    const row = workspace?.businessId
      ? await prisma.businessVerification.findUnique({ where: { workspaceId: workspace.businessId }, select: { status: true } }).catch(() => null)
      : null;
    businessVerification = businessStatus(row?.status);
    // The person behind a business account is checked as part of business verification.
    identity = businessVerification === "verified" ? "verified" : businessVerification === "in_review" ? "in_review" : "not_started";
  } else if (creator) {
    const kyc = await prisma.creatorKycSubmission
      .findFirst({ where: { OR: [{ creatorId: creator.id }, { creatorSlug: creator.slug }] }, orderBy: { updatedAt: "desc" }, select: { status: true } })
      .catch(() => null);
    identity = identityStatus({ verified: creator.identityVerified === "VERIFIED", kycStatus: kyc?.status });

    const accounts = creator.payoutGatewayAccounts;
    const [connectReady, airwallexConfig] = await Promise.all([stripeConnectReady().catch(() => false), loadAirwallexConfig().catch(() => null)]);
    const rail = await resolvePayoutOnboardingRail({
      locationCountry: creator.locationCountry,
      stripeConnectReady: connectReady,
      providerReady: Boolean(airwallexConfig),
      hasStripeConnectAccount: Boolean(gatewayAccount(accounts, "stripe")),
      hasProviderAccount: Boolean(gatewayAccount(accounts, "airwallex") || gatewayAccount(accounts, "kora")),
    }).catch(() => null);
    const railGateway = rail?.rail === "stripe" ? "stripe" : rail?.rail === "provider" ? normalizeGateway(rail.collectionProviderCode) : "";
    // Without a route for the country, still show an account the influencer already opened.
    const gateway = railGateway || normalizeGateway(accounts.find((row) => gatewayAccount([row], row.gateway))?.gateway);
    const linked = gateway ? accounts.find((row) => normalizeGateway(row.gateway) === gateway && gatewayAccount([row], gateway)) : undefined;
    payout = {
      gateway,
      gatewayName: gatewayName(gateway),
      setupHref: gateway === "airwallex" ? "/creator/earnings/airwallex" : gateway === "kora" ? "/creator/earnings/kora" : "/creator/earnings#payouts",
      // Stripe collects the bank inside its own onboarding.
      bankInsideAccount: gateway === "stripe",
      account: linked ? { status: linked.status, beneficiaryId: linked.beneficiaryId ?? "", nameCheck: linked.nameCheck ?? "unchecked" } : null,
      profileBankStatus: creator.payoutProfile?.primaryStatus ?? "",
      returned: query.returned === "1",
    };
    if (!countryCodeFromLocation(creator.locationCountry ?? null)) payout = { ...payout, gateway: "", gatewayName: "" };
  }

  const rows = verificationRows({ business, emailVerified: Boolean(account.emailVerifiedAt), identity, businessVerification, payout });
  const done = rows.filter((row) => row.status === "verified" || row.status === "not_needed").length;

  return (
    <div data-screen="V01" className="mx-auto max-w-3xl space-y-4 px-4 py-8">
      <div>
        <h1 className="font-display text-3xl font-bold text-indigo">Verification</h1>
        <p className="mt-1 text-sm text-muted">
          {business
            ? "These checks let you fund collaborations. Each one is done on its own page."
            : "These checks let you get paid. Each one is done on its own page."}{" "}
          {done} of {rows.length} done.
        </p>
      </div>
      {query.error ? <p className="text-sm text-rose-800">{query.error}</p> : null}
      {!business && !creator ? (
        <p className="rounded-2xl border border-border bg-white px-4 py-3 text-sm">
          Create your Influencer Card to set up payouts.{" "}
          <Link href="/claim" className="font-semibold text-violet hover:underline">
            Create your card
          </Link>
        </p>
      ) : null}
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.key} className="rounded-2xl border border-border bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-indigo">{row.label}</p>
              <StatusPill tone={VERIFICATION_STATUS_TONE[row.status]}>{VERIFICATION_STATUS_LABEL[row.status]}</StatusPill>
            </div>
            <p className="mt-1 text-sm text-muted">{row.description}</p>
            {row.note ? <p className={`mt-2 text-sm ${row.status === "action_required" ? "text-amber-800" : "text-indigo"}`}>{row.note}</p> : null}
            {row.action ? (
              <Link href={row.action.href} className="mt-3 inline-flex h-11 items-center rounded-full bg-violet px-4 text-sm font-semibold text-white">
                {row.action.label}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
      <Link href={business ? "/business/home" : "/creator"} className="text-sm font-semibold text-violet">
        Back
      </Link>
    </div>
  );
}
