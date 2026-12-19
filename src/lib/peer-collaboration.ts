/**
 * Paired collaborations: 2–3 influencers working together with no business paying.
 *
 *   1. Set up: a member of a connected group writes what they will make and who does what. The
 *      collaboration is VALUED (admin's minimum or the opportunity report's low estimate, whichever is
 *      higher). The value is written into the contract as valued only; nobody is charged it.
 *   2. Split: the fees are shared by admin's default method (audience by default, or equal). A member may
 *      propose another split; it applies only if every member accepts it, otherwise the default applies.
 *   3. Contract: the collaboration fee and the platform fee (Fees & policies → Paired Collaboration Fee /
 *      Paired Platform Fee) are worked out on the value and frozen in the contract with each member's share.
 *   4. Sign and pay: each member signs and pays their share (plus any tax on it). Fees go to the
 *      Operations account and tax to the Tax account. Once every member has signed and paid, it starts.
 */
import { prisma } from "@/lib/db";
import {
  DEFAULT_PEER_SETTINGS,
  effectiveSplit,
  memberCharges,
  normalizePeerSettings,
  peerCollaborationValue,
  shareAmount,
  validProposedSplit,
  type PeerCollaborationSettings,
  type PeerFeeLine,
} from "@/lib/peer-collaboration-pricing";
import { wordingText } from "@/lib/wording/store";

export const PEER_SETTINGS_KEY = "peer.collaboration";
/** Paired collaborations are valued and charged in one currency for every member. */
export const PEER_CURRENCY = "USD";

export async function getPeerSettings(): Promise<PeerCollaborationSettings> {
  const row = await prisma.platformSetting.findUnique({ where: { key: PEER_SETTINGS_KEY } }).catch(() => null);
  return row ? normalizePeerSettings(row.value) : { ...DEFAULT_PEER_SETTINGS, minimumValueCents: { ...DEFAULT_PEER_SETTINGS.minimumValueCents } };
}

export async function savePeerSettings(next: Partial<PeerCollaborationSettings>) {
  const merged = normalizePeerSettings({ ...(await getPeerSettings()), ...next });
  await prisma.platformSetting.upsert({
    where: { key: PEER_SETTINGS_KEY },
    create: { key: PEER_SETTINGS_KEY, value: merged as never },
    update: { value: merged as never },
  });
  return merged;
}

function money(cents: number, currency = PEER_CURRENCY) {
  return `${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

function appOrigin() {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "https://influrios.com").replace(/\/$/, "");
}

async function notify(userId: string | null, notice: { kind: string; sourceId: string; title: string; detail: string; href: string }) {
  if (!userId) return;
  const { syncAccountNotices } = await import("@/lib/account-notices");
  await syncAccountNotices(userId, [notice]).catch(() => undefined);
}

type MemberInput = { slug: string; userId: string | null; displayName: string; audience: number; country: string };

/** The members of a connected group, in their stored order, with their audience. */
async function groupMembers(pairingId: string) {
  const row = await prisma.influencerPairing.findUnique({ where: { id: pairingId } });
  if (!row) return null;
  const { pairingSlugs } = await import("@/lib/influencer-pairing");
  const { getDirectoryCreator } = await import("@/lib/directory");
  const { audienceOf } = await import("@/lib/pairing-groups");
  const slugs = pairingSlugs(row);
  const owners = await prisma.creator.findMany({ where: { slug: { in: slugs } }, select: { slug: true, userId: true, locationCountry: true } });
  const members: MemberInput[] = [];
  for (const slug of slugs) {
    const profile = await getDirectoryCreator(slug);
    const owner = owners.find((item) => item.slug === slug);
    if (!profile || !owner?.userId) return null;
    members.push({ slug, userId: owner.userId, displayName: profile.displayName, audience: audienceOf(profile), country: (owner.locationCountry || profile.locationCountry || "").trim() });
  }
  const report = row.reportJson && typeof row.reportJson === "object" ? (row.reportJson as { earningRange?: { low?: number } }) : null;
  return { row, members, estimateLowCents: Math.round(Number(report?.earningRange?.low ?? 0) * 100) };
}

async function countryCodeFor(name: string) {
  const { resolveCountry } = await import("@/lib/countries");
  return resolveCountry(name)?.code ?? (name.trim().length === 2 ? name.trim().toUpperCase() : "");
}

/** Paired collaborations this influencer is in that are not completed or cancelled, against the plan row. */
export async function peerAllowanceFor(slug: string): Promise<{ used: number; limit: number } | null> {
  const { creatorEntitlementsForSlug } = await import("@/lib/entitlements-db");
  const limits = await creatorEntitlementsForSlug(slug).catch(() => null);
  if (!limits) return null;
  const used = await prisma.peerCollaboration.count({
    where: { status: { notIn: ["completed", "cancelled"] }, members: { some: { slug } } },
  });
  return { used, limit: limits.peerCollabsMax };
}

/** Set up a paired collaboration from a group where everyone said "interested". */
export async function startPeerCollaboration(input: {
  userId: string;
  pairingId: string;
  title: string;
  scope: string;
  roles: Record<string, string>;
  /** Shares in basis points, in member order, when the member wants a split other than the default. */
  proposedSplit?: number[] | null;
}) {
  const title = input.title.trim();
  const scope = input.scope.trim();
  if (title.length < 3) return { ok: false as const, error: "Give the collaboration a title." };
  if (scope.length < 20) return { ok: false as const, error: "Describe what you'll make together (at least 20 characters)." };
  const group = await groupMembers(input.pairingId);
  if (!group) return { ok: false as const, error: "That group could not be found, or a member has no account." };
  if (group.row.status !== "connected") return { ok: false as const, error: "Every member must say they're interested first." };
  const me = group.members.find((member) => member.userId === input.userId);
  if (!me) return { ok: false as const, error: "Only a member of this group can set it up." };
  const open = await prisma.peerCollaboration.findFirst({ where: { pairingId: input.pairingId, status: { notIn: ["cancelled"] } }, select: { id: true } });
  if (open) return { ok: true as const, id: open.id, existing: true };
  const allowance = await peerAllowanceFor(me.slug);
  if (allowance && allowance.used >= allowance.limit) {
    return {
      ok: false as const,
      error:
        allowance.limit <= 0
          ? "Paired collaborations are not included on your plan. Upgrade from Billing to set one up."
          : await wordingText("peer.full", { limit: allowance.limit }),
    };
  }
  const proposed = input.proposedSplit?.length ? input.proposedSplit : null;
  if (proposed && !validProposedSplit(proposed, group.members.length)) {
    return { ok: false as const, error: "A split needs a share for every member, each at least 5%, adding up to 100%." };
  }
  const settings = await getPeerSettings();
  const value = peerCollaborationValue({ currency: PEER_CURRENCY, settings, estimateLowCents: group.estimateLowCents });
  const split = effectiveSplit({ audiences: group.members.map((member) => member.audience), method: settings.splitMethod });
  const differs = proposed && proposed.some((value, index) => value !== split.bps[index]);
  const created = await prisma.peerCollaboration.create({
    data: {
      pairingId: input.pairingId,
      title: title.slice(0, 160),
      scope: scope.slice(0, 4000),
      currency: PEER_CURRENCY,
      jurisdiction: await countryCodeFor(me.country),
      valueCents: value.valueCents,
      valueBasis: value.basis,
      splitSource: split.source,
      proposedSplitJson: differs ? proposed : undefined,
      status: differs ? "agreeing_split" : "signing",
      createdByUserId: input.userId,
      members: {
        create: group.members.map((member, index) => ({
          slug: member.slug,
          userId: member.userId,
          displayName: member.displayName,
          sortOrder: index,
          audience: Math.min(member.audience, 2_000_000_000),
          shareBps: split.bps[index] ?? 0,
          role: (input.roles[member.slug] ?? "").trim().slice(0, 500),
          splitAccepted: differs ? (member.userId === input.userId ? true : null) : null,
        })),
      },
    },
    include: { members: true },
  });
  if (differs) {
    for (const member of created.members) {
      if (member.userId === input.userId) continue;
      await notify(member.userId, {
        kind: "peer_split_proposed",
        sourceId: created.id,
        title: `${me.displayName} proposed how to share the fees`,
        detail: `For “${created.title}”. Accept it, or the default split applies.`,
        href: `/collaboration/peer/${created.id}`,
      });
    }
    return { ok: true as const, id: created.id, existing: false };
  }
  const issued = await issuePeerContract(created.id);
  if (!issued.ok) return issued;
  return { ok: true as const, id: created.id, existing: false };
}

/** A member's answer to a proposed split. Any decline reverts to the default; everyone accepting applies it. */
export async function answerProposedSplit(input: { userId: string; id: string; accept: boolean }) {
  const row = await prisma.peerCollaboration.findUnique({ where: { id: input.id }, include: { members: { orderBy: { sortOrder: "asc" } } } });
  if (!row) return { ok: false as const, error: "Collaboration not found." };
  if (row.status !== "agreeing_split") return { ok: false as const, error: "The split is already settled." };
  const member = row.members.find((item) => item.userId === input.userId);
  if (!member) return { ok: false as const, error: "Only a member can answer." };
  await prisma.peerCollaborationMember.update({ where: { id: member.id }, data: { splitAccepted: input.accept } });
  const answers = row.members.map((item) => (item.id === member.id ? input.accept : item.splitAccepted));
  if (answers.some((value) => value === null)) return { ok: true as const, status: "agreeing_split" as const };
  const settings = await getPeerSettings();
  const proposed = Array.isArray(row.proposedSplitJson) ? (row.proposedSplitJson as number[]) : null;
  const split = effectiveSplit({
    audiences: row.members.map((item) => item.audience),
    method: settings.splitMethod,
    proposed,
    acceptedBy: answers.map((value) => value === true),
  });
  await prisma.$transaction([
    ...row.members.map((item, index) => prisma.peerCollaborationMember.update({ where: { id: item.id }, data: { shareBps: split.bps[index] ?? 0 } })),
    prisma.peerCollaboration.update({ where: { id: row.id }, data: { splitSource: split.source, status: "signing" } }),
  ]);
  for (const item of row.members) {
    await notify(item.userId, {
      kind: "peer_split_settled",
      sourceId: row.id,
      title: split.source === "members" ? "Everyone agreed the fee split" : "The default fee split applies",
      detail: split.source === "members" ? "The contract is ready to sign." : "Not every member accepted the proposed split, so the default applies. The contract is ready to sign.",
      href: `/collaboration/peer/${row.id}`,
    });
  }
  const issued = await issuePeerContract(row.id);
  return issued.ok ? { ok: true as const, status: "signing" as const, source: split.source } : issued;
}

/** Fee lines for a value, shared by the given shares. */
export async function peerFeeLines(input: { jurisdiction: string; valueCents: number; bps: number[] }): Promise<PeerFeeLine[]> {
  const { resolvePeerFee } = await import("@/lib/collaboration-fees");
  const lines: PeerFeeLine[] = [];
  for (const [purpose, kind, label] of [
    ["peer_collaboration_fee", "collaboration_fee", "Collaboration fee"],
    ["peer_platform_fee", "platform_fee", "Platform fee"],
  ] as const) {
    const fee = await resolvePeerFee(purpose, { jurisdiction: input.jurisdiction, valueCents: input.valueCents });
    lines.push({ kind, label, totalCents: fee.feeCents, perMemberCents: shareAmount(fee.feeCents, input.bps), ruleId: fee.rule?.id ?? "" });
  }
  return lines;
}

/** Tax on one member's share of the fees, by the Influencer collaboration fee rule of their country. */
async function feeTaxFor(country: string, chargeCents: number) {
  if (chargeCents <= 0) return { ok: true as const, taxCents: 0 };
  const { loadCountryRules } = await import("@/lib/tax-settings");
  const { calculateCountryTax } = await import("@/lib/country-tax");
  const rules = await loadCountryRules().catch(() => []);
  const tax = calculateCountryTax({
    rules,
    chargeId: "peer_collaboration_fee",
    family: "influencer_fee",
    countryCode: country,
    baseCents: chargeCents,
    currency: PEER_CURRENCY,
    at: new Date().toISOString(),
  });
  if (tax.ok) return { ok: true as const, taxCents: tax.taxCents ?? 0 };
  // No tax rule for influencer fees in that country: no tax is added. A broken rule stops the contract.
  if (tax.status === "missing_rule") return { ok: true as const, taxCents: 0 };
  return { ok: false as const, error: tax.reason };
}

export function peerContractBody(input: {
  title: string;
  scope: string;
  valueCents: number;
  currency: string;
  splitSource: string;
  members: { displayName: string; role: string; shareBps: number; chargeCents: number; taxCents: number }[];
  fees: PeerFeeLine[];
}) {
  const lines = [
    `PAIRED COLLABORATION AGREEMENT: ${input.title}`,
    "",
    "1. Parties",
    ...input.members.map((member, index) => `   ${index + 1}. ${member.displayName}${member.role ? `: ${member.role}` : ""}`),
    "",
    "2. What the parties will make together",
    `   ${input.scope}`,
    "",
    "3. Value of this collaboration",
    `   This collaboration is valued at ${money(input.valueCents, input.currency)} for the purpose of working out fees only.`,
    "   The value is NOT charged to any party, no business pays it, and no party pays another party under this agreement.",
    "",
    "4. Fees",
    ...input.fees.filter((fee) => fee.totalCents > 0).map((fee) => `   ${fee.label}: ${money(fee.totalCents, input.currency)} in total.`),
    `   The fees are shared ${input.splitSource === "members" ? "as all parties agreed" : input.splitSource === "equal" ? "equally" : "by audience size (square-root weighting; nobody pays less than half an equal share)"}:`,
    ...input.members.map(
      (member) =>
        `   - ${member.displayName}: ${(member.shareBps / 100).toFixed(2)}%, ${money(member.chargeCents, input.currency)}${member.taxCents > 0 ? ` plus ${money(member.taxCents, input.currency)} tax` : ""}.`,
    ),
    "   Each party pays their share when they sign. The collaboration starts once every party has signed and paid.",
    "",
    "5. Showcase",
    "   When the collaboration is completed, Influrios may show it in the parties' past collaborations showcase, where businesses can see it and invite the group to paid brand work.",
  ];
  return lines.join("\n");
}

/** Work out the fees on the value, freeze them with each member's share, and issue the contract. */
export async function issuePeerContract(id: string) {
  const row = await prisma.peerCollaboration.findUnique({ where: { id }, include: { members: { orderBy: { sortOrder: "asc" } } } });
  if (!row) return { ok: false as const, error: "Collaboration not found." };
  if (row.contractId) return { ok: true as const, contractId: row.contractId };
  const bps = row.members.map((member) => member.shareBps);
  const fees = await peerFeeLines({ jurisdiction: row.jurisdiction, valueCents: row.valueCents, bps });
  const charges = memberCharges(fees, row.members.length);
  const creators = await prisma.creator.findMany({ where: { slug: { in: row.members.map((member) => member.slug) } }, select: { slug: true, locationCountry: true } });
  const taxes: number[] = [];
  for (const [index, member] of row.members.entries()) {
    const country = await countryCodeFor(creators.find((item) => item.slug === member.slug)?.locationCountry ?? row.jurisdiction);
    const tax = await feeTaxFor(country, charges[index] ?? 0);
    if (!tax.ok) return { ok: false as const, error: `Tax on ${member.displayName}'s fee could not be worked out: ${tax.error}` };
    taxes.push(tax.taxCents);
  }
  const users = await prisma.user.findMany({ where: { id: { in: row.members.map((member) => member.userId ?? "") } }, select: { id: true, email: true } });
  const body = peerContractBody({
    title: row.title,
    scope: row.scope,
    valueCents: row.valueCents,
    currency: row.currency,
    splitSource: row.splitSource,
    fees,
    members: row.members.map((member, index) => ({ displayName: member.displayName, role: member.role, shareBps: member.shareBps, chargeCents: charges[index] ?? 0, taxCents: taxes[index] ?? 0 })),
  });
  const { contractContentDigest, renderContractPdf, allocateAgreementReference } = await import("@/lib/contract-document");
  const document = await prisma.contractDocument.create({
    data: {
      title: row.title,
      documentType: "peer_collaboration",
      renderedBody: body,
      contentDigest: contractContentDigest(body),
      pdfBytes: renderContractPdf(body, { title: row.title }) as never,
      status: "sent",
      signingChannel: "native",
      createdByUserId: row.createdByUserId,
      termsSnapshotJson: {
        peerCollaborationId: row.id,
        valueCents: row.valueCents,
        valueChargedToAnyone: false,
        currency: row.currency,
        splitSource: row.splitSource,
        fees,
        members: row.members.map((member, index) => ({ slug: member.slug, shareBps: member.shareBps, chargeCents: charges[index] ?? 0, taxCents: taxes[index] ?? 0 })),
      } as never,
      parties: {
        create: row.members.map((member) => ({
          role: "peer",
          name: member.displayName,
          email: users.find((user) => user.id === member.userId)?.email ?? "",
          userId: member.userId,
          creatorSlug: member.slug,
          capacity: "Influencer",
          shareBps: member.shareBps,
        })),
      },
    },
  });
  await prisma.contractDocument.update({ where: { id: document.id }, data: { agreementRef: allocateAgreementReference(document.id) } }).catch(() => undefined);
  await prisma.$transaction([
    ...row.members.map((member, index) =>
      prisma.peerCollaborationMember.update({ where: { id: member.id }, data: { chargeCents: charges[index] ?? 0, taxCents: taxes[index] ?? 0 } }),
    ),
    prisma.peerCollaboration.update({ where: { id: row.id }, data: { contractId: document.id, feesJson: fees as never, status: "signing" } }),
  ]);
  for (const member of row.members) {
    await notify(member.userId, {
      kind: "peer_contract_ready",
      sourceId: row.id,
      title: `Sign “${row.title}”`,
      detail: "Your share of the fees is paid when you sign.",
      href: `/collaboration/peer/${row.id}`,
    });
  }
  return { ok: true as const, contractId: document.id };
}

/** Sign as a member, then open checkout for their share (nothing to pay: marked paid straight away). */
export async function signAndPay(input: { userId: string; email: string; id: string; typedName: string; signatureInkJson?: string | null }) {
  const row = await prisma.peerCollaboration.findUnique({ where: { id: input.id }, include: { members: true } });
  if (!row) return { ok: false as const, error: "Collaboration not found." };
  if (row.status !== "signing" || !row.contractId) return { ok: false as const, error: "This collaboration is not ready to sign." };
  const member = row.members.find((item) => item.userId === input.userId);
  if (!member) return { ok: false as const, error: "Only a member can sign." };
  if (!member.signedAt) {
    const { signNativeContractParty } = await import("@/lib/contract-document");
    const signed = await signNativeContractParty({ documentId: row.contractId, userId: input.userId, email: input.email, typedName: input.typedName, signatureInkJson: input.signatureInkJson });
    if (!signed.ok) return signed;
    await prisma.peerCollaborationMember.update({ where: { id: member.id }, data: { signedAt: new Date() } });
  }
  if (member.paidAt) return { ok: true as const, paid: true };
  const total = member.chargeCents + member.taxCents;
  if (total <= 0) {
    await prisma.peerCollaborationMember.update({ where: { id: member.id }, data: { paidAt: new Date(), gateway: "none" } });
    await maybeStart(row.id);
    return { ok: true as const, paid: true };
  }
  // The member pays, so the gateway of the member's own country takes it (not the collaboration's country).
  const { userPayerCountry } = await import("@/lib/payer-country");
  const payerCountry = await userPayerCountry(input.userId);
  const opened = await openPeerCheckout({ peerId: row.id, memberId: member.id, amountCents: total, title: row.title, email: input.email, userId: input.userId, countryCode: payerCountry || null });
  if (!opened.ok) return opened;
  await prisma.peerCollaborationMember.update({ where: { id: member.id }, data: { gateway: opened.gateway, paymentRef: opened.reference } });
  return { ok: true as const, paid: false, url: opened.url };
}

async function openPeerCheckout(input: { peerId: string; memberId: string; amountCents: number; title: string; email: string; userId: string; countryCode?: string | null }) {
  const back = `${appOrigin()}/collaboration/peer/${input.peerId}`;
  const { openOneOffFeeCheckout } = await import("@/lib/providers");
  return openOneOffFeeCheckout({
    reference: `peer_${input.memberId}`.slice(0, 64),
    amountCents: input.amountCents,
    currency: PEER_CURRENCY,
    title: `Influrios fees: ${input.title}`,
    email: input.email,
    successUrl: `${back}?paid=1`,
    backUrl: back,
    metadata: { purpose: "peer_collaboration_fee", peerId: input.peerId, memberId: input.memberId, userId: input.userId },
    countryCode: input.countryCode,
  });
}

/**
 * A member's payment arrived (from the gateway's event). Marks them paid, moves the fees to Operations
 * and the tax to Tax, and starts the collaboration once everyone has signed and paid. Safe to repeat.
 */
export async function confirmPeerPayment(input: { memberId: string; gateway: string; paymentRef: string; chargeId?: string }) {
  const member = await prisma.peerCollaborationMember.findUnique({ where: { id: input.memberId }, include: { peerCollaboration: true } });
  if (!member) return { ok: false as const, error: "Member not found." };
  if (member.paidAt) return { ok: true as const, duplicate: true };
  await prisma.peerCollaborationMember.update({ where: { id: member.id }, data: { paidAt: new Date(), gateway: input.gateway, paymentRef: member.paymentRef || input.paymentRef } });
  await moveMemberFees({ memberId: member.id, gateway: input.gateway, chargeId: input.chargeId }).catch(() => undefined);
  await maybeStart(member.peerCollaborationId);
  return { ok: true as const, duplicate: false };
}

/** Fees to Operations and tax to Tax, each recorded as a money movement before the gateway is called. */
export async function moveMemberFees(input: { memberId: string; gateway: string; chargeId?: string }) {
  const member = await prisma.peerCollaborationMember.findUnique({ where: { id: input.memberId } });
  if (!member) return;
  const ref = `peer:${member.peerCollaborationId}:${member.id}`;
  const { platformAccountId } = await import("@/lib/platform-accounts");
  const moves = [
    { kind: "fee_transfer" as const, toRole: "OPERATIONS" as const, amountCents: member.chargeCents, key: `peerfee_${member.id}` },
    { kind: "tax_transfer" as const, toRole: "TAX" as const, amountCents: member.taxCents, key: `peertax_${member.id}` },
  ].filter((move) => move.amountCents > 0);
  for (const move of moves) {
    const destination = await platformAccountId(input.gateway, move.toRole);
    if (!destination) continue; // stays in the Collaboration account; the balance check lists it
    const { moveOwnFunds } = await import("@/lib/providers");
    await moveOwnFunds(input.gateway, {
      kind: move.kind,
      toRole: move.toRole,
      destination,
      amountCents: move.amountCents,
      currency: PEER_CURRENCY,
      ref,
      key: move.key,
      reference: `${move.kind === "tax_transfer" ? "Tax" : "Fees"} paired collaboration ${member.peerCollaborationId}`.slice(0, 140),
      chargeId: input.chargeId,
    });
  }
}

/** Every member signed and paid: the collaboration starts. */
async function maybeStart(id: string) {
  const row = await prisma.peerCollaboration.findUnique({ where: { id }, include: { members: true } });
  if (!row || row.status !== "signing") return;
  if (!row.members.every((member) => member.signedAt && member.paidAt)) return;
  await prisma.peerCollaboration.update({ where: { id }, data: { status: "active", startedAt: new Date() } });
  for (const member of row.members) {
    await notify(member.userId, {
      kind: "peer_started",
      sourceId: row.id,
      title: `“${row.title}” has started`,
      detail: "Everyone signed and paid their share of the fees.",
      href: `/collaboration/peer/${row.id}`,
    });
  }
}

/** What setting up a group would cost, before anything is created: value, fees and each member's share. */
export async function previewPeerCollaboration(input: { userId: string; pairingId: string }) {
  const group = await groupMembers(input.pairingId);
  if (!group) return { ok: false as const, error: "That group could not be found, or a member has no account." };
  if (!group.members.some((member) => member.userId === input.userId)) return { ok: false as const, error: "Only a member of this group can set it up." };
  if (group.row.status !== "connected") return { ok: false as const, error: "Every member must say they're interested first." };
  const existing = await prisma.peerCollaboration.findFirst({ where: { pairingId: input.pairingId, status: { notIn: ["cancelled"] } }, select: { id: true } });
  const settings = await getPeerSettings();
  const value = peerCollaborationValue({ currency: PEER_CURRENCY, settings, estimateLowCents: group.estimateLowCents });
  const split = effectiveSplit({ audiences: group.members.map((member) => member.audience), method: settings.splitMethod });
  const me = group.members.find((member) => member.userId === input.userId)!;
  const fees = await peerFeeLines({ jurisdiction: await countryCodeFor(me.country), valueCents: value.valueCents, bps: split.bps });
  const charges = memberCharges(fees, group.members.length);
  return {
    ok: true as const,
    existingId: existing?.id ?? null,
    value,
    split,
    fees,
    members: group.members.map((member, index) => ({ slug: member.slug, displayName: member.displayName, audience: member.audience, shareBps: split.bps[index] ?? 0, chargeCents: charges[index] ?? 0 })),
  };
}

export async function loadPeerCollaboration(id: string) {
  return prisma.peerCollaboration.findUnique({ where: { id }, include: { members: { orderBy: { sortOrder: "asc" } } } });
}

export { appOrigin as peerAppOrigin, money as peerMoney };
