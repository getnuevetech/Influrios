import Link from "next/link";
import { redirect } from "next/navigation";
import { CreatorPayoutMethodsPanel } from "@/components/creator-payout-methods";
import { EarningsPanel } from "@/app/creator/earnings/earnings-panel";
import { Panel, StatCard, StatusPill } from "@/components/dashboard-ui";
import { IconWallet } from "@/components/icons";
import { getAccountSession } from "@/lib/accounts";
import { draftToSeedCreator, getCreatorSessionDraft } from "@/lib/claim";
import { loadCreatorHub } from "@/lib/collaboration-hub";
import { emptyEarningSummary, loadInfluencerEarningFacts } from "@/lib/earnings-measures";
import { listContractsForUser } from "@/lib/contract-document";
import { memberDealView } from "@/lib/member-deal-money";
import { readSignedTermsSnapshot } from "@/lib/signed-funding";
import { newIncidentReference } from "@/lib/business-status";
import { UnavailableNote } from "@/components/unavailable-note";
import { formatStoredMoney } from "@/lib/money";
import { countryCodeFromLocation } from "@/lib/contract-wizard";
import { prisma } from "@/lib/db";
import { resolveCreatorIdentityVerified } from "@/lib/kyc-document";
import { resolveKycRoute } from "@/lib/kyc-routing";
import { formatMoney } from "@/lib/money";
import { resolvePayoutOnboardingRail } from "@/lib/payout-readiness";
import { payoutStateView } from "@/lib/payout-state";
import { loadAirwallexConfig } from "@/lib/providers/airwallex-config";
import {
  buildReceivePaymentsView,
  type KycSubmissionState,
} from "@/lib/receive-payments-checklist";
import { stripeConnectReady } from "@/lib/stripe-admin";
import { GATEWAY_ACCOUNT_SELECT, gatewayAccount, gatewayAccountId } from "@/lib/payout-gateway-accounts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Earnings" };

type Props = { searchParams: Promise<{ error?: string; connected?: string; payout?: string; agreement?: string }> };

/** Provider/config errors that should surface on Earnings payout setup. */
function memberFacingPayoutError(raw: string | undefined) {
  const message = raw?.trim() ?? "";
  if (!message) return undefined;
  if (/^</.test(message) || /<!DOCTYPE/i.test(message) || /<html[\s>]/i.test(message)) {
    return "Payout setup could not reach the payment provider. Ask an admin to check credentials and base URL on Payment gateways.";
  }
  if (/^Airwallex[:\s]/i.test(message) || /Airwallex rejected/i.test(message)) return message;
  if (/hosted onboarding is not configured/i.test(message) || /hosted flow template/i.test(message)) return message;
  if (/HTML instead of JSON/i.test(message) || /Check the base URL/i.test(message)) return message;
  if (/Stripe Connect is not ready/i.test(message)) return undefined;
  if (/Nothing was opened/i.test(message) && /Stripe|Connect|portal/i.test(message)) return undefined;
  return message;
}

function asKycSubmissionState(status: string | null | undefined): KycSubmissionState {
  const value = (status ?? "").trim();
  if (
    value === "submitted" ||
    value === "pending_gateway" ||
    value === "verified" ||
    value === "rejected" ||
    value === "draft"
  ) {
    return value;
  }
  return "none";
}

async function loadPendingAgreement(userId: string, email: string) {
  try {
    const docs = await listContractsForUser(userId, email);
    const emailNorm = email.trim().toLowerCase();
    const doc = docs.find((item) => {
      if (item.status !== "sent") return false;
      return item.parties.some(
        (party) => party.status === "pending" && (party.userId === userId || party.email.trim().toLowerCase() === emailNorm),
      );
    });
    if (!doc) return { record: null, incident: null as string | null };
    const terms = readSignedTermsSnapshot(doc.termsSnapshotJson);
    const view = terms
      ? memberDealView({ role: "influencer", grossCents: terms.grossCents, feeCents: 0, plan: terms.financialPlan })
      : null;
    return {
      incident: null as string | null,
      record: {
        id: doc.id,
        title: terms?.title || doc.title,
        company: terms?.businessName || "",
        signHref: `/collaboration/contracts/${doc.id}#sign`,
        lines: view?.feeReady ? view.lines : [],
        milestones: (terms?.milestones ?? []).map((milestone) => ({
          title: milestone.title,
          shareLabel: `${milestone.shareBps / 100}%`,
        })),
        currency: view?.feeReady ? terms?.currency || null : null,
      },
    };
  } catch (error) {
    const incident = newIncidentReference();
    console.error("earnings agreement", incident, error);
    return { record: null, incident };
  }
}

export default async function CreatorEarningsPage({ searchParams }: Props) {
  const account = await getAccountSession();
  if (!account) redirect("/login?next=/creator/earnings");
  const params = await searchParams;

  // Stripe decides identity and payout readiness; read it before showing status.
  const stripeNote = await (async () => {
    const own = await prisma.creator
      .findUnique({ where: { userId: account.id }, select: { id: true, payoutGatewayAccounts: { select: GATEWAY_ACCOUNT_SELECT } } })
      .catch(() => null);
    const stripeAccount = gatewayAccount(own?.payoutGatewayAccounts, "stripe");
    if (!own || !stripeAccount) return undefined;
    if (stripeAccount.status === "VERIFIED" && !params.connected) return undefined;
    const { refreshCreatorConnectStatus, requirementLabels } = await import("@/lib/stripe-connect-status");
    const reading = await refreshCreatorConnectStatus(own.id).catch(() => null);
    if (!reading?.ok) return undefined;
    if (reading.status === "VERIFIED") return "Stripe verified your identity and bank. You can be paid.";
    const needs = requirementLabels(reading.currentlyDue);
    if (reading.status === "REJECTED") return "Stripe could not verify this payout account. Contact support.";
    if (reading.status === "PENDING") {
      return needs.length ? `Stripe is reviewing your details. Still needed: ${needs.join(", ")}.` : "Stripe is reviewing your details.";
    }
    return needs.length ? `Finish Stripe payout setup. Still needed: ${needs.join(", ")}.` : "Finish Stripe payout setup.";
  })();

  const [creator, draft, identity, connectReady, airwallexConfig] = await Promise.all([
    prisma.creator.findUnique({ where: { userId: account.id }, select: { slug: true, displayName: true } }).catch(() => null),
    getCreatorSessionDraft().catch(() => null),
    prisma.user
      .findUnique({
        where: { id: account.id },
        select: {
          creator: {
            select: {
              id: true,
              slug: true,
              locationCountry: true,
              identityVerified: true,
              payoutGatewayAccounts: { select: GATEWAY_ACCOUNT_SELECT },
              payoutProfile: {
                select: {
                  primaryCountryCode: true,
                  primaryStatus: true,
                  secondaryStatus: true,
                },
              },
            },
          },
        },
      })
      .catch(() => null),
    stripeConnectReady().catch(() => false),
    loadAirwallexConfig().catch(() => null),
  ]);

  const seed = draft ? draftToSeedCreator(draft) : null;
  const hubResult =
    creator && seed
      ? await loadCreatorHub({ userId: account.id, creator: seed })
          .then((hub) => ({ hub, failed: false as const, incident: "" }))
          .catch((error) => {
            const incident = newIncidentReference();
            console.error("creator hub", incident, error);
            return { hub: null, failed: true as const, incident };
          })
      : { hub: null, failed: false as const, incident: "" };
  const hub = hubResult.hub;
  const pipeline = hub?.pipeline ?? [];

  const locationCountry = identity?.creator?.locationCountry ?? null;
  // The payout country is the profile country; the payout profile only keeps a copy of it.
  const countryCode = countryCodeFromLocation(locationCountry) || null;
  const creatorSlug = identity?.creator?.slug || creator?.slug || draft?.slug || null;
  const measures = creatorSlug ? await loadInfluencerEarningFacts(creatorSlug) : { ok: true as const, summary: emptyEarningSummary() };
  const summary = measures.ok ? measures.summary : null;
  const mixedCurrency = Boolean(summary && !summary.currency && summary.rows.length > 0);
  const shownMoney = (cents: number) => {
    if (!measures.ok || mixedCurrency) return "—";
    if (!summary?.currency) return cents === 0 ? "0" : formatStoredMoney(cents, "");
    return formatStoredMoney(cents, summary.currency);
  };

  const [kycRoute, kycSubmission] = await Promise.all([
    countryCode ? resolveKycRoute(countryCode).catch(() => null) : Promise.resolve(null),
    creatorSlug
      ? prisma.creatorKycSubmission.findUnique({ where: { creatorSlug }, select: { status: true } }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const hasConnectAccount = Boolean(gatewayAccountId(identity?.creator?.payoutGatewayAccounts, "stripe"));
  const hasProviderAccount = Boolean(
    gatewayAccountId(identity?.creator?.payoutGatewayAccounts, "airwallex") || gatewayAccountId(identity?.creator?.payoutGatewayAccounts, "kora"),
  );
  const hasVerifiedPayoutMethod =
    identity?.creator?.payoutProfile?.primaryStatus === "VERIFIED" ||
    identity?.creator?.payoutProfile?.primaryStatus === "PENDING" ||
    identity?.creator?.payoutProfile?.secondaryStatus === "VERIFIED" ||
    identity?.creator?.payoutProfile?.secondaryStatus === "PENDING" ||
    Boolean(hub?.payout.readiness?.hasVerifiedMethod || hub?.payout.readiness?.accountOnFile);

  const payoutRail = identity?.creator
    ? await resolvePayoutOnboardingRail({
        locationCountry,
        fallbackCountryCode: identity.creator.payoutProfile?.primaryCountryCode,
        stripeConnectReady: connectReady,
        providerReady: Boolean(airwallexConfig),
        hasStripeConnectAccount: hasConnectAccount,
        hasProviderAccount,
      }).catch(() => null)
    : null;

  const creatorRow = identity?.creator ?? null;
  const identityVerified = creatorRow
    ? await resolveCreatorIdentityVerified({
        creatorId: creatorRow.id,
        creatorSlug: creatorRow.slug,
        identityVerified: creatorRow.identityVerified,
      }).catch(() => creatorRow.identityVerified === "VERIFIED")
    : false;

  const receiveView = identity?.creator
    ? buildReceivePaymentsView({
        rail: payoutRail,
        kycType: kycRoute?.type ?? null,
        identityVerified,
        kycSubmission: asKycSubmissionState(kycSubmission?.status),
        hasStripeConnectAccount: hasConnectAccount,
        hasProviderAccount,
        hasVerifiedPayoutMethod,
      })
    : null;

  // One payout state shared with home, hub and the sidebar badge; no reading means "Status unavailable".
  const payoutView = payoutStateView(hub?.payout.readiness?.state ?? "status_unavailable", { country: hub?.payout.readiness?.countryCode });

  const payoutId = params.payout;
  const agreement = await loadPendingAgreement(account.id, account.email);
  return (
    <div className="space-y-6">
      {agreement.incident ? <UnavailableNote label="Agreement data" incident={agreement.incident} href="/creator/earnings" /> : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-indigo">Earnings</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Your net collaboration payouts. Platform fees stay on the business deposit and are not shown in these totals.
            Plan billing is separate under Billing &amp; plan.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="#payouts" className="btn-secondary !py-2 text-sm">
            Receive payments
          </Link>
          <Link href="/billing" className="btn-secondary !py-2 text-sm">
            Billing &amp; plan
          </Link>
        </div>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Released this month"
          value={shownMoney(summary?.releasedThisMonthCents ?? 0)}
          note={measures.ok ? "Ledger releases this month. A bank payout is separate." : "Earnings could not be loaded. This is not zero."}
          tone="emerald"
          icon={<IconWallet size={16} />}
        />
        <StatCard
          label="Upcoming net"
          value={shownMoney(summary?.upcomingCents ?? 0)}
          note={
            measures.ok
              ? (summary?.processingCents ?? 0) > 0
                ? `${shownMoney(summary?.processingCents ?? 0)} also processing to your bank.`
                : "Approved or scheduled — not withdrawable yet."
              : "Earnings could not be loaded. This is not zero."
          }
          tone="blue"
          icon={<IconWallet size={16} />}
        />
        <StatCard
          label="Paid to bank"
          value={summary?.unknown && (summary.paidCents ?? 0) === 0 ? "—" : shownMoney(summary?.paidCents ?? 0)}
          note={
            !measures.ok
              ? "Earnings could not be loaded. This is not zero."
              : summary?.unknown
                ? "A bank payout is missing on at least one record. This is not a complete total."
                : "Confirmed bank payout"
          }
          tone="amber"
          icon={<IconWallet size={16} />}
        />
        <StatCard
          label="Payout setup"
          value={payoutView.label}
          note={payoutView.state === "setup_required" ? receiveView?.summary ?? payoutView.message : payoutView.message}
          tone={payoutView.state === "ready" ? "violet" : payoutView.needsAction ? "blue" : "amber"}
          icon={<IconWallet size={16} />}
        />
      </section>

      <EarningsPanel
        showHeadline={false}
        showSummaryCards={false}
        currency={summary?.currency || null}
        upcomingCents={summary?.upcomingCents ?? 0}
        processingCents={summary?.processingCents ?? 0}
        paidCents={summary?.paidCents ?? 0}
        returnedCents={summary?.returnedCents ?? 0}
        destination={hasConnectAccount ? "Bank ending hidden" : "Not added"}
        unavailable={measures.ok ? null : { incident: measures.incident }}
        unknown={summary?.unknown ?? false}
        selected={payoutId}
        rows={summary?.rows ?? []}
        agreement={agreement.record}
        agreementOpen={Boolean(agreement.record && params.agreement === agreement.record.id && !payoutId)}
      />

      {receiveView ? (
        <CreatorPayoutMethodsPanel
          view={receiveView}
          error={memberFacingPayoutError(params.error)}
          notice={stripeNote ?? (params.connected ? "Payout account saved." : undefined)}
        />
      ) : (
        <section id="payouts" className="rounded-3xl border border-[#E6ECF7] bg-white p-5 shadow-sm">
          <h2 className="font-display text-base font-bold">Receive payments</h2>
          <p className="mt-1 text-sm text-muted">Create your Influencer Card first, then finish payout setup here.</p>
          <Link href="/claim" className="btn-primary mt-3 inline-flex !py-2 text-sm">
            Create your card
          </Link>
        </section>
      )}

      <Panel title="Collaboration pipeline">
        {hubResult.failed ? (
          <UnavailableNote label="Collaboration payouts" incident={hubResult.incident} href="/creator/earnings" />
        ) : pipeline.length === 0 ? (
          <p className="text-sm text-muted">
            No collaboration pipeline items yet. When brands fund a deal, released and held amounts show here.
          </p>
        ) : (
          <ul className="space-y-3">
            {pipeline.map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-3 rounded-xl border border-[#F0F3FA] px-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{item.title}</p>
                  <p className="text-xs text-muted">{item.counterparty}</p>
                  {item.revisionSummary ? <p className="mt-1 text-xs text-muted">{item.revisionSummary}</p> : null}
                </div>
                <div className="text-right">
                  <StatusPill
                    tone={
                      item.stage === "Released"
                        ? "success"
                        : item.stage === "Funded" || item.stage === "In Progress"
                          ? "info"
                          : "violet"
                    }
                  >
                    {item.stage}
                  </StatusPill>
                  {typeof item.feeCents === "number" && item.currency ? (
                    <p className="mt-1 text-xs text-muted">Fee {formatMoney(item.feeCents, item.currency)}</p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-[#F0F3FA] pt-3 text-sm">
          <Link href="/payments" className="font-semibold text-violet">
            Collaboration payments &amp; statements
          </Link>
          <Link href="/collaboration/hub?view=collaborations#pipeline" className="font-semibold text-violet">
            Open collaboration hub
          </Link>
        </div>
      </Panel>
    </div>
  );
}
