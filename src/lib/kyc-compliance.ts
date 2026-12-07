/**
 * Automatic KYC checks that can stop payouts, and the admin overrides for them:
 *   - sanctions: the document-KYC legal name and date of birth against the UN, US, UK and EU lists,
 *     at submission and again before payouts when the lists or the last check are newer than a day;
 *   - name_match: the bank account name a gateway reports against the verified legal name;
 *   - document_expiry: an identity document past its expiry date.
 * An admin override (with a reason) clears or confirms one check for one influencer.
 */
import { prisma } from "@/lib/db";
import { nameMatch, nameTokens, sanctionsListsLoaded, screenPerson, wordsMatch } from "@/lib/sanctions";

export const KYC_CHECKS = ["sanctions", "name_match", "document_expiry"] as const;
export type KycCheck = (typeof KYC_CHECKS)[number];

export const KYC_CHECK_LABELS: Record<KycCheck, string> = {
  sanctions: "Sanctions screening",
  name_match: "Bank account name",
  document_expiry: "Document expiry",
};

export function asKycCheck(value: string | null | undefined): KycCheck | null {
  return (KYC_CHECKS as readonly string[]).includes((value ?? "").trim()) ? ((value ?? "").trim() as KycCheck) : null;
}

const DAY_MS = 86_400_000;

/** The current override for one check, newest first; revoked ones do not count. */
export async function activeOverride(creatorSlug: string, check: KycCheck) {
  return prisma.kycOverride.findFirst({ where: { creatorSlug, check, revokedAt: null }, orderBy: { createdAt: "desc" } });
}

/**
 * Whether a bank account holder name belongs to the verified person: the same words, allowing one
 * spelling difference per word, with the shorter name's words all present (middle names may be left out).
 */
export function namesMatch(verified: string, holder: string) {
  const a = nameTokens(verified);
  const b = nameTokens(holder);
  if (a.length === 0 || b.length === 0) return false;
  if (a.length === 1 || b.length === 1) return a.length === b.length && wordsMatch(a[0]!, b[0]!);
  return nameMatch(a, b).possible;
}

/** Screen one document-KYC submission and store the result. */
export async function screenKycSubmission(submissionId: string, now = new Date()) {
  const submission = await prisma.creatorKycSubmission.findUnique({ where: { id: submissionId } });
  if (!submission || !submission.legalName.trim()) return null;
  if (!(await sanctionsListsLoaded())) {
    await prisma.creatorKycSubmission.update({ where: { id: submission.id }, data: { sanctionsStatus: "not_screened" } });
    return { status: "not_screened" as const, matches: [] };
  }
  const matches = await screenPerson({ name: submission.legalName, dateOfBirth: submission.dateOfBirth });
  const status = matches.length > 0 ? ("possible_match" as const) : ("clear" as const);
  await prisma.creatorKycSubmission.update({
    where: { id: submission.id },
    data: { sanctionsStatus: status, sanctionsCheckedAt: now, sanctionsMatchesJson: matches as never },
  });
  if (status === "possible_match" && submission.sanctionsStatus !== "possible_match") {
    await prisma.auditLog
      .create({
        data: {
          actor: "system",
          action: "kyc.sanctions_possible_match",
          objectType: "CreatorKycSubmission",
          objectId: submission.id,
          after: { creatorSlug: submission.creatorSlug, matches: matches.slice(0, 5) } as never,
        },
      })
      .catch(() => undefined);
  }
  return { status, matches };
}

/** Re-screen when the last check is older than a day or older than the newest list download. */
async function rescreenIfStale(submission: { id: string; legalName: string; sanctionsCheckedAt: Date | null }, now: Date) {
  if (!submission.legalName.trim()) return;
  const newest = await prisma.sanctionsListRefresh.findFirst({ where: { lastOkAt: { not: null } }, orderBy: { lastOkAt: "desc" } });
  const checked = submission.sanctionsCheckedAt?.getTime() ?? 0;
  if (!newest?.lastOkAt) return;
  if (checked >= newest.lastOkAt.getTime() && now.getTime() - checked < DAY_MS) return;
  await screenKycSubmission(submission.id, now);
}

type SubmissionForChecks = {
  id: string;
  creatorSlug: string;
  sanctionsStatus: string;
  documents: { label: string; expiresAt: Date | null }[];
};

/** Why a document-KYC submission cannot be approved yet, or null. */
export async function kycChecksBlockingApproval(submission: SubmissionForChecks, now = new Date()) {
  if (submission.sanctionsStatus === "possible_match") {
    const override = await activeOverride(submission.creatorSlug, "sanctions");
    if (override?.decision !== "clear") {
      return "This person is a possible sanctions match. Review the match and clear it with an override before approving.";
    }
  }
  const expired = submission.documents.find((document) => document.expiresAt && document.expiresAt <= now);
  if (expired) {
    const override = await activeOverride(submission.creatorSlug, "document_expiry");
    if (override?.decision !== "clear") return `${expired.label} has expired. Ask for a new one before approving.`;
  }
  return null;
}

export type PayoutBlock = { blocked: boolean; reasons: { check: KycCheck; message: string }[] };

/** Every automatic check that stops payouts for this influencer right now. */
export async function kycPayoutBlock(input: { creatorSlug: string; creatorId?: string | null; now?: Date }): Promise<PayoutBlock> {
  const now = input.now ?? new Date();
  const reasons: PayoutBlock["reasons"] = [];
  const overrides = await prisma.kycOverride.findMany({
    where: { creatorSlug: input.creatorSlug, revokedAt: null },
    orderBy: { createdAt: "desc" },
  });
  const latest = (check: KycCheck) => overrides.find((row) => row.check === check) ?? null;

  const submission = await prisma.creatorKycSubmission.findUnique({ where: { creatorSlug: input.creatorSlug }, include: { documents: true } });
  if (submission?.kycModel === "government_id") {
    await rescreenIfStale(submission, now).catch(() => undefined);
    const fresh = await prisma.creatorKycSubmission.findUnique({ where: { id: submission.id }, select: { sanctionsStatus: true } });
    const sanctions = latest("sanctions");
    if (sanctions?.decision === "block") reasons.push({ check: "sanctions", message: "Payouts are stopped after a sanctions review." });
    else if (fresh?.sanctionsStatus === "possible_match" && sanctions?.decision !== "clear") {
      reasons.push({ check: "sanctions", message: "A possible sanctions match is waiting for admin review." });
    }
    const expired = submission.documents.find((document) => document.expiresAt && document.expiresAt <= now);
    const expiry = latest("document_expiry");
    if (expiry?.decision === "block" || (expired && expiry?.decision !== "clear")) {
      reasons.push({ check: "document_expiry", message: `${expired?.label ?? "An identity document"} has expired. Upload a new one.` });
    }
  }

  const creatorId =
    input.creatorId ?? (await prisma.creator.findUnique({ where: { slug: input.creatorSlug }, select: { id: true } }))?.id ?? null;
  if (creatorId) {
    const mismatch = await prisma.payoutGatewayAccount.findFirst({ where: { creatorId, nameCheck: "mismatch" } });
    const name = latest("name_match");
    if (name?.decision === "block" || (mismatch && name?.decision !== "clear")) {
      reasons.push({ check: "name_match", message: "The payout account name does not match the verified name." });
    }
  }
  return { blocked: reasons.length > 0, reasons };
}

/** Store the bank account holder name a gateway reported and compare it with the verified legal name. */
export async function recordGatewayHolderName(input: { creatorId: string; gateway: string; holderName: string }) {
  const creator = await prisma.creator.findUnique({ where: { id: input.creatorId }, select: { slug: true } });
  if (!creator) return null;
  const submission = await prisma.creatorKycSubmission.findUnique({ where: { creatorSlug: creator.slug }, select: { legalName: true } });
  const holder = input.holderName.trim().slice(0, 200);
  const nameCheck = !holder || !submission?.legalName ? "cannot_verify" : namesMatch(submission.legalName, holder) ? "match" : "mismatch";
  await prisma.payoutGatewayAccount.updateMany({
    where: { creatorId: input.creatorId, gateway: input.gateway.trim().toLowerCase() },
    data: { holderName: holder, nameCheck },
  });
  return nameCheck;
}

/** Admin override for one check. A reason is always required; the caller checks permissions and step-up. */
export async function applyKycOverride(input: {
  creatorSlug: string;
  check: KycCheck;
  decision: "clear" | "block";
  reason: string;
  actor: string;
}) {
  const reason = input.reason.trim().slice(0, 1000);
  if (reason.length < 10) throw new Error("Explain the override in at least a sentence. It is kept in the KYC history.");
  const creator = await prisma.creator.findUnique({ where: { slug: input.creatorSlug }, select: { slug: true } });
  if (!creator) throw new Error("That influencer was not found.");
  const row = await prisma.kycOverride.create({
    data: { creatorSlug: creator.slug, check: input.check, decision: input.decision, reason, actor: input.actor.slice(0, 120) },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor.slice(0, 120),
      action: `kyc.override.${input.check}.${input.decision}`,
      objectType: "KycOverride",
      objectId: row.id,
      after: { creatorSlug: creator.slug, check: input.check, decision: input.decision, reason },
    },
  });
  return row;
}

export async function revokeKycOverride(input: { id: string; actor: string }) {
  const row = await prisma.kycOverride.findUnique({ where: { id: input.id } });
  if (!row || row.revokedAt) throw new Error("That override is not active.");
  await prisma.kycOverride.update({ where: { id: row.id }, data: { revokedAt: new Date(), revokedBy: input.actor.slice(0, 120) } });
  await prisma.auditLog.create({
    data: { actor: input.actor.slice(0, 120), action: `kyc.override.${row.check}.revoked`, objectType: "KycOverride", objectId: row.id },
  });
  return row;
}

/**
 * In-app notices for identity documents that expire within 30 days or have expired. One notice per
 * document and stage; a repeat run only re-surfaces it.
 */
export async function remindExpiringKycDocuments(now = new Date()) {
  const soon = new Date(now.getTime() + 30 * DAY_MS);
  const documents = await prisma.creatorKycDocument.findMany({
    where: { expiresAt: { not: null, lte: soon }, submission: { status: "verified" } },
    include: { submission: { select: { creatorSlug: true, creatorId: true } } },
    take: 500,
  });
  let sent = 0;
  for (const document of documents) {
    const creator = document.submission.creatorId
      ? await prisma.creator.findUnique({ where: { id: document.submission.creatorId }, select: { userId: true } })
      : await prisma.creator.findUnique({ where: { slug: document.submission.creatorSlug }, select: { userId: true } });
    if (!creator?.userId || !document.expiresAt) continue;
    const expired = document.expiresAt <= now;
    const kind = expired ? "kyc_document_expired" : "kyc_document_expiring";
    const sourceId = `${kind}:${document.id}`;
    const exists = await prisma.accountNotice.findUnique({ where: { userId_kind_sourceId: { userId: creator.userId, kind, sourceId } } });
    if (exists) continue;
    const date = document.expiresAt.toISOString().slice(0, 10);
    await prisma.accountNotice.create({
      data: {
        userId: creator.userId,
        kind,
        sourceId,
        title: expired ? `Your ${document.label} has expired` : `Your ${document.label} expires on ${date}`,
        detail: expired
          ? "Payouts are paused until you upload a valid document on Identity KYC."
          : "Upload the renewed document on Identity KYC before then so payouts keep going.",
        href: "/dashboard/kyc",
      },
    });
    sent += 1;
  }
  return { sent };
}
