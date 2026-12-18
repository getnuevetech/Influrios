/**
 * Automatic KYC checks that can stop payouts, and the admin overrides for them:
 *   - sanctions: the document-KYC legal name and date of birth against the UN, US, UK and EU lists,
 *     at submission and again before payouts when the lists or the last check are newer than a day;
 *   - name_match: the bank account name a gateway reports against the verified legal name;
 *   - document_expiry: an identity document past its expiry date.
 * Name and expiry checks take an admin override (with a reason). A possible sanctions match is cleared only
 * through a sanctions review: the reviewer opens every document, records a finding for each match, and a
 * second admin approves (when that setting is on). A cleared list entry stays cleared for that person.
 */
import { prisma } from "@/lib/db";
import { nameMatch, nameTokens, sanctionsListsLoaded, screenPerson, wordsMatch } from "@/lib/sanctions";

export const KYC_CHECKS = ["sanctions", "name_match", "document_expiry"] as const;
export type KycCheck = (typeof KYC_CHECKS)[number];

/** Checks an admin override can settle. Sanctions go through a sanctions review instead. */
export const OVERRIDABLE_CHECKS = ["name_match", "document_expiry"] as const;
export type OverridableCheck = (typeof OVERRIDABLE_CHECKS)[number];

export const KYC_CHECK_LABELS: Record<KycCheck, string> = {
  sanctions: "Sanctions screening",
  name_match: "Bank account name",
  document_expiry: "Document expiry",
};

export function asKycCheck(value: string | null | undefined): OverridableCheck | null {
  const check = (value ?? "").trim();
  return (OVERRIDABLE_CHECKS as readonly string[]).includes(check) ? (check as OverridableCheck) : null;
}

export const DIFFERING_DETAILS = [
  { id: "date_of_birth", label: "Date of birth" },
  { id: "nationality", label: "Nationality" },
  { id: "place_of_birth", label: "Place of birth" },
  { id: "photo", label: "Photo" },
  { id: "id_number", label: "ID document number" },
  { id: "other", label: "Other (explained in the note)" },
] as const;

export type SanctionsFinding = {
  source: string;
  sourceId: string;
  listedName: string;
  finding: "different" | "unsure";
  differs: string[];
  note: string;
};

const matchKey = (row: { source: string; sourceId: string }) => `${row.source}:${row.sourceId}`;

/** List entries an approved sanctions review found to be a different person. */
export async function clearedSanctionsEntries(creatorSlug: string) {
  const reviews = await prisma.sanctionsReview.findMany({ where: { creatorSlug, status: "approved" } });
  const keys = new Set<string>();
  for (const review of reviews) {
    for (const finding of (Array.isArray(review.findingsJson) ? review.findingsJson : []) as SanctionsFinding[]) {
      if (finding.finding === "different") keys.add(matchKey(finding));
    }
  }
  return keys;
}

/**
 * Sanctions state for one submission: the matches no approved review has cleared, whether a review
 * confirmed a match, and whether a review waits for approval.
 */
export async function sanctionsState(submission: { creatorSlug: string; sanctionsStatus: string; sanctionsMatchesJson: unknown }) {
  const matches = (Array.isArray(submission.sanctionsMatchesJson) ? submission.sanctionsMatchesJson : []) as { source: string; sourceId: string }[];
  const cleared = await clearedSanctionsEntries(submission.creatorSlug);
  const open = submission.sanctionsStatus === "possible_match" ? matches.filter((match) => !cleared.has(matchKey(match))) : [];
  const confirmed = await prisma.sanctionsReview.findFirst({ where: { creatorSlug: submission.creatorSlug, status: "confirmed_match" } });
  const pending = await prisma.sanctionsReview.findFirst({ where: { creatorSlug: submission.creatorSlug, status: "pending_approval" } });
  return { open, confirmed, pending };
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
  let matches: Awaited<ReturnType<typeof screenPerson>>;
  try {
    matches = await screenPerson({ name: submission.legalName, dateOfBirth: submission.dateOfBirth });
  } catch (error) {
    // A screening source that cannot answer never counts as clear.
    await prisma.creatorKycSubmission.update({ where: { id: submission.id }, data: { sanctionsStatus: "not_screened" } });
    await prisma.auditLog
      .create({ data: { actor: "system", action: "kyc.sanctions_screen_failed", objectType: "CreatorKycSubmission", objectId: submission.id, after: { error: error instanceof Error ? error.message : "Screening failed." } } })
      .catch(() => undefined);
    return { status: "not_screened" as const, matches: [] };
  }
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
  sanctionsMatchesJson?: unknown;
  documents: { label: string; expiresAt: Date | null }[];
};

/** Why a document-KYC submission cannot be approved yet, or null. */
export async function kycChecksBlockingApproval(submission: SubmissionForChecks, now = new Date()) {
  const sanctions = await sanctionsState({ ...submission, sanctionsMatchesJson: submission.sanctionsMatchesJson ?? null });
  if (sanctions.confirmed) return "A sanctions review confirmed a match. This person cannot be approved.";
  if (sanctions.open.length > 0) {
    return sanctions.pending
      ? "A sanctions clearance is waiting for a second admin to approve it."
      : "This person is a possible sanctions match. Complete the sanctions review before approving.";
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
  if (submission?.kycModel === "government_id" || submission?.kycModel === "vendor" || submission?.verifiedByProvider === "kora") {
    await rescreenIfStale(submission, now).catch(() => undefined);
    const fresh = await prisma.creatorKycSubmission.findUnique({
      where: { id: submission.id },
      select: { creatorSlug: true, sanctionsStatus: true, sanctionsMatchesJson: true },
    });
    const sanctions = fresh ? await sanctionsState(fresh) : null;
    if (sanctions?.confirmed) reasons.push({ check: "sanctions", message: "Payouts are stopped after a sanctions review confirmed a match." });
    else if (sanctions && sanctions.open.length > 0) {
      reasons.push({
        check: "sanctions",
        message: sanctions.pending
          ? "A sanctions clearance is waiting for a second admin to approve it."
          : "A possible sanctions match is waiting for admin review.",
      });
    }
    const expired = submission.documents.find((document) => document.expiresAt && document.expiresAt <= now);
    // A vendor-checked ID carries the expiry date the vendor read from the document.
    const idExpired = submission.identityExpiresAt && submission.identityExpiresAt <= now;
    const expiry = latest("document_expiry");
    if (expiry?.decision === "block" || ((expired || idExpired) && expiry?.decision !== "clear")) {
      const message = expired || !idExpired
        ? `${expired?.label ?? "An identity document"} has expired. Upload a new one.`
        : "Your verified ID has expired. Run the ID check again with a valid document.";
      reasons.push({ check: "document_expiry", message });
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
  check: OverridableCheck;
  decision: "clear" | "block";
  reason: string;
  actor: string;
}) {
  if (!asKycCheck(input.check)) throw new Error("Sanctions matches are cleared through a sanctions review, not an override.");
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

// ---------- sanctions review ----------

/** Record that an admin opened a KYC document. */
export async function recordKycDocumentView(documentId: string, actor: string) {
  await prisma.kycDocumentView.create({ data: { documentId, actor: actor.slice(0, 120) } }).catch(() => undefined);
}

/** Documents of a submission this admin has not opened since it was last submitted. */
export async function unviewedDocuments(submissionId: string, actor: string) {
  const submission = await prisma.creatorKycSubmission.findUnique({ where: { id: submissionId }, include: { documents: true } });
  if (!submission) return [];
  const stored = submission.documents.filter((document) => !document.purgedAt && document.storagePath);
  const views = await prisma.kycDocumentView.findMany({ where: { documentId: { in: stored.map((document) => document.id) }, actor } });
  // A view counts only after the document was uploaded (a re-upload needs opening again).
  return stored.filter((document) => !views.some((view) => view.documentId === document.id && view.viewedAt >= document.createdAt));
}


/**
 * The reviewer's findings for every open possible match. All "different": a clearance that a second admin
 * approves (or approved at once when that setting is off). Any "unsure": the match is confirmed and
 * payouts stay stopped.
 */
export async function submitSanctionsReview(input: {
  submissionId: string;
  actor: string;
  findings: SanctionsFinding[];
  summary: string;
}) {
  const submission = await prisma.creatorKycSubmission.findUnique({ where: { id: input.submissionId }, include: { documents: true } });
  if (!submission) throw new Error("That KYC submission was not found.");
  const state = await sanctionsState(submission);
  if (state.pending) throw new Error("A sanctions review for this person is already waiting for approval.");
  if (state.open.length === 0) throw new Error("There is no open sanctions match to review.");
  const stored = submission.documents.filter((document) => !document.purgedAt && document.storagePath);
  if (stored.length === 0) {
    throw new Error("No identity document is stored for this person. Reject the KYC with a reason so they upload it again, then review.");
  }
  const unviewed = await unviewedDocuments(submission.id, input.actor);
  if (unviewed.length > 0) throw new Error(`Open every document before reviewing: ${unviewed.map((document) => document.label).join(", ")}.`);
  const byKey = new Map(input.findings.map((finding) => [matchKey(finding), finding]));
  const findings: SanctionsFinding[] = [];
  for (const match of state.open as { source: string; sourceId: string; listedName?: string }[]) {
    const finding = byKey.get(matchKey(match));
    if (!finding || (finding.finding !== "different" && finding.finding !== "unsure")) {
      throw new Error(`Record a finding for ${match.source.toUpperCase()} ${match.sourceId}.`);
    }
    const differs = finding.differs.filter((item) => DIFFERING_DETAILS.some((detail) => detail.id === item));
    const note = finding.note.trim().slice(0, 1000);
    if (finding.finding === "different" && differs.length === 0) {
      throw new Error(`Tick what differs from ${match.source.toUpperCase()} ${match.sourceId}, or mark it unsure.`);
    }
    if (finding.finding === "different" && note.length < 10) {
      throw new Error(`Describe what the documents show for ${match.source.toUpperCase()} ${match.sourceId}.`);
    }
    findings.push({ source: match.source, sourceId: match.sourceId, listedName: match.listedName ?? finding.listedName, finding: finding.finding, differs, note });
  }
  const summary = input.summary.trim().slice(0, 2000);
  if (summary.length < 10) throw new Error("Summarise the review in at least a sentence.");
  const settings = await prisma.marketplaceSettings.findUnique({ where: { id: "default" }, select: { sanctionsSecondApproval: true } }).catch(() => null);
  const secondApproval = settings?.sanctionsSecondApproval ?? true;
  const unsure = findings.some((finding) => finding.finding === "unsure");
  const status = unsure ? "confirmed_match" : secondApproval ? "pending_approval" : "approved";
  const viewed = stored.map((document) => ({ id: document.id, label: document.label }));
  const review = await prisma.sanctionsReview.create({
    data: {
      creatorSlug: submission.creatorSlug,
      submissionId: submission.id,
      status,
      findingsJson: findings as never,
      documentsViewedJson: viewed as never,
      summary,
      reviewer: input.actor.slice(0, 120),
      ...(status === "approved" ? { approver: input.actor.slice(0, 120), approvedAt: new Date(), note: "Second approval is off." } : {}),
    },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor.slice(0, 120),
      action: `kyc.sanctions_review.${status}`,
      objectType: "SanctionsReview",
      objectId: review.id,
      after: { creatorSlug: submission.creatorSlug, findings, summary, documentsViewed: viewed } as never,
    },
  });
  return review;
}

/** A second admin approves a clearance, or returns it to the reviewer with a note. */
export async function decideSanctionsReview(input: { reviewId: string; actor: string; decision: "approve" | "return"; note?: string }) {
  const review = await prisma.sanctionsReview.findUnique({ where: { id: input.reviewId } });
  if (!review || review.status !== "pending_approval") throw new Error("That sanctions review is not waiting for approval.");
  if (review.reviewer === input.actor) throw new Error("A different admin must approve this clearance.");
  const note = (input.note ?? "").trim().slice(0, 1000);
  if (input.decision === "return" && note.length < 5) throw new Error("Say why you are returning the review.");
  const status = input.decision === "approve" ? "approved" : "returned";
  await prisma.sanctionsReview.update({
    where: { id: review.id },
    data: { status, approver: input.actor.slice(0, 120), approvedAt: new Date(), note },
  });
  await prisma.auditLog.create({
    data: { actor: input.actor.slice(0, 120), action: `kyc.sanctions_review.${status}`, objectType: "SanctionsReview", objectId: review.id, after: { note } },
  });
}

/** Withdraw an approved clearance or a confirmed match, with a reason. Its matches are open again. */
export async function revokeSanctionsReview(input: { reviewId: string; actor: string; note: string }) {
  const review = await prisma.sanctionsReview.findUnique({ where: { id: input.reviewId } });
  if (!review || (review.status !== "approved" && review.status !== "confirmed_match")) throw new Error("Only an approved clearance or a confirmed match can be revoked.");
  const note = input.note.trim().slice(0, 1000);
  if (note.length < 10) throw new Error("Explain why the review is revoked.");
  await prisma.sanctionsReview.update({ where: { id: review.id }, data: { status: "revoked", note } });
  await prisma.auditLog.create({
    data: { actor: input.actor.slice(0, 120), action: "kyc.sanctions_review.revoked", objectType: "SanctionsReview", objectId: review.id, after: { note } },
  });
}
