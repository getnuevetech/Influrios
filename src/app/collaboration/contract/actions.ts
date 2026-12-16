"use server";

import { requireSensitiveStepUp } from "@/lib/member-2fa";
import { countryFromLocationString } from "@/lib/countries";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireBusinessSession } from "@/lib/account-audience";
import { closeBriefForContract, getWorkspace } from "@/lib/business";
import { contractOfferReady } from "@/lib/campaign-contract";
import { getMarketplaceApplication } from "@/lib/marketplace-listings";
import { assertCollabOsV1 } from "@/lib/collab-os";
import { resolveNewAgreementFees } from "@/lib/agreement-fee-engine";
import { disclosureFromPartyQuote, resolveAllInBudget, resolvePartyPlatformFee } from "@/lib/dual-platform-fees";
import { feePlansFor } from "@/lib/fee-plans";
import { resolvePaidAgreementFee } from "@/lib/paid-agreement-fee";
import { buildBusinessCommercialSnapshot, domesticCollaborationGate, teamFundingGate, verifiedDomesticCountry } from "@/lib/payment-engine";
import { resolveLifecycleSnapshot } from "@/lib/milestone-lifecycle";
import {
  buildFinancialPlan,
  canFundContract,
  contractWizardFields,
  countryCodeFromLocation,
  agreementMilestonesGate,
  DEFAULT_AGREEMENT_MILESTONES,
  encodeMilestonesParam,
  evaluatePreContractGates,
  lockFinancialPlan,
  marketplaceProviderGateMessage,
  parseMilestoneDraftsFromForm,
  type MilestoneDraft,
} from "@/lib/contract-wizard";
import { prisma } from "@/lib/db";
import { getDirectoryCreator } from "@/lib/directory";
import { resolveCreatorIdentityVerified } from "@/lib/kyc-document";
import {
  capabilitiesFromJurisdictionRow,
  serviceLevelAllowedByJurisdiction,
} from "@/lib/jurisdiction-capabilities";
import {
  buildFeeDisclosureSummary,
  FEE_DISCLOSURE_LEGAL_KEYS,
  requireFeeDisclosureAccepted,
} from "@/lib/fee-disclosure";
import { hasCurrentLegalRecord, recordLegalEvent } from "@/lib/legal";
import { formatContractMoney } from "@/lib/money";
import { resolveCreatorParties, sendCollaborationContract } from "@/lib/contract-document";
import { buildMilestoneSchedule, milestoneRenderRows } from "@/lib/contract-milestone-schedule";
import { ensureMarketplaceDefaults, marketplaceConfig } from "@/lib/marketplace-ledger";
import { computePayoutReadiness } from "@/lib/payout-readiness";
import { collectionPayoutBlocker, collectionPayoutReady } from "@/lib/providers";
import {
  memberShareSnapshot,
  teamFundingReady,
  teamMemberReadiness,
  wizardParties,
} from "@/lib/team-proposal";
import { loadGatewayAccounts } from "@/lib/payout-gateway-accounts";

const BASE = "/collaboration/contract";

function dollarsToCents(raw: string) {
  const amount = Number(String(raw).replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.round(amount * 100);
}

function redirectError(message: string, qs: URLSearchParams): never {
  qs.set("error", message);
  redirect(`${BASE}?${qs.toString()}`);
}

/** The milestones the business entered; one milestone for the whole amount when none were sent. */
function readDrafts(formData: FormData): MilestoneDraft[] {
  const titles = formData.getAll("milestoneTitle").map((v) => String(v));
  const percents = formData.getAll("milestonePercent").map((v) => String(v));
  const drafts = parseMilestoneDraftsFromForm({ titles, percents });
  return drafts.length ? drafts : DEFAULT_AGREEMENT_MILESTONES;
}

export async function actionFundSignedContract(formData: FormData) {
  await requireSensitiveStepUp(); // Two-step verification (security review M8).
  const account = await requireBusinessSession("/collaboration/contracts");
  const ws = await getWorkspace(account.id);
  const documentId = String(formData.get("contractDocumentId") ?? "").trim();
  const { fundSignedAgreement } = await import("@/lib/signed-funding-apply");
  const funded = await fundSignedAgreement({
    documentId,
    workspaceId: ws.businessId,
    payoutMethod: String(formData.get("payoutMethod") ?? ""),
    submitted: { workspaceId: ws.businessId },
  });
  if (!funded.ok) {
    redirect(`/collaboration/contracts/${documentId}?error=${encodeURIComponent(funded.error)}`);
  }
  revalidatePath("/payments");
  revalidatePath(`/collaboration/contracts/${documentId}`);
  redirect(`/payments?created=${funded.id}`);
}

export async function actionSubmitContractWizard(formData: FormData) {
  await assertCollabOsV1();
  const account = await requireBusinessSession(BASE);

  const termsOk = await hasCurrentLegalRecord({
    documentKey: "business-terms",
    userId: account.id,
  }).catch(() => false);
  if (!termsOk) {
    redirect(`/collaboration/business?error=${encodeURIComponent("Agree to the Business / Brand Terms before starting a contract.")}`);
  }

  const ws = await getWorkspace(account.id);
  const creatorSlug = String(formData.get("creatorSlug") ?? "").trim();
  const teamProposalId = String(formData.get("teamProposalId") ?? "").trim();
  const collaborationId = String(formData.get("collaborationId") ?? "").trim() || undefined;
  const applicationId = String(formData.get("applicationId") ?? "").trim();
  const businessName = String(formData.get("businessName") ?? ws.name).trim() || ws.name;
  const title = String(formData.get("title") ?? "").trim();
  const scope = String(formData.get("scope") ?? "").trim();
  const commercial = String(formData.get("commercial") ?? "").trim();
  const jurisdictionCode = String(formData.get("jurisdictionCode") ?? "").trim().toUpperCase();
  const serviceLevel = contractWizardFields({
    jurisdiction: jurisdictionCode,
    serviceLevel: String(formData.get("serviceLevel") ?? ""),
  }).serviceLevel;
  const grossCents = dollarsToCents(String(formData.get("grossUsd") ?? ""));
  const partyAccepted = formData.get("partyAccepted") === "on";
  const feeDisclosureAccepted = formData.get("feeDisclosureAccepted") === "on";
  const intent = String(formData.get("intent") ?? "preview");

  const briefId = String(formData.get("briefId") ?? "").trim();
  const qs = new URLSearchParams();
  qs.set("creator", creatorSlug);
  if (teamProposalId) qs.set("team", teamProposalId);
  if (collaborationId) qs.set("collaboration", collaborationId);
  if (briefId) qs.set("brief", briefId);
  if (applicationId) qs.set("application", applicationId);
  const contractCurrency = String(formData.get("contractCurrency") ?? "").trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(contractCurrency)) qs.set("currency", contractCurrency);
  qs.set("title", title);
  qs.set("scope", scope);
  qs.set("commercial", commercial);
  qs.set("jurisdiction", jurisdictionCode);
  qs.set("serviceLevel", serviceLevel);
  // Keep the chosen payout method when the page reloads (Refresh preview cleared it before).
  const payoutMethodEntered = String(formData.get("payoutMethod") ?? "").trim();
  if (payoutMethodEntered) qs.set("payoutMethod", payoutMethodEntered);
  qs.set("gross", String(formData.get("grossUsd") ?? ""));
  const drafts = readDrafts(formData);
  // Keep what the business entered if the wizard redirects back.
  qs.set("milestones", encodeMilestonesParam(drafts));
  if (partyAccepted) qs.set("accepted", "1");
  if (feeDisclosureAccepted) qs.set("feeDisclosure", "1");

  const contractDocumentIdEarly = String(formData.get("contractDocumentId") ?? "").trim();
  if (intent === "fund") {
    if (!contractDocumentIdEarly) {
      redirectError("Open the signed agreement and start funding from that agreement.", qs);
    }
    const { fundSignedAgreement } = await import("@/lib/signed-funding-apply");
    // Funding compares what was submitted against the signed terms (submittedTermsDiffer).
    const customMilestones = formData.getAll("milestoneTitle").length ? drafts : null;
    const funded = await fundSignedAgreement({
      documentId: contractDocumentIdEarly,
      workspaceId: ws.businessId,
      payoutMethod: String(formData.get("payoutMethod") ?? ""),
      submitted: {
        workspaceId: ws.businessId,
        collaborationId,
        applicationId,
        teamProposalId,
        creatorSlug,
        currency: contractCurrency,
        grossCents,
        customMilestones,
      },
    });
    if (!funded.ok) {
      qs.set("step", "funding");
      redirectError(funded.error, qs);
    }
    revalidatePath(BASE);
    revalidatePath("/payments");
    revalidatePath("/collaboration/business");
    revalidatePath(`/collaboration/contracts/${contractDocumentIdEarly}`);
    redirect(`/payments?created=${funded.id}`);
  }

  if (!creatorSlug || !title || !scope || grossCents <= 0) {
    redirectError("Add the influencer, title, scope, and a gross amount.", qs);
  }
  if (!jurisdictionCode) redirectError("Choose a jurisdiction.", qs);
  if (!serviceLevel) redirectError("Choose a collaboration service level.", qs);

  const creator = await getDirectoryCreator(creatorSlug);
  if (!creator) redirectError("That influencer was not found in the directory.", qs);

  let linkedCollaborationId: string | null = null;
  if (collaborationId) {
    const collab = await prisma.collaboration.findUnique({ where: { id: collaborationId } });
    if (!collab) redirectError("That collaboration record was not found.", qs);
    if (collab.initiatorSlug !== creatorSlug && collab.recipientSlug !== creatorSlug) {
      redirectError("The selected influencer is not a party on that collaboration.", qs);
    }
    linkedCollaborationId = collab.id;
  }

  await ensureMarketplaceDefaults();
  const config = await marketplaceConfig();
  const { getLaunchGate } = await import("@/lib/launch-gate");
  const fundingSwitches = await getLaunchGate().catch(() => null);
  // The business sets the milestones (any plan); the instalment-funding switch does not limit them.
  const milestoneGate = agreementMilestonesGate(drafts);
  if (!milestoneGate.ok) {
    qs.set("step", "milestones");
    redirectError(milestoneGate.error, qs);
  }

  const creatorCountry =
    countryCodeFromLocation(creator.locationCountry) ??
    (jurisdictionCode.length === 2 ? jurisdictionCode : null);
  // Influencers are paid from the gateway the deal is funded on, so their payout account must be on it.
  const { dealPayoutRoute } = await import("@/lib/payment-gateway-resolver");
  const route = await dealPayoutRoute(jurisdictionCode);

  const [dbCreator, businessProfile] = await Promise.all([
    prisma.creator.findUnique({ where: { slug: creatorSlug } }).catch(() => null),
    prisma.businessProfile.findUnique({ where: { userId: account.id }, select: { verifiedCountryCode: true, geography: true } }).catch(() => null),
  ]);
  const identityVerified = dbCreator
    ? await resolveCreatorIdentityVerified({
        creatorId: dbCreator.id,
        creatorSlug: dbCreator.slug,
        identityVerified: dbCreator.identityVerified,
      }).catch(() => dbCreator.identityVerified === "VERIFIED")
    : false;
  const payoutReadiness = dbCreator
    ? await computePayoutReadiness({
        creatorId: dbCreator.id,
        identityVerified,
        locationCountry: dbCreator.locationCountry ?? creator.locationCountry,
      }).catch(() => null)
    : null;

  const jurisdiction = config.jurisdictions.find((row) => row.code === jurisdictionCode);
  const assignedProviderCode = jurisdiction?.providerCode || "primary";
  const provider =
    config.providers.find((row) => row.code === assignedProviderCode) ??
    (assignedProviderCode === "primary" ? config.provider : null);
  const marketplaceGate = marketplaceProviderGateMessage(provider, assignedProviderCode);

  const caps = jurisdiction ? capabilitiesFromJurisdictionRow(jurisdiction) : null;
  const feeBoundary = resolvePaidAgreementFee({ statedServiceLevel: serviceLevel, grossCents });
  const feeServiceLevel = feeBoundary.feeServiceLevel;
  if (caps) {
    const serviceGate = serviceLevelAllowedByJurisdiction(caps, serviceLevel);
    if (!serviceGate.ok) redirectError(serviceGate.error, qs);
    if (feeServiceLevel !== serviceLevel) {
      const feeGate = serviceLevelAllowedByJurisdiction(caps, feeServiceLevel);
      if (!feeGate.ok) redirectError(feeGate.error, qs);
    }
  }

  const gatewayAccounts = dbCreator ? await loadGatewayAccounts(dbCreator.id).catch(() => []) : [];
  const routeGateInput = {
    providerCode: route.providerCode,
    providerName: route.providerName,
    routeReady: route.ready,
    routeBlocker: route.ready ? null : route.reason,
    accounts: gatewayAccounts,
  };
  let gates = evaluatePreContractGates({
    businessName,
    creatorSlug,
    identityVerified,
    creatorCountryKnown: Boolean(creatorCountry),
    corridorActive: payoutReadiness ? payoutReadiness.corridorActive : Boolean(creatorCountry),
    paymentRouteReady: collectionPayoutReady(routeGateInput),
    paymentRouteBlocker: collectionPayoutBlocker(routeGateInput),
    jurisdictionProtectedPayments: Boolean(jurisdiction?.protectedPaymentsEnabled),
    marketplaceProviderReady: marketplaceGate.ready,
    marketplaceProviderBlocker: marketplaceGate.ready ? null : marketplaceGate.blocker,
  });

  let teamShares: { label: string; shareBps: number }[] | null = null;
  if (teamProposalId) {
    const proposal = await prisma.teamProposal.findUnique({
      where: { id: teamProposalId },
      include: { members: { orderBy: { createdAt: "asc" } } },
    });
    if (!proposal || proposal.workspaceId !== ws.businessId) {
      redirectError("That team proposal is not on this workspace.", qs);
    }
    const parties = wizardParties(proposal);
    if (!parties) redirectError("Every creator must accept before the contract opens.", qs);
    if (proposal.fundingId) redirectError("This team proposal already has a funding instruction.", qs);
    const checks = await Promise.all(
      parties.map((party) =>
        teamMemberReadiness({
          creatorSlug: party.creatorSlug,
          businessName,
          jurisdictionCode,
          jurisdictionProtectedPayments: Boolean(jurisdiction?.protectedPaymentsEnabled),
          marketplaceProviderReady: Boolean(provider?.ready),
        }),
      ),
    );
    const ready = teamFundingReady({
      status: proposal.status,
      payoutReady: checks.map((check) => check.ready),
    });
    gates = ready.ok
      ? { ok: true, status: "ROUTE_READY", blockers: [] }
      : {
          ok: false,
          status: "ROUTE_BLOCKED",
          blockers: checks.flatMap((check) => check.blockers),
        };
    teamShares = memberShareSnapshot(parties);
    if (!teamShares) redirectError("Team creator shares must add up to 100%.", qs);
    const teamGate = teamFundingGate(parties.length, fundingSwitches?.teamFundingEnabled === true);
    if (!teamGate.ok) redirectError(teamGate.error, qs);
  }

  qs.set("step", intent === "fund" ? "funding" : intent === "accept" ? "accept" : "preview");

  if (intent === "preview" || intent === "accept") {
    if (!gates.ok && intent === "accept") {
      qs.set("step", "payment_readiness");
      redirectError(gates.blockers[0] ?? "Payment readiness is incomplete.", qs);
    }
    qs.set("step", intent === "accept" ? "accept" : "preview");
    redirect(`${BASE}?${qs.toString()}`);
  }

  if (intent !== "sign") {
    const fundGate = canFundContract({
      gates,
      milestones: milestoneGate,
      accepted: partyAccepted,
    });
    if (!fundGate.ok) {
      qs.set("step", gates.ok ? "accept" : "payment_readiness");
      redirectError(fundGate.error, qs);
    }
  }

  const amountMode = String(formData.get("amountInputMode") ?? "gross") === "all_in" ? "all_in" : "gross";
  if (amountMode === "all_in" && fundingSwitches?.allInBudgetEntryEnabled !== true) {
    qs.set("step", "commercial");
    redirectError("All-in budget entry is off. Turn it on in Payment settings, or enter gross influencer compensation.", qs);
  }
  // Plan-based fee rules: each side's own plan now. A team agreement uses the general influencer rules.
  const feePlans = await feePlansFor({ workspaceId: ws.businessId, creatorSlugs: teamProposalId ? [] : [creatorSlug] });
  const quote =
    amountMode === "all_in"
      ? await resolveAllInBudget({ jurisdiction: jurisdictionCode, serviceLevel: feeServiceLevel, ...feePlans }, grossCents).catch(() => null)
      : await resolvePartyPlatformFee(
          {
            jurisdiction: jurisdictionCode,
            serviceLevel: feeServiceLevel,
            grossValueCents: grossCents,
            ...feePlans,
          },
          "business",
        ).catch(() => null);
  if (!quote?.ok) {
    qs.set("step", "preview");
    redirectError(quote?.error ?? "A fee quote is required before accepting the fee disclosure.", qs);
  }
  const influencerQuote = await resolvePartyPlatformFee(
    {
      jurisdiction: jurisdictionCode,
      serviceLevel: feeServiceLevel,
      grossValueCents: quote.grossInfluencerCompensationCents,
      ...feePlans,
    },
    "influencer",
  ).catch(() => null);
  const agreement = await resolveNewAgreementFees(
    {
      jurisdiction: jurisdictionCode,
      serviceLevel: feeServiceLevel,
      grossValueCents: quote.grossInfluencerCompensationCents,
      ...feePlans,
    },
    drafts.map((row) => row.shareBps),
  ).catch(() => null);
  if (!agreement?.ok) {
    qs.set("step", "preview");
    redirectError(agreement?.error ?? "The activation and collaboration fees could not be quoted.", qs);
  }
  if (agreement.businessPlatformFeeCents !== quote.feeCents || agreement.businessPaysCents !== quote.totalCents) {
    qs.set("step", "preview");
    redirectError("The activation split does not match the business fee.", qs);
  }
  const disclosureServiceLevel = feeServiceLevel;

  const disclosureGate = requireFeeDisclosureAccepted({
    accepted: feeDisclosureAccepted,
    disclosure: disclosureFromPartyQuote(quote, {
      jurisdiction: jurisdictionCode,
      serviceLevel: disclosureServiceLevel,
      currency: jurisdiction?.currency,
    }),
  });
  if (!disclosureGate.ok) {
    qs.set("step", "accept");
    redirectError(disclosureGate.error, qs);
  }

  await recordLegalEvent({
    trigger: "collaboration",
    context: `contract_fee_disclosure:${creatorSlug}:${jurisdictionCode}`,
    userId: account.id,
    userRole: "business",
    extraKeys: [...FEE_DISCLOSURE_LEGAL_KEYS],
  }).catch(() => null);

  const lifecycle = resolveLifecycleSnapshot({
    jurisdictionReviewWindowHours: jurisdiction?.reviewWindowHours,
    jurisdictionMaxRevisions: jurisdiction?.maxRevisions,
    settingsReviewWindowHours: config.reviewWindowHours,
    settingsMaxRevisions: config.maxRevisions,
  });
  const requestedCurrency = String(formData.get("contractCurrency") ?? "").trim().toUpperCase();
  const currency = /^[A-Z]{3}$/.test(requestedCurrency)
    ? requestedCurrency
    : (jurisdiction?.currency ?? "").trim();
  if (!/^[A-Za-z]{3}$/.test(currency)) {
    qs.set("step", "preview");
    redirectError("That jurisdiction has no currency.", qs);
  }
  // The business's country is its Company profile country (the same for agency accounts). Admin
  // verification only marks the business as verified; it does not set a country.
  const businessCountry = countryFromLocationString(businessProfile?.geography)?.code ?? null;
  if (!businessCountry) {
    qs.set("step", "payment_readiness");
    redirectError("Set your business country on Company profile before sending an agreement. Nothing was sent.", qs);
  }
  if (!businessProfile?.verifiedCountryCode) {
    qs.set("step", "payment_readiness");
    redirectError("Your business is not verified yet. Influrios verifies the business before agreements can be sent. Nothing was sent.", qs);
  }
  const verifiedBusinessCountry = verifiedDomesticCountry(businessCountry);
  const kyc = dbCreator
    ? await prisma.creatorKycSubmission
        .findUnique({ where: { creatorSlug: dbCreator.slug }, select: { status: true } })
        .catch(() => null)
    : null;
  // The influencer's country is their profile country — the one source of truth. KYC only says
  // whether the influencer completed the KYC configured for that country; it never holds a country.
  const influencerCountry = countryCodeFromLocation(dbCreator?.locationCountry);
  if (!influencerCountry) {
    qs.set("step", "payment_readiness");
    redirectError("The influencer has not set their country on their profile yet. Nothing was sent.", qs);
  }
  const kycCompleted = kyc?.status === "verified";
  if (!kycCompleted) {
    qs.set("step", "payment_readiness");
    redirectError("The influencer has not completed KYC for their country yet. Nothing was sent.", qs);
  }
  const verifiedInfluencerCountry = verifiedDomesticCountry(influencerCountry);
  const domestic = domesticCollaborationGate({
    businessCountry: verifiedBusinessCountry ?? "",
    influencerCountry: verifiedInfluencerCountry ?? "",
    dealCountry: jurisdictionCode,
    businessVerified: Boolean(verifiedBusinessCountry),
    influencerVerified: Boolean(verifiedInfluencerCountry),
    routeActive: gates.ok,
    currency,
    routeCurrency: (jurisdiction?.currency ?? "").trim(),
    payoutMethod: String(formData.get("payoutMethod") ?? ""),
    crossBorderAllowed: fundingSwitches?.crossBorderFundingEnabled === true,
  });
  if (!domestic.ok) {
    qs.set("step", "payment_readiness");
    redirectError(domestic.error, qs);
  }
  const minorDigits = jurisdiction?.minorDigits;
  if (typeof minorDigits !== "number" || !Number.isInteger(minorDigits)) {
    qs.set("step", "preview");
    redirectError("That jurisdiction has no minor digits.", qs);
  }
  const { loadProcessTimings } = await import("@/lib/process-timing");
  const quoteHours = (await loadProcessTimings().catch(() => null))?.quoteValidHours ?? 168;
  const { collaborationCheckout, checkoutTaxLines } = await import("@/lib/country-tax");
  const { loadCountryRules } = await import("@/lib/tax-settings");
  const countryRules = await loadCountryRules().catch(() => []);
  const typedBusinessCode = String(formData.get("businessDiscountCode") ?? "");
  let planBusinessFeeCents = quote.feeCents;
  let planBusinessPaysCents = agreement.businessPaysCents;
  let planActivationFeeCents = agreement.activationFeeCents;
  let planCollaborationFeeCents = agreement.businessCollaborationFeeCents;
  let planPlatformTotal = agreement.platformFeesTotalCents;
  let discountAdjustments: import("@/lib/discount-codes").DiscountAdjustment[] = [];
  let discountOffer: Awaited<ReturnType<typeof import("@/lib/discount-store").findDiscountOffer>> = null;
  let discountedAllocations: {
    grossCents: number;
    businessCollaborationFeeCents: number;
    influencerFeeCents: number;
    influencerNetCents: number;
  }[] | null = null;
  if (typedBusinessCode.trim()) {
    const { priceCollaboration } = await import("@/lib/discount-codes");
    const { customerUseCount, findDiscountOffer } = await import("@/lib/discount-store");
    discountOffer = await findDiscountOffer(typedBusinessCode);
    const prior = discountOffer ? await customerUseCount(discountOffer.id, account.id) : 0;
    const priced = priceCollaboration({
      grossCents: quote.grossInfluencerCompensationCents,
      businessFeeCents: quote.feeCents,
      influencerFeeCents: influencerQuote?.ok ? influencerQuote.feeCents : 0,
      weightsBps: drafts.map((row) => row.shareBps),
      businessTyped: typedBusinessCode,
      businessOffer: discountOffer,
      influencerOffer: null,
      countryCode: jurisdictionCode,
      currency,
      serviceLevel: feeServiceLevel,
      accountId: account.id,
      at: new Date().toISOString(),
      rules: countryRules,
      priorBusinessUses: prior,
    });
    if (!priced.ok || !discountOffer) {
      qs.set("step", "preview");
      redirectError(priced.ok ? "This code is not valid." : "reason" in priced ? priced.reason : priced.error, qs);
    }
    const saved = quote.feeCents - priced.netBusinessFeeCents;
    planCollaborationFeeCents = Math.max(0, agreement.businessCollaborationFeeCents - saved);
    planActivationFeeCents = priced.netBusinessFeeCents - planCollaborationFeeCents;
    planBusinessFeeCents = priced.netBusinessFeeCents;
    planBusinessPaysCents = priced.beforeTaxBusinessPaysCents;
    planPlatformTotal = priced.netBusinessFeeCents + (influencerQuote?.ok ? influencerQuote.feeCents : 0);
    discountAdjustments = priced.adjustments.filter((row) => row.charge === "business_collaboration_fee");
    const { discountedMilestoneTransfers } = await import("@/lib/discount-codes");
    const transfers = discountedMilestoneTransfers({
      grossCents: quote.grossInfluencerCompensationCents,
      netBusinessFeeCents: planBusinessFeeCents,
      netInfluencerFeeCents: influencerQuote?.ok ? influencerQuote.feeCents : 0,
      weightsBps: drafts.map((row) => row.shareBps),
    });
    if (!transfers.ok) {
      qs.set("step", "preview");
      redirectError(transfers.error, qs);
    }
    discountedAllocations = transfers.rows.map((row) => ({
      grossCents: row.grossCents,
      businessCollaborationFeeCents: row.businessFeeCents,
      influencerFeeCents: row.influencerFeeCents,
      influencerNetCents: row.influencerNetCents,
    }));
  }
  const fundedTax = collaborationCheckout({
    rules: countryRules,
    countryCode: jurisdictionCode,
    currency,
    compensationCents: quote.grossInfluencerCompensationCents,
    businessFeeCents: planBusinessFeeCents,
    influencerFeeCents: influencerQuote?.ok ? influencerQuote.feeCents : 0,
    at: new Date().toISOString(),
  });
  if (!fundedTax.ok) {
    // An agreement signed with unresolved tax can be funded but never released. Stop before anyone signs.
    qs.set("step", "preview");
    redirectError(
      `Tax for ${jurisdictionCode} is not set up, so this agreement could not be paid out after signing. An admin must add the ${jurisdictionCode} tax rule under Payment settings. Nothing was sent.`,
      qs,
    );
  }
  const tax = fundedTax.ok
    ? {
        status: checkoutTaxLines(fundedTax).every((line) => line.amountCents === 0) ? "approved_zero" as const : "approved" as const,
        lines: checkoutTaxLines(fundedTax).map((line) => ({
          type: line.type,
          ruleVersion: "country",
          basisCents: line.basisCents,
          amountCents: line.amountCents,
          currency,
          liableParty: line.liableParty,
          disposition: line.disposition,
        })),
      }
    : undefined;
  const signedQuote = buildBusinessCommercialSnapshot({
    quote: { ...quote, feeCents: planBusinessFeeCents, totalCents: planBusinessPaysCents },
    influencer: influencerQuote?.ok ? influencerQuote : null,
    tax,
    currency,
    minorDigits,
    milestoneCount: drafts.length,
    amountInputMode: amountMode === "all_in" ? "all_in_budget" : "gross_influencer_compensation",
    validForMs: quoteHours * 60 * 60 * 1000,
    activation: {
      activationFeeCents: planActivationFeeCents,
      businessCollaborationFeeCents: planCollaborationFeeCents,
      activationRuleId: agreement.activationRule.id,
      activationRuleVersion: agreement.activationRule.version,
      allocations: discountedAllocations ?? agreement.allocations,
    },
  });
  if ("ok" in signedQuote) {
    qs.set("step", "preview");
    redirectError(signedQuote.error, qs);
  }
  if (discountAdjustments.length > 0) signedQuote.discountAdjustments = discountAdjustments;
  const plan = buildFinancialPlan({
    grossCents: quote.grossInfluencerCompensationCents,
    currency,
    feeRuleId: quote.rule.id,
    feeRuleVersion: quote.rule.version,
    feeMethod: quote.rule.method,
    feePercentBps: quote.rule.percentBps,
    feeFixedCents: quote.rule.fixedCents,
    totalPlatformFeeCents: planPlatformTotal,
    businessPlatformFeeCents: planBusinessFeeCents,
    influencerPlatformFeeCents: agreement.influencerPlatformFeeCents,
    activationFeeCents: planActivationFeeCents,
    businessPaysCents: planBusinessPaysCents,
    feePayer: "brand",
    fundingCountry: jurisdictionCode,
    creatorCountry: creatorCountry ?? jurisdictionCode,
    payoutCurrency: currency,
    milestones: drafts,
    milestoneSource: "custom",
    reviewWindowHours: lifecycle.reviewWindowHours,
    revisionLimit: lifecycle.revisionLimit,
  });
  if (!plan) redirectError("Could not build a financial plan for those milestones.", qs);
  if (discountedAllocations) {
    plan.milestones = plan.milestones.map((row, index) => {
      const share = discountedAllocations?.[index];
      if (!share) return row;
      return {
        ...row,
        grossCents: share.grossCents,
        businessPlatformFeeCents: share.businessCollaborationFeeCents,
        platformFeeCents: share.influencerFeeCents,
        creatorCents: share.influencerNetCents,
      };
    });
  }

  const locked = lockFinancialPlan({
    ...plan,
    signedQuote,
    feeDisclosure: {
      ...disclosureGate.record,
      summary: buildFeeDisclosureSummary(disclosureGate.record),
      acceptedByUserId: account.id,
    },
  });
  if (intent === "sign" && applicationId) {
    const application = await getMarketplaceApplication(applicationId);
    const ready = contractOfferReady({
      status: application?.status ?? "",
      creatorSlug: application?.creatorSlug,
      shortlistedSlugs: ws.shortlist.map((item) => item.creatorSlug),
    });
    if (!application || !ready) {
      redirectError("The influencer has to accept before an agreement can be created.", qs);
    }
  }

  if (intent === "sign") {
    const members = teamShares
      ? teamShares.map((row) => ({ creatorSlug: row.label, shareBps: row.shareBps }))
      : [{ creatorSlug, shareBps: 10_000 }];
    const creators = await resolveCreatorParties(members);
    if (!creators.ok) redirectError(creators.error, qs);
    let reservationId = "";
    if (discountOffer && discountAdjustments[0]) {
      const { reserveDiscountUse, releaseDiscountReservation } = await import("@/lib/discount-store");
      const reserved = await reserveDiscountUse({
        offer: discountOffer,
        accountId: account.id,
        idempotencyKey: `collaboration-sign:${account.id}:${crypto.randomUUID()}`,
        now: new Date().toISOString(),
        amountCents: discountAdjustments[0].discountCents,
        baseCents: quote.feeCents,
        subjectKind: "collaboration_agreement",
        subjectId: account.id,
        context: {
          charge: "business_collaboration_fee",
          countryCode: jurisdictionCode,
          currency: plan.contractCurrency,
          serviceLevel: feeServiceLevel,
        },
      });
      if (!reserved.ok) redirectError(reserved.reason, qs);
      reservationId = reserved.reservation.id;
      signedQuote.discountReservationKeys = [reserved.reservation.idempotencyKey];
      const sentAttempt = await sendCollaborationContract({
        workspaceId: ws.businessId,
        collaborationId: linkedCollaborationId,
        teamProposalId: teamProposalId || null,
        applicationId: applicationId || null,
        createdByUserId: account.id,
        source: Object.fromEntries(qs.entries()),
        render: {
          title,
          scope,
          commercial,
          jurisdiction: jurisdictionCode,
          serviceLevel,
          currency: plan.contractCurrency,
          grossLabel: formatContractMoney(plan.grossContractValueCents, plan.contractCurrency),
          platformFeeLabel: formatContractMoney(plan.businessPlatformFeeCents ?? plan.totalPlatformFeeCents, plan.contractCurrency),
          creatorCompensationLabel: formatContractMoney(
            Math.max(0, plan.grossContractValueCents - (plan.influencerPlatformFeeCents ?? plan.milestones.reduce((sum, row) => sum + row.platformFeeCents, 0))),
            plan.contractCurrency,
          ),
          businessPlatformFeeLabel: formatContractMoney(plan.businessPlatformFeeCents ?? plan.totalPlatformFeeCents, plan.contractCurrency),
          influencerPlatformFeeLabel: formatContractMoney(
            plan.influencerPlatformFeeCents ?? plan.milestones.reduce((sum, row) => sum + row.platformFeeCents, 0),
            plan.contractCurrency,
          ),
          netCompensationLabel: formatContractMoney(
            Math.max(0, plan.grossContractValueCents - (plan.influencerPlatformFeeCents ?? plan.milestones.reduce((sum, row) => sum + row.platformFeeCents, 0))),
            plan.contractCurrency,
          ),
          businessName,
          businessEmail: account.email,
          parties: [
            {
              role: "business",
              name: account.name || businessName,
              email: account.email,
              userId: account.id,
            },
            ...creators.parties,
          ],
          milestones: milestoneRenderRows(
            buildMilestoneSchedule({
              currency: plan.contractCurrency,
              grossCents: plan.grossContractValueCents,
              influencerFeeCents:
                plan.influencerPlatformFeeCents ??
                plan.milestones.reduce((sum, row) => sum + row.platformFeeCents, 0),
              milestones: plan.milestones.map((milestone) => ({
                title: milestone.title,
                shareBps: milestone.shareBps,
              })),
            }),
          ),
          feeDisclosure: buildFeeDisclosureSummary(disclosureGate.record),
          generatedAt: new Date().toISOString(),
        },
        termsSnapshot: {
          version: 1 as const,
          title,
          businessName,
          jurisdictionCode,
          currency: plan.contractCurrency,
          grossCents: plan.grossContractValueCents,
          serviceLevel,
          originServiceLevel: feeBoundary.originServiceLevel,
          feeServiceLevel,
          workspaceId: ws.businessId,
          collaborationId: linkedCollaborationId,
          applicationId: applicationId || null,
          teamProposalId: teamProposalId || null,
          creators: creators.parties
            .filter((party) => party.role === "creator" && party.creatorSlug)
            .map((party) => ({ slug: party.creatorSlug as string, shareBps: party.shareBps ?? 0 })),
          milestones: plan.milestones.map((milestone) => ({ title: milestone.title, shareBps: milestone.shareBps })),
          financialPlan: locked as unknown as Record<string, unknown>,
          payoutMethod: String(formData.get("payoutMethod") ?? ""),
          lockedAt: locked.lockedAt ?? new Date().toISOString(),
          feePlans: { businessPlan: feePlans.businessPlan },
        },
      });
      if (!sentAttempt.ok) {
        await releaseDiscountReservation(reservationId, "abandoned");
        if ("existingId" in sentAttempt && sentAttempt.existingId) {
          redirect(`/collaboration/contracts/${sentAttempt.existingId}?error=${encodeURIComponent(sentAttempt.error)}`);
        }
        redirectError(sentAttempt.error, qs);
      }
      if (briefId) {
        await closeBriefForContract(briefId, ws.businessId, "deal").catch(() => undefined);
      }
      redirect(`/collaboration/contracts/${sentAttempt.id}`);
    }
    const sent = await sendCollaborationContract({
      workspaceId: ws.businessId,
      collaborationId: linkedCollaborationId,
      teamProposalId: teamProposalId || null,
      applicationId: applicationId || null,
      createdByUserId: account.id,
      source: Object.fromEntries(qs.entries()),
      render: {
        title,
        scope,
        commercial,
        jurisdiction: jurisdictionCode,
        serviceLevel,
        currency: plan.contractCurrency,
        grossLabel: formatContractMoney(plan.grossContractValueCents, plan.contractCurrency),
        platformFeeLabel: formatContractMoney(plan.businessPlatformFeeCents ?? plan.totalPlatformFeeCents, plan.contractCurrency),
        creatorCompensationLabel: formatContractMoney(
          Math.max(0, plan.grossContractValueCents - (plan.influencerPlatformFeeCents ?? plan.milestones.reduce((sum, row) => sum + row.platformFeeCents, 0))),
          plan.contractCurrency,
        ),
        businessPlatformFeeLabel: formatContractMoney(plan.businessPlatformFeeCents ?? plan.totalPlatformFeeCents, plan.contractCurrency),
        influencerPlatformFeeLabel: formatContractMoney(
          plan.influencerPlatformFeeCents ?? plan.milestones.reduce((sum, row) => sum + row.platformFeeCents, 0),
          plan.contractCurrency,
        ),
        netCompensationLabel: formatContractMoney(
          Math.max(0, plan.grossContractValueCents - (plan.influencerPlatformFeeCents ?? plan.milestones.reduce((sum, row) => sum + row.platformFeeCents, 0))),
          plan.contractCurrency,
        ),
        businessName,
        businessEmail: account.email,
        parties: [
          {
            role: "business",
            name: account.name || businessName,
            email: account.email,
            userId: account.id,
          },
          ...creators.parties,
        ],
        milestones: milestoneRenderRows(
            buildMilestoneSchedule({
              currency: plan.contractCurrency,
              grossCents: plan.grossContractValueCents,
              influencerFeeCents:
                plan.influencerPlatformFeeCents ??
                plan.milestones.reduce((sum, row) => sum + row.platformFeeCents, 0),
              milestones: plan.milestones.map((milestone) => ({
                title: milestone.title,
                shareBps: milestone.shareBps,
              })),
            }),
          ),
        feeDisclosure: buildFeeDisclosureSummary(disclosureGate.record),
        generatedAt: new Date().toISOString(),
      },
      termsSnapshot: {
        version: 1 as const,
        title,
        businessName,
        jurisdictionCode,
        currency: plan.contractCurrency,
        grossCents: plan.grossContractValueCents,
        serviceLevel,
        originServiceLevel: feeBoundary.originServiceLevel,
        feeServiceLevel,
        workspaceId: ws.businessId,
        collaborationId: linkedCollaborationId,
        applicationId: applicationId || null,
        teamProposalId: teamProposalId || null,
        creators: creators.parties
          .filter((party) => party.role === "creator" && party.creatorSlug)
          .map((party) => ({ slug: party.creatorSlug as string, shareBps: party.shareBps ?? 0 })),
        milestones: plan.milestones.map((milestone) => ({ title: milestone.title, shareBps: milestone.shareBps })),
        financialPlan: locked as unknown as Record<string, unknown>,
        payoutMethod: String(formData.get("payoutMethod") ?? ""),
        lockedAt: locked.lockedAt ?? new Date().toISOString(),
        feePlans: { businessPlan: feePlans.businessPlan },
      },
    });
    if (!sent.ok) {
      if ("existingId" in sent && sent.existingId) {
        redirect(
          `/collaboration/contracts/${sent.existingId}?error=${encodeURIComponent(sent.error)}`,
        );
      }
      redirectError(sent.error, qs);
    }
    if (briefId) {
      await closeBriefForContract(briefId, ws.businessId, "deal").catch(() => undefined);
    }
    redirect(`/collaboration/contracts/${sent.id}`);
  }

  redirectError("Funding starts from the signed agreement. Nothing was funded.", qs);
}
