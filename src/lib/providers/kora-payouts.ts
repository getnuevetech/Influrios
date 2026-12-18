/**
 * Kora payouts: the influencer's bank account or mobile money wallet, its name check, and milestone
 * payouts to it.
 *
 * Bank account (Nigeria, South Africa; Ghana and Kenya where Kora offers it) or mobile money (Ghana,
 * Kenya). Kora's account lookup returns the holder name, which is compared with the verified ID name; the
 * typed name is never used. Where Kora has no lookup the name check stays "unchecked" and an admin reviews
 * it. The destination is saved as the gateway account's beneficiaryId, e.g. "bank|NG|058|0123456789" or
 * "momo|KE|safaricom-ke|254700000000".
 *
 * A payout is a MoneyMovement (kind influencer_payout) whose externalRef is the Kora transfer reference;
 * signed transfer.success / transfer.failed events settle or fail it.
 */
import { prisma } from "@/lib/db";
import { markMovementFailed, markMovementSent, movementDone, openMovement } from "@/lib/money-movements";
import { KORA_CURRENCY_BY_COUNTRY, koraRequest, readKoraBalances, type KoraEvent } from "@/lib/providers/kora";
import { loadKoraConfig } from "@/lib/providers/kora-config";
import type { KoraEventResult } from "@/lib/providers/kora-events";

export type KoraPayoutMethod = "bank" | "momo";

/** Which payout methods each Kora country offers. Bank in Ghana and Kenya waits on Kora's confirmation. */
export const KORA_PAYOUT_METHODS: Record<string, readonly KoraPayoutMethod[]> = {
  NG: ["bank"],
  ZA: ["bank"],
  GH: ["momo", "bank"],
  KE: ["momo", "bank"],
};

/** Countries where Kora's account lookup returns the holder name. Elsewhere admin reviews the name. */
export const KORA_NAME_LOOKUP: Record<string, readonly KoraPayoutMethod[]> = {
  NG: ["bank"],
  KE: ["bank", "momo"],
};

export type KoraDestination = { method: KoraPayoutMethod; country: string; code: string; number: string };

export function encodeKoraDestination(dest: KoraDestination) {
  return [dest.method, dest.country, dest.code, dest.number].join("|");
}

export function decodeKoraDestination(value: string | null | undefined): KoraDestination | null {
  const [method, country, code, number] = String(value ?? "").split("|");
  if ((method !== "bank" && method !== "momo") || !country || !code || !number) return null;
  return { method, country, code, number };
}

/** Last four digits only, for screens and logs. */
export function maskKoraDestination(dest: KoraDestination | null) {
  if (!dest) return "";
  const tail = dest.number.slice(-4);
  return `${dest.method === "bank" ? "Bank" : "Mobile money"} ${dest.code} ••••${tail}`;
}

/** Checks the typed details before anything is sent to Kora. */
export function koraDestinationProblem(input: { country: string; method: string; code: string; number: string }): string | null {
  const country = input.country.trim().toUpperCase();
  const methods = KORA_PAYOUT_METHODS[country];
  if (!methods) return "Kora pays out in Nigeria, Ghana, Kenya and South Africa.";
  if (!methods.includes(input.method as KoraPayoutMethod)) return "That payout method is not offered in your country.";
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(input.code.trim())) return input.method === "bank" ? "Choose your bank." : "Choose your mobile money provider.";
  const digits = input.number.replace(/[\s-]/g, "");
  if (input.method === "bank") {
    if (country === "NG" && !/^\d{10}$/.test(digits)) return "A Nigerian account number has 10 digits.";
    if (!/^\d{6,20}$/.test(digits)) return "Enter the account number, digits only.";
  } else if (!/^\+?\d{9,15}$/.test(digits)) {
    return "Enter the mobile money number with the country code, for example 254700000000.";
  }
  return null;
}

type Listing = { code: string; name: string };
const listCache = new Map<string, { at: number; rows: Listing[] }>();

/** Banks or mobile money providers Kora lists for a country (cached for a day). */
export async function koraPayoutOptions(country: string, method: KoraPayoutMethod, fetchImpl?: typeof fetch): Promise<Listing[]> {
  const key = `${method}:${country}`;
  const cached = listCache.get(key);
  if (cached && Date.now() - cached.at < 86_400_000) return cached.rows;
  const settings = await loadKoraConfig().catch(() => null);
  if (!settings) return [];
  const read = await koraRequest<{ name?: string; code?: string; slug?: string }[]>({
    baseUrl: settings.baseUrl,
    key: settings.publicKey || settings.secretKey,
    method: "GET",
    path: `misc/${method === "bank" ? "banks" : "mobile-money"}?countryCode=${encodeURIComponent(country)}`,
    fetchImpl,
  });
  if (!read.ok || !Array.isArray(read.data)) return [];
  const rows = read.data
    .map((row) => ({ code: String(row.code ?? row.slug ?? "").trim(), name: String(row.name ?? "").trim() }))
    .filter((row) => row.code && row.name)
    .sort((a, b) => a.name.localeCompare(b.name));
  listCache.set(key, { at: Date.now(), rows });
  return rows;
}

/** Holder name from Kora's lookup, "" when Kora has no lookup for this country and method. */
export async function koraHolderName(dest: KoraDestination, fetchImpl?: typeof fetch): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  if (!(KORA_NAME_LOOKUP[dest.country] ?? []).includes(dest.method)) return { ok: true, name: "" };
  const settings = await loadKoraConfig().catch(() => null);
  if (!settings) return { ok: false, error: "Kora is not connected." };
  const currency = KORA_CURRENCY_BY_COUNTRY[dest.country as keyof typeof KORA_CURRENCY_BY_COUNTRY];
  const read = await koraRequest<{ account_name?: string; name?: string }>({
    baseUrl: settings.baseUrl,
    key: settings.secretKey,
    method: "POST",
    path: dest.method === "bank" ? "misc/banks/resolve" : "misc/mobile-money/resolve",
    body: dest.method === "bank" ? { bank: dest.code, account: dest.number, currency } : { operator: dest.code, mobile_number: dest.number, currency },
    fetchImpl,
  });
  if (!read.ok) {
    return { ok: false, error: read.status && read.status < 500 ? "Kora could not find this account. Check the details." : read.error };
  }
  return { ok: true, name: String(read.data?.account_name ?? read.data?.name ?? "").trim() };
}

/**
 * Save the influencer's Kora payout destination and run the name check. A changed destination starts
 * over: the old name check no longer applies.
 */
export async function saveKoraPayoutAccount(input: {
  creatorId: string;
  country: string;
  method: string;
  code: string;
  number: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; nameCheck: string; holderName: string } | { ok: false; error: string }> {
  const country = input.country.trim().toUpperCase();
  const problem = koraDestinationProblem({ ...input, country });
  if (problem) return { ok: false, error: problem };
  const dest: KoraDestination = {
    method: input.method as KoraPayoutMethod,
    country,
    code: input.code.trim(),
    number: input.number.replace(/[\s+-]/g, ""),
  };
  const holder = await koraHolderName(dest, input.fetchImpl);
  if (!holder.ok) return holder;
  const beneficiaryId = encodeKoraDestination(dest);
  const existing = await prisma.payoutGatewayAccount.findUnique({ where: { creatorId_gateway: { creatorId: input.creatorId, gateway: "kora" } } });
  await prisma.payoutGatewayAccount.upsert({
    where: { creatorId_gateway: { creatorId: input.creatorId, gateway: "kora" } },
    create: {
      creatorId: input.creatorId,
      gateway: "kora",
      externalAccountId: `kora_${input.creatorId}`,
      accountType: "withdrawal",
      status: holder.name ? "VERIFIED" : "PENDING",
      beneficiaryId,
      holderName: holder.name,
      nameCheck: "unchecked",
      verifiedAt: holder.name ? new Date() : null,
    },
    update: {
      status: holder.name ? "VERIFIED" : "PENDING",
      beneficiaryId,
      holderName: holder.name,
      nameCheck: "unchecked",
      verifiedAt: holder.name ? new Date() : null,
    },
  });
  let nameCheck = "unchecked";
  if (holder.name) {
    const { recordGatewayHolderName } = await import("@/lib/kyc-compliance");
    nameCheck = (await recordGatewayHolderName({ creatorId: input.creatorId, gateway: "kora", holderName: holder.name })) ?? "unchecked";
    // No verified ID name yet: the check runs again once the ID check passes.
    if (nameCheck === "cannot_verify") {
      await prisma.payoutGatewayAccount.updateMany({ where: { creatorId: input.creatorId, gateway: "kora" }, data: { nameCheck: "unchecked" } });
      nameCheck = "unchecked";
    }
  }
  await prisma.auditLog
    .create({
      data: {
        actor: "influencer",
        action: existing ? "kora_payout_account_changed" : "kora_payout_account_added",
        objectType: "PayoutGatewayAccount",
        objectId: input.creatorId,
        after: { destination: maskKoraDestination(dest), nameCheck, previous: existing ? maskKoraDestination(decodeKoraDestination(existing.beneficiaryId)) : "" },
      },
    })
    .catch(() => undefined);
  return { ok: true, nameCheck, holderName: holder.name };
}

// ---------- milestone payouts ----------

/** The amount to pay in the influencer's currency: same currency as is, USD at the deal's Kora rate or the admin rate. */
export function koraPayoutLocalMinor(input: { amountCents: number; currency: string; localCurrency: string; dealRate: { localCurrency: string; minorPerUsd: number } | null; adminMinorPerUsd: number | null }) {
  const currency = input.currency.toUpperCase();
  const local = input.localCurrency.toUpperCase();
  if (currency === local) return { ok: true as const, localMinor: input.amountCents, minorPerUsd: 100 };
  if (currency !== "USD") return { ok: false as const, error: `Kora can't pay ${currency} out as ${local}.` };
  // The deal's own rate keeps money in and money out in step; another currency uses the admin rate.
  const rate = input.dealRate && input.dealRate.localCurrency.toUpperCase() === local ? input.dealRate.minorPerUsd : input.adminMinorPerUsd;
  if (!rate || rate <= 0) return { ok: false as const, error: `No exchange rate is available for ${local} right now.` };
  return { ok: true as const, localMinor: Math.round((input.amountCents * rate) / 100), minorPerUsd: rate };
}

type Recipient = { slug: string; amountCents: number };

async function recipientAccount(slug: string) {
  const creator = await prisma.creator.findUnique({ where: { slug }, select: { id: true, displayName: true, user: { select: { email: true } } } });
  if (!creator) return null;
  const link = await prisma.payoutGatewayAccount.findUnique({ where: { creatorId_gateway: { creatorId: creator.id, gateway: "kora" } } });
  const dest = decodeKoraDestination(link?.beneficiaryId);
  if (!link || !dest || link.status === "RESTRICTED") return null;
  return { link, dest, name: link.holderName || creator.displayName || slug, email: creator.user?.email ?? "" };
}

function transferReference(key: string, attempt: number) {
  return `${key}_${attempt}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60);
}

/**
 * Release one milestone on Kora: each influencer's net amount to their bank or wallet. Waits (sends
 * nothing) until the deal's own Kora payment is paid and Kora holds enough in the payout currency.
 */
export async function releaseMilestoneOnKora(input: {
  fundingId: string;
  milestoneId: string;
  amountCents: number;
  shares?: { label: string; amountCents: number }[];
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; reference: string } | { ok: false; error: string; waiting?: boolean }> {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: input.fundingId } });
  if (!funding) return { ok: false, error: "Funding not found." };
  const settings = await loadKoraConfig().catch(() => null);
  if (!settings) return { ok: false, error: "Kora is not connected. Nothing was sent." };
  const paid = await prisma.koraCharge.findFirst({ where: { purpose: "funding", objectId: funding.id, status: "paid" }, orderBy: { paidAt: "asc" } });
  if (!paid) return { ok: false, waiting: true, error: "The deal's Kora payment is not confirmed yet. Nothing was sent." };

  const recipients: Recipient[] = input.shares?.length
    ? input.shares.filter((share) => share.amountCents > 0).map((share) => ({ slug: share.label, amountCents: share.amountCents }))
    : [{ slug: funding.creatorSlug, amountCents: input.amountCents }];
  const team = recipients.length > 1 || Boolean(input.shares?.length);
  const keyFor = (slug: string) => (team ? `pay_${input.milestoneId}_${slug}` : `pay_${input.milestoneId}`).slice(0, 50);

  type Leg = Recipient & { account: NonNullable<Awaited<ReturnType<typeof recipientAccount>>>; localCurrency: string; localMinor: number; minorPerUsd: number };
  const legs: Leg[] = [];
  for (const recipient of recipients) {
    const account = await recipientAccount(recipient.slug);
    if (!account) return { ok: false, error: `${recipient.slug} has not finished Kora payout setup. Nothing was sent.` };
    const localCurrency = KORA_CURRENCY_BY_COUNTRY[account.dest.country as keyof typeof KORA_CURRENCY_BY_COUNTRY];
    if (!localCurrency) return { ok: false, error: `Kora can't pay out in ${account.dest.country}. Nothing was sent.` };
    const { savedOrMarketMinorPerUsd } = await import("@/lib/wise-quote");
    const adminMinorPerUsd = localCurrency !== paid.localCurrency ? await savedOrMarketMinorPerUsd(localCurrency) : null;
    const local = koraPayoutLocalMinor({
      amountCents: recipient.amountCents,
      currency: funding.currency,
      localCurrency,
      dealRate: { localCurrency: paid.localCurrency, minorPerUsd: paid.minorPerUsd },
      adminMinorPerUsd,
    });
    if (!local.ok) return { ok: false, error: `${local.error} Nothing was sent.` };
    legs.push({ ...recipient, account, localCurrency, localMinor: local.localMinor, minorPerUsd: local.minorPerUsd });
  }

  const done = await prisma.moneyMovement.findMany({ where: { idempotencyKey: { in: legs.map((leg) => `kora:${keyFor(leg.slug)}`) } } });
  const pending = legs.filter((leg) => !done.some((row) => row.idempotencyKey === `kora:${keyFor(leg.slug)}` && movementDone(row)));
  if (pending.length > 0) {
    const balances = await readKoraBalances({ baseUrl: settings.baseUrl, secret: settings.secretKey, fetchImpl: input.fetchImpl });
    if (!balances.ok) return { ok: false, error: "Kora balances could not be read. Nothing was sent." };
    const need = new Map<string, number>();
    for (const leg of pending) need.set(leg.localCurrency, (need.get(leg.localCurrency) ?? 0) + leg.localMinor);
    for (const [currency, minor] of need) {
      const available = Math.round((balances.data.find((row) => row.currency === currency)?.available ?? 0) * 100);
      if (available < minor) return { ok: false, waiting: true, error: `Waiting for Kora to make the ${currency} payment available. Nothing was sent.` };
    }
  }

  const references: string[] = [];
  for (const leg of legs) {
    const key = keyFor(leg.slug);
    const movement = await openMovement({
      gateway: "kora",
      kind: "influencer_payout",
      fromRole: "COLLABORATION",
      toRole: "INFLUENCER",
      toAccountId: leg.account.link.externalAccountId,
      fundingId: funding.id,
      milestoneId: input.milestoneId,
      amountCents: leg.amountCents,
      currency: funding.currency,
      idempotencyKey: `kora:${key}`,
      details: {
        creatorSlug: leg.slug,
        destination: maskKoraDestination(leg.account.dest),
        localCurrency: leg.localCurrency,
        localMinor: leg.localMinor,
        minorPerUsd: leg.minorPerUsd,
        milestoneTotalCents: input.amountCents,
      },
    });
    if (movementDone(movement)) {
      references.push(movement.externalRef);
      continue;
    }
    // Kora refuses a reference it has seen, so each new attempt after a failure gets its own.
    const attempts = await prisma.auditLog.count({ where: { action: "kora_payout_attempt", objectId: movement.id } }).catch(() => 0);
    const reference = transferReference(key, attempts + 1);
    await prisma.auditLog
      .create({ data: { actor: "kora", action: "kora_payout_attempt", objectType: "MoneyMovement", objectId: movement.id, after: { reference } } })
      .catch(() => undefined);
    await prisma.moneyMovement.update({ where: { id: movement.id }, data: { externalRef: reference, status: "pending", failureReason: "" } });
    const dest = leg.account.dest;
    const sent = await koraRequest<{ reference?: string; status?: string }>({
      baseUrl: settings.baseUrl,
      key: settings.secretKey,
      method: "POST",
      path: "transactions/disburse",
      fetchImpl: input.fetchImpl,
      body: {
        reference,
        destination: {
          type: dest.method === "bank" ? "bank_account" : "mobile_money",
          amount: leg.localMinor / 100,
          currency: leg.localCurrency,
          narration: `Influrios ${funding.title}`.slice(0, 80),
          ...(dest.method === "bank" ? { bank_account: { bank: dest.code, account: dest.number } } : { mobile_money: { operator: dest.code, mobile_number: dest.number } }),
          customer: { name: leg.account.name.slice(0, 80), ...(leg.account.email ? { email: leg.account.email } : {}) },
        },
        metadata: { funding_id: funding.id.slice(0, 50), milestone_id: input.milestoneId.slice(0, 50) },
      },
    });
    if (!sent.ok) {
      await markMovementFailed(movement.id, sent.error);
      return { ok: false, error: `Kora refused the payout: ${sent.error}` };
    }
    // Sent, not settled: the milestone is paid when Kora reports transfer.success.
    await markMovementSent(movement.id, reference, false);
    references.push(reference);
  }
  return { ok: true, reference: references.join(",") };
}

/** Kora's fee share of a deal is earned once payouts settle: booked to Operations in the ledger. */
export async function settleKoraFees(fundingId: string) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: fundingId }, select: { id: true, currency: true } });
  if (!funding) return { ok: false as const, error: "Funding not found." };
  const { unsettledFeeCents } = await import("@/lib/stripe-release");
  const fees = Math.max(0, await unsettledFeeCents(fundingId));
  if (fees === 0) return { ok: true as const, sentCents: 0 };
  const count = await prisma.moneyMovement.count({ where: { gateway: "kora", fundingId, kind: "fee_transfer" } });
  const { bookKoraLedgerMove } = await import("@/lib/providers/kora-ledger");
  const booked = await bookKoraLedgerMove({ kind: "fee_transfer", toRole: "OPERATIONS", amountCents: fees, currency: funding.currency, fundingId, key: `ops_${fundingId}_${count + 1}` });
  if (!booked.ok) return booked;
  const { applyMarketplaceEvent } = await import("@/lib/marketplace-ledger");
  await applyMarketplaceEvent({ provider: "kora", eventId: `kora_fee_${booked.movementId}`, eventType: "fee.settled", fundingId, amountCents: fees, currency: funding.currency });
  return { ok: true as const, sentCents: fees };
}

async function notifyFailedPayout(fundingId: string, milestoneId: string, reason: string) {
  const funding = await prisma.collaborationFunding.findUnique({ where: { id: fundingId }, select: { creatorSlug: true, title: true } });
  const creator = funding ? await prisma.creator.findUnique({ where: { slug: funding.creatorSlug }, select: { userId: true } }) : null;
  if (creator?.userId) {
    await prisma.accountNotice
      .upsert({
        where: { userId_kind_sourceId: { userId: creator.userId, kind: "payout_failed", sourceId: `payout_failed:${milestoneId}` } },
        create: {
          userId: creator.userId,
          kind: "payout_failed",
          sourceId: `payout_failed:${milestoneId}`,
          title: `Your payout for ${funding?.title ?? "a collaboration"} could not be sent`,
          detail: "Check your bank or mobile money details. The money is safe with Influrios and is sent again once fixed.",
          href: "/creator/earnings/kora",
        },
        update: { readAt: null, createdAt: new Date() },
      })
      .catch(() => undefined);
  }
  await prisma.auditLog
    .create({ data: { actor: "kora", action: "kora.payout_failed", objectType: "FundingMilestone", objectId: milestoneId, after: { fundingId, reason } } })
    .catch(() => undefined);
}

/** Signed transfer.* events settle or fail the payout they belong to. */
export async function koraTransferEventHandler(event: KoraEvent): Promise<KoraEventResult> {
  if (!event.event.startsWith("transfer.")) return { handled: false };
  const row = await prisma.moneyMovement.findFirst({ where: { gateway: "kora", externalRef: { in: [event.reference, event.merchantReference].filter(Boolean) } } });
  if (!row) return { handled: true, ok: true, result: "unknown_movement" };
  const { applyMarketplaceEvent } = await import("@/lib/marketplace-ledger");
  if (event.event === "transfer.success" || event.status === "success") {
    if (row.status !== "settled") {
      await prisma.moneyMovement.update({ where: { id: row.id }, data: { status: "settled", settledAt: new Date(), failureReason: "" } });
    }
    if (row.kind === "influencer_payout" && row.milestoneId) {
      const legs = await prisma.moneyMovement.findMany({
        where: { gateway: "kora", kind: "influencer_payout", milestoneId: row.milestoneId, status: { notIn: ["failed", "reversed"] } },
      });
      if (legs.every((leg) => leg.status === "settled" || leg.id === row.id)) {
        await applyMarketplaceEvent({
          provider: "kora",
          eventId: `release_${row.milestoneId}_${legs.map((leg) => leg.externalRef).sort().join("_")}`.slice(0, 180),
          eventType: "payout.released",
          fundingId: row.fundingId,
          amountCents: legs.reduce((sum, leg) => sum + leg.amountCents, 0),
          currency: row.currency,
          milestoneId: row.milestoneId,
        });
        await settleKoraFees(row.fundingId).catch(() => undefined);
      }
    }
    return { handled: true, ok: true, result: "settled" };
  }
  if (event.event === "transfer.failed" || event.status === "failed" || event.status === "reversed") {
    const wasPaid = row.status === "settled";
    const reason = String(event.data.message ?? event.data.reason ?? "Kora reported the payout failed.").slice(0, 500);
    await prisma.moneyMovement.update({ where: { id: row.id }, data: { status: wasPaid ? "reversed" : "failed", failureReason: reason } });
    if (row.kind === "influencer_payout" && row.milestoneId) {
      await applyMarketplaceEvent({
        provider: "kora",
        eventId: `kora_${event.event}_${event.reference}`,
        eventType: wasPaid ? "payout.returned" : "payout.failed",
        fundingId: row.fundingId,
        amountCents: row.amountCents,
        currency: row.currency,
        milestoneId: row.milestoneId,
      });
      await notifyFailedPayout(row.fundingId, row.milestoneId, reason);
    }
    return { handled: true, ok: true, result: wasPaid ? "returned" : "failed" };
  }
  return { handled: true, ok: true, result: "in_progress" };
}

/** Kora's status for one transfer, by reference. */
export async function koraPayoutStatus(reference: string, fetchImpl?: typeof fetch) {
  const settings = await loadKoraConfig().catch(() => null);
  if (!settings) return { error: "Kora is not connected." };
  const read = await koraRequest<{ status?: string }>({ baseUrl: settings.baseUrl, key: settings.secretKey, method: "GET", path: `transactions/${encodeURIComponent(reference)}`, fetchImpl });
  if (!read.ok) return { error: read.error };
  return { status: String(read.data?.status ?? "unknown") };
}

/** Hourly: deals on Kora with earned fees not yet booked to Operations. */
export async function sweepKoraFees(limit = 20) {
  const owed = await prisma.collaborationFunding.findMany({
    where: { providerCode: "kora", entries: { some: { kind: "fee_eligible" } } },
    select: { id: true },
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
  for (const row of owed) await settleKoraFees(row.id).catch(() => undefined);
}
