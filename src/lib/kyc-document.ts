import { randomBytes } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { prisma } from "@/lib/db";
import { decryptKycFile, encryptKycFile, isEncryptedKycFile } from "@/lib/kyc-crypto";

const KYC_DIR = path.join(process.cwd(), "data", "kyc");
const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export type KycRequirementKind = "detail" | "document";

export type KycRequirementView = {
  id: string;
  kind: KycRequirementKind;
  label: string;
  required: boolean;
  sortOrder: number;
  /** Country codes this requirement is for; empty means the default list. */
  countryCodes: string[];
  requiresExpiry: boolean;
};

export function parseCountryCodes(value: string | string[] | null | undefined) {
  const list = Array.isArray(value) ? value : (value ?? "").split(",");
  return [...new Set(list.map((code) => code.trim().toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code)))].sort();
}

/**
 * The requirements one country uses: its own list when it has one, otherwise the default list
 * (requirements without countries). With no country, every requirement (the admin view).
 */
export function requirementsForCountry<T extends { countryCodes: string[] }>(rows: T[], countryCode?: string | null) {
  const code = (countryCode ?? "").trim().toUpperCase();
  if (!code) return rows;
  const own = rows.filter((row) => row.countryCodes.includes(code));
  return own.length > 0 ? own : rows.filter((row) => row.countryCodes.length === 0);
}

/** YYYY-MM-DD for a real calendar date, or null. */
export function isoDate(value: string | null | undefined) {
  const text = (value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text ? null : date;
}

/** The legal name and date of birth document KYC always asks for. */
export function identityFieldError(input: { legalName: string; dateOfBirth: string; now?: Date }) {
  const name = input.legalName.trim().replace(/\s+/g, " ");
  if (name.split(" ").filter((word) => word.length >= 1).length < 2) return "Enter your full legal name, first and last name.";
  if (name.length > 120) return "The legal name is too long.";
  const dob = isoDate(input.dateOfBirth);
  if (!dob) return "Enter your date of birth.";
  const now = input.now ?? new Date();
  const age = (now.getTime() - dob.getTime()) / (365.25 * 86_400_000);
  if (age < 13 || age > 120) return "Check your date of birth.";
  return null;
}

export function kycRequirementKind(value: string | null | undefined): KycRequirementKind | null {
  const kind = (value ?? "").trim();
  return kind === "detail" || kind === "document" ? kind : null;
}

export function kycDetailsRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const details: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") details[key] = item;
  }
  return details;
}

/** The first missing required detail or document, if the configured form is incomplete. */
export function missingDocumentKyc(input: {
  requirements: { id: string; kind: KycRequirementKind; label: string; required: boolean }[];
  details: Record<string, string>;
  hasFile: (requirementId: string) => boolean;
}): string | null {
  for (const requirement of input.requirements) {
    if (!requirement.required) continue;
    if (requirement.kind === "detail" && !(input.details[requirement.id] ?? "").trim()) {
      return `Enter ${requirement.label}.`;
    }
    if (requirement.kind === "document" && !input.hasFile(requirement.id)) {
      return `Upload ${requirement.label}.`;
    }
  }
  return null;
}

function extensionFor(type: string) {
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  if (type === "application/pdf") return "pdf";
  return "jpg";
}

export async function listKycRequirements(countryCode?: string | null): Promise<KycRequirementView[]> {
  const rows = await prisma.kycDocumentRequirement.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  const views = rows.flatMap((row) => {
    const kind = kycRequirementKind(row.kind);
    if (!kind) return [];
    return [
      {
        id: row.id,
        kind,
        label: row.label,
        required: row.required,
        sortOrder: row.sortOrder,
        countryCodes: parseCountryCodes(row.countryCodes),
        requiresExpiry: kind === "document" && row.requiresExpiry,
      },
    ];
  });
  return requirementsForCountry(views, countryCode);
}

export async function addKycRequirement(input: {
  kind: string;
  label: string;
  required: boolean;
  countryCodes?: string[];
  requiresExpiry?: boolean;
}) {
  const kind = kycRequirementKind(input.kind);
  if (!kind) throw new Error("Choose a detail or a document.");
  const label = input.label.trim().slice(0, 80);
  if (!label) throw new Error("Enter a name for this requirement.");
  const count = await prisma.kycDocumentRequirement.count();
  return prisma.kycDocumentRequirement.create({
    data: {
      kind,
      label,
      required: input.required,
      sortOrder: count,
      countryCodes: parseCountryCodes(input.countryCodes ?? []).join(","),
      requiresExpiry: kind === "document" && Boolean(input.requiresExpiry),
    },
  });
}

export async function removeKycRequirement(id: string) {
  const requirementId = id.trim();
  if (!requirementId) throw new Error("Choose a requirement.");
  await prisma.kycDocumentRequirement.delete({ where: { id: requirementId } });
}

function mimeFromName(fileName: string) {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  return "";
}

/** Store one identity or business document, encrypted. The folder keeps no personal data in its name. */
export async function saveKycFile(slug: string, requirementId: string, file: File) {
  // Some runtimes hand a Blob-like upload; require a usable File with bytes.
  if (!file || typeof file !== "object" || typeof file.arrayBuffer !== "function" || file.size <= 0) {
    throw new Error("Choose a file to upload.");
  }
  if (file.size > MAX_BYTES) throw new Error("Each document must be 8 MB or smaller.");
  const type = (file.type || mimeFromName(file.name || "")).trim().toLowerCase();
  if (!ALLOWED.has(type)) throw new Error("Upload a JPG, PNG, WEBP, or PDF.");
  const safeSlug = slug.replace(/[^a-z0-9-]/gi, "").slice(0, 80) || "creator";
  const dir = path.join(KYC_DIR, safeSlug);
  try {
    await fs.mkdir(dir, { recursive: true });
    const name = `${requirementId}-${Date.now()}-${randomBytes(4).toString("hex")}.${extensionFor(type)}`;
    // Stored encrypted; the file name keeps no personal data.
    await fs.writeFile(path.join(dir, name), encryptKycFile(Buffer.from(await file.arrayBuffer())));
    return { storagePath: `${safeSlug}/${name}`, fileName: (file.name || name).slice(0, 180) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not store the document.";
    if (/EACCES|EROFS|ENOSPC|EPERM/i.test(message)) {
      throw new Error("Document storage is not writable on this host. Ask an admin to check /app/data/kyc.");
    }
    throw error instanceof Error ? error : new Error("Could not store the document.");
  }
}

export async function readKycFile(storagePath: string) {
  const relative = storagePath.replace(/\\/g, "/");
  if (!relative || relative.includes("..")) throw new Error("That document was not found.");
  const full = path.resolve(KYC_DIR, relative);
  if (!full.startsWith(path.resolve(KYC_DIR) + path.sep)) throw new Error("That document was not found.");
  const bytes = decryptKycFile(await fs.readFile(full));
  const ext = path.extname(full).toLowerCase();
  const type =
    ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : ext === ".pdf" ? "application/pdf" : "image/jpeg";
  return { bytes, type };
}

export async function deleteStoredFile(storagePath: string) {
  const relative = storagePath.replace(/\\/g, "/");
  if (!relative || relative.includes("..")) return;
  const full = path.resolve(KYC_DIR, relative);
  if (!full.startsWith(path.resolve(KYC_DIR) + path.sep)) return;
  await fs.rm(full, { force: true }).catch(() => undefined);
}

export async function submitDocumentKyc(input: {
  slug: string;
  countryCode: string;
  creatorId: string | null;
  legalName: string;
  dateOfBirth: string;
  details: Record<string, string>;
  files: { requirementId: string; file: File }[];
  /** Expiry date (YYYY-MM-DD) per document requirement that asks for one. */
  expiries?: Record<string, string>;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const identityError = identityFieldError({ legalName: input.legalName, dateOfBirth: input.dateOfBirth, now });
  if (identityError) throw new Error(identityError);
  const requirements = await listKycRequirements(input.countryCode);
  if (requirements.length === 0) throw new Error("Document KYC has no required details or documents yet.");
  const existing = await prisma.creatorKycSubmission.findUnique({
    where: { creatorSlug: input.slug },
    include: { documents: true },
  });
  const kept = new Set(
    (existing?.kycModel === "government_id" ? existing.documents : []).map((document) => document.requirementId),
  );
  const uploads = input.files.filter((item) => item.file.size > 0);
  const missing = missingDocumentKyc({
    requirements,
    details: input.details,
    hasFile: (requirementId) => uploads.some((item) => item.requirementId === requirementId) || kept.has(requirementId),
  });
  if (missing) throw new Error(missing);

  // Documents that carry an expiry date need one in the future, for a new upload or a kept file.
  const expiries = new Map<string, Date>();
  for (const requirement of requirements) {
    if (!requirement.requiresExpiry) continue;
    const uploaded = uploads.some((item) => item.requirementId === requirement.id);
    const keptDoc = existing?.documents.find((document) => document.requirementId === requirement.id);
    const raw = input.expiries?.[requirement.id] ?? "";
    if (!uploaded && !keptDoc) continue;
    if (!raw.trim() && keptDoc?.expiresAt && !uploaded) {
      if (keptDoc.expiresAt <= now) throw new Error(`${requirement.label} has expired. Upload a new one with its expiry date.`);
      continue;
    }
    const date = isoDate(raw);
    if (!date) throw new Error(`Enter the expiry date of ${requirement.label}.`);
    if (date <= now) throw new Error(`${requirement.label} has expired. Upload a document that is still valid.`);
    expiries.set(requirement.id, date);
  }

  const saved: { requirementId: string; label: string; storagePath: string; fileName: string; encrypted: boolean; expiresAt: Date | null }[] = [];
  for (const item of uploads) {
    const requirement = requirements.find((row) => row.id === item.requirementId && row.kind === "document");
    if (!requirement) continue;
    const stored = await saveKycFile(input.slug, requirement.id, item.file);
    saved.push({ requirementId: requirement.id, label: requirement.label, ...stored, encrypted: true, expiresAt: expiries.get(requirement.id) ?? null });
  }

  const details: Record<string, string> = {};
  for (const requirement of requirements) {
    if (requirement.kind !== "detail") continue;
    details[requirement.id] = (input.details[requirement.id] ?? "").trim();
  }

  const submission = await prisma.creatorKycSubmission.upsert({
    where: { creatorSlug: input.slug },
    update: {
      creatorId: input.creatorId,
      countryCode: input.countryCode,
      kycModel: "government_id",
      gatewayProviderId: null,
      gatewaySessionId: "",
      gatewaySessionUrl: "",
      status: "submitted",
      detailsJson: details,
      legalName: input.legalName.trim().replace(/\s+/g, " "),
      dateOfBirth: input.dateOfBirth.trim(),
      rejectionReason: "",
      reviewedBy: "",
      reviewedAt: null,
    },
    create: {
      creatorSlug: input.slug,
      creatorId: input.creatorId,
      countryCode: input.countryCode,
      kycModel: "government_id",
      gatewaySessionId: "",
      gatewaySessionUrl: "",
      status: "submitted",
      detailsJson: details,
      legalName: input.legalName.trim().replace(/\s+/g, " "),
      dateOfBirth: input.dateOfBirth.trim(),
    },
  });

  if (saved.length > 0) {
    // A replaced document's file is deleted, not kept beside the new one.
    const replaced = await prisma.creatorKycDocument.findMany({
      where: { submissionId: submission.id, requirementId: { in: saved.map((item) => item.requirementId) } },
    });
    for (const document of replaced) await deleteStoredFile(document.storagePath);
    await prisma.creatorKycDocument.deleteMany({
      where: { submissionId: submission.id, requirementId: { in: saved.map((item) => item.requirementId) } },
    });
    await prisma.creatorKycDocument.createMany({
      data: saved.map((item) => ({ submissionId: submission.id, ...item })),
    });
  }

  // A kept document with a newly entered expiry date gets it.
  for (const [requirementId, expiresAt] of expiries) {
    if (saved.some((item) => item.requirementId === requirementId)) continue;
    await prisma.creatorKycDocument.updateMany({ where: { submissionId: submission.id, requirementId }, data: { expiresAt } });
  }

  if (input.creatorId) {
    await prisma.creator.update({
      where: { id: input.creatorId },
      data: { identityVerified: "PENDING" },
    });
  }
  // Screened against the sanctions lists at submission; a possible match waits for admin.
  const { screenKycSubmission } = await import("@/lib/kyc-compliance");
  await screenKycSubmission(submission.id).catch((error) => console.error("kyc sanctions screening", error));
  return submission;
}

async function applyIdentityDecision(input: {
  creatorId: string | null | undefined;
  creatorSlug: string;
  decision: "verified" | "rejected";
}) {
  const creator =
    (input.creatorId
      ? await prisma.creator.findUnique({ where: { id: input.creatorId } })
      : null) ?? (await prisma.creator.findUnique({ where: { slug: input.creatorSlug } }));
  if (!creator) return null;
  await prisma.creator.update({
    where: { id: creator.id },
    data: { identityVerified: input.decision === "verified" ? "VERIFIED" : "REJECTED" },
  });
  try {
    const { computePayoutReadiness } = await import("@/lib/payout-readiness");
    await computePayoutReadiness({
      creatorId: creator.id,
      identityVerified: input.decision === "verified",
      locationCountry: creator.locationCountry,
    });
  } catch {
    /* payout refresh is best-effort after KYC */
  }
  return creator;
}

/**
 * Admin (or gateway webhook) marks KYC complete on the submission and mirrors
 * Creator.identityVerified so payout readiness can clear the identity blocker.
 */
export async function reviewDocumentKyc(input: {
  submissionId: string;
  decision: "verified" | "rejected";
  /** Required to reject; shown to the influencer. */
  reason?: string;
  actor?: string;
  /** When true, allow verifying gateway submissions manually from admin. */
  allowGateway?: boolean;
}) {
  const submission = await prisma.creatorKycSubmission.findUnique({ where: { id: input.submissionId }, include: { documents: true } });
  if (!submission) throw new Error("That KYC submission was not found.");
  if (submission.kycModel !== "government_id" && !input.allowGateway) {
    throw new Error("Gateway KYC is completed by the selected gateway.");
  }
  const reason = (input.reason ?? "").trim().slice(0, 500);
  if (input.decision === "rejected" && reason.length < 5) {
    throw new Error("Give the reason for rejecting. The influencer sees it and can submit again.");
  }
  if (input.decision === "verified") {
    const { kycChecksBlockingApproval } = await import("@/lib/kyc-compliance");
    const blocking = await kycChecksBlockingApproval(submission);
    if (blocking) throw new Error(blocking);
  }
  const creator = await applyIdentityDecision({
    creatorId: submission.creatorId,
    creatorSlug: submission.creatorSlug,
    decision: input.decision,
  });
  await prisma.creatorKycSubmission.update({
    where: { id: submission.id },
    data: {
      status: input.decision,
      creatorId: creator?.id ?? submission.creatorId,
      rejectionReason: input.decision === "rejected" ? reason : "",
      reviewedBy: (input.actor ?? "").slice(0, 120),
      reviewedAt: new Date(),
      verifiedByProvider: input.decision === "verified" ? "admin" : "",
    },
  });
}

/**
 * Delete uploaded files a set number of days after the decision (verified or rejected), keeping the
 * decision record and each document's label and expiry date.
 */
export async function purgeDecidedKycDocuments(input: { now?: Date; retentionDays?: number; limit?: number } = {}) {
  const now = input.now ?? new Date();
  const days =
    input.retentionDays ??
    (await prisma.marketplaceSettings.findUnique({ where: { id: "default" }, select: { kycDocumentRetentionDays: true } }).catch(() => null))
      ?.kycDocumentRetentionDays ??
    90;
  const cutoff = new Date(now.getTime() - Math.max(1, days) * 86_400_000);
  const due = await prisma.creatorKycDocument.findMany({
    where: { purgedAt: null, submission: { status: { in: ["verified", "rejected"] }, reviewedAt: { lte: cutoff } } },
    take: input.limit ?? 200,
  });
  for (const document of due) {
    await deleteStoredFile(document.storagePath);
    await prisma.creatorKycDocument.update({ where: { id: document.id }, data: { purgedAt: now, storagePath: "" } });
  }
  return { purged: due.length };
}

/** Encrypt files stored before encryption was added. Safe to run repeatedly. */
export async function encryptLegacyKycFiles(limit = 100) {
  const rows = await prisma.creatorKycDocument.findMany({ where: { encrypted: false, purgedAt: null, storagePath: { not: "" } }, take: limit });
  let encrypted = 0;
  for (const row of rows) {
    const relative = row.storagePath.replace(/\\/g, "/");
    const full = path.resolve(KYC_DIR, relative);
    if (relative.includes("..") || !full.startsWith(path.resolve(KYC_DIR) + path.sep)) continue;
    try {
      const bytes = await fs.readFile(full);
      if (!isEncryptedKycFile(bytes)) await fs.writeFile(full, encryptKycFile(bytes));
      await prisma.creatorKycDocument.update({ where: { id: row.id }, data: { encrypted: true } });
      encrypted += 1;
    } catch {
      /* a missing file stays unencrypted and is reported by the admin page */
    }
  }
  return { encrypted };
}

/** Stripe Identity (or admin) completion for gateway KYC sessions. */
export async function completeGatewayKyc(input: {
  sessionId?: string | null;
  creatorSlug?: string | null;
  decision: "verified" | "rejected";
  /** The gateway that ran the check. */
  provider?: string;
}) {
  const sessionId = (input.sessionId ?? "").trim();
  const slug = (input.creatorSlug ?? "").trim();
  const submission = sessionId
    ? await prisma.creatorKycSubmission.findFirst({ where: { gatewaySessionId: sessionId } })
    : slug
      ? await prisma.creatorKycSubmission.findUnique({ where: { creatorSlug: slug } })
      : null;
  if (!submission) throw new Error("That gateway KYC submission was not found.");
  const creator = await applyIdentityDecision({
    creatorId: submission.creatorId,
    creatorSlug: submission.creatorSlug,
    decision: input.decision,
  });
  await prisma.creatorKycSubmission.update({
    where: { id: submission.id },
    data: {
      status: input.decision,
      creatorId: creator?.id ?? submission.creatorId,
      verifiedByProvider: input.decision === "verified" ? input.provider ?? "stripe" : "",
    },
  });
  return submission;
}

/**
 * Identity for payouts / contract gates: Creator.identityVerified, with a heal from a
 * verified KYC submission when the account flag was never written.
 */
export async function resolveCreatorIdentityVerified(input: {
  creatorId?: string | null;
  creatorSlug?: string | null;
  identityVerified?: string | null;
}): Promise<boolean> {
  if (input.identityVerified === "VERIFIED") return true;
  const slug = (input.creatorSlug ?? "").trim();
  const submission = input.creatorId
    ? await prisma.creatorKycSubmission.findFirst({
        where: {
          OR: [
            { creatorId: input.creatorId },
            ...(slug ? [{ creatorSlug: slug }] : []),
          ],
        },
        orderBy: { updatedAt: "desc" },
      })
    : slug
      ? await prisma.creatorKycSubmission.findUnique({ where: { creatorSlug: slug } })
      : null;
  if (!submission || submission.status !== "verified") return false;
  await applyIdentityDecision({
    creatorId: input.creatorId ?? submission.creatorId,
    creatorSlug: submission.creatorSlug,
    decision: "verified",
  });
  return true;
}

/** Admin can mark any creator's account KYC-complete without a pending submission row. */
/**
 * Manual admin KYC decision. Allowed to verify only where Influrios does KYC itself: the country's payment
 * gateway cannot check identity there (person's rule: the payout gateway does KYC wherever it can). It needs a
 * written reason, the legal name and date of birth the admin checked, and a clear sanctions screen. The caller
 * checks the admin password. Rejecting needs only the reason.
 */
export async function adminSetCreatorKyc(input: {
  creatorSlug: string;
  decision: "verified" | "rejected";
  actor: string;
  reason: string;
  legalName?: string;
  dateOfBirth?: string;
}) {
  const slug = input.creatorSlug.trim();
  if (!slug) throw new Error("Choose a creator.");
  const reason = input.reason.trim().replace(/\s+/g, " ").slice(0, 500);
  if (reason.length < 8) throw new Error("Write why (at least 8 characters). Nothing was changed.");
  const found = await prisma.creator.findUnique({ where: { slug }, select: { id: true, locationCountry: true } });
  if (!found) throw new Error("That creator was not found.");
  const { countryCodeFromLocation } = await import("@/lib/contract-wizard");
  const { resolveKycRoute } = await import("@/lib/kyc-routing");
  const countryCode = countryCodeFromLocation(found.locationCountry ?? null) ?? "";
  const route = await resolveKycRoute(countryCode);
  const now = new Date();
  const audit = { admin: input.actor, reason, at: now.toISOString(), route: route.type };
  if (input.decision === "verified") {
    if (!countryCode) throw new Error("This influencer has no country, so no KYC route applies. Nothing was changed.");
    if (route.type === "gateway") {
      throw new Error(`${route.gatewayName ?? "The country's gateway"} verifies identity in this country, so KYC can't be marked done by hand. Nothing was changed.`);
    }
    const legalName = (input.legalName ?? "").trim().replace(/\s+/g, " ");
    const dateOfBirth = (input.dateOfBirth ?? "").trim();
    const fieldError = identityFieldError({ legalName, dateOfBirth, now });
    if (fieldError) throw new Error(`${fieldError} Nothing was changed.`);
    const submission = await prisma.creatorKycSubmission.upsert({
      where: { creatorSlug: slug },
      update: { creatorId: found.id, countryCode, legalName, dateOfBirth, status: "pending", kycModel: "government_id", reviewedBy: input.actor },
      create: {
        creatorSlug: slug,
        creatorId: found.id,
        countryCode,
        kycModel: "government_id",
        gatewaySessionId: "",
        gatewaySessionUrl: "",
        legalName,
        dateOfBirth,
        status: "pending",
        reviewedBy: input.actor,
        detailsJson: { manual: audit },
      },
    });
    const { screenKycSubmission } = await import("@/lib/kyc-compliance");
    const screened = await screenKycSubmission(submission.id, now);
    if (!screened || screened.status !== "clear") {
      throw new Error(
        screened?.status === "possible_match"
          ? "The sanctions screen found a possible match. Settle it in the sanctions review before verifying. Nothing was verified."
          : "The sanctions lists could not screen this name. Refresh the lists and try again. Nothing was verified.",
      );
    }
  }
  const creator = await applyIdentityDecision({ creatorId: found.id, creatorSlug: slug, decision: input.decision });
  if (!creator) throw new Error("That creator was not found.");
  await prisma.creatorKycSubmission.upsert({
    where: { creatorSlug: slug },
    update: {
      creatorId: creator.id,
      status: input.decision,
      reviewedBy: input.actor,
      verifiedByProvider: input.decision === "verified" ? "admin" : "",
    },
    create: {
      creatorSlug: slug,
      creatorId: creator.id,
      countryCode,
      kycModel: "government_id",
      gatewaySessionId: "",
      gatewaySessionUrl: "",
      status: input.decision,
      reviewedBy: input.actor,
      verifiedByProvider: "",
      detailsJson: { manual: audit },
    },
  });
  await prisma.auditLog
    .create({ data: { actor: input.actor, action: `kyc.manual_${input.decision}`, objectType: "Creator", objectId: creator.id, after: { creatorSlug: slug, countryCode, ...audit } } })
    .catch(() => undefined);
  return creator;
}

/**
 * Fallback vendor check (Smile ID today): record the job the influencer is about to start.
 * The submission waits as pending_gateway until the vendor's result arrives.
 */
export async function startVendorKycSubmission(input: {
  slug: string;
  creatorId: string | null;
  countryCode: string;
  vendor: string;
  jobId: string;
}) {
  const data = {
    creatorId: input.creatorId,
    countryCode: input.countryCode,
    kycModel: "vendor",
    gatewayProviderId: null,
    gatewaySessionId: input.jobId,
    gatewaySessionUrl: "",
    status: "pending_gateway",
    rejectionReason: "",
    reviewedBy: "",
    reviewedAt: null,
    verifiedByProvider: "",
    identityExpiresAt: null,
  };
  const submission = await prisma.creatorKycSubmission.upsert({
    where: { creatorSlug: input.slug },
    update: data,
    create: { creatorSlug: input.slug, ...data, detailsJson: { vendor: input.vendor } },
  });
  if (input.creatorId) {
    await prisma.creator.update({ where: { id: input.creatorId }, data: { identityVerified: "PENDING" } }).catch(() => undefined);
  }
  return submission;
}

/**
 * Apply a vendor result to the submission that started the job. A pass verifies the ID
 * (verifiedByProvider = the vendor) and is screened against the sanctions lists; a fail lets the
 * influencer try again; pending leaves the submission waiting.
 */
export async function completeVendorKyc(input: {
  vendor: string;
  result: {
    jobId: string;
    outcome: "passed" | "failed" | "pending";
    reason: string;
    fullName: string;
    dateOfBirth: string;
    documentExpiresAt: Date | null;
  };
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const jobId = input.result.jobId.trim();
  if (!jobId) throw new Error("The ID check result has no job reference.");
  const submission = await prisma.creatorKycSubmission.findFirst({ where: { gatewaySessionId: jobId, kycModel: "vendor" } });
  if (!submission) throw new Error("That ID check was not found.");
  // A decided job is not decided again by a repeated callback.
  if (submission.status === "verified" || submission.status === "rejected") return { submission, outcome: submission.status };
  if (input.result.outcome === "pending") return { submission, outcome: "pending" as const };

  const expired = input.result.documentExpiresAt && input.result.documentExpiresAt <= now;
  const passed = input.result.outcome === "passed" && !expired;
  const reason = passed
    ? ""
    : expired
      ? "Your ID document has expired. Start the check again with a document that is still valid."
      : (input.result.reason || "The ID check did not pass. Start it again with a clear photo of your ID.").slice(0, 500);
  const legalName = input.result.fullName.trim().replace(/\s+/g, " ").slice(0, 200);
  const dateOfBirth = isoDate(input.result.dateOfBirth) ? input.result.dateOfBirth.trim() : "";

  const creator = await applyIdentityDecision({
    creatorId: submission.creatorId,
    creatorSlug: submission.creatorSlug,
    decision: passed ? "verified" : "rejected",
  });
  const updated = await prisma.creatorKycSubmission.update({
    where: { id: submission.id },
    data: {
      status: passed ? "verified" : "rejected",
      creatorId: creator?.id ?? submission.creatorId,
      rejectionReason: reason,
      reviewedBy: input.vendor.slice(0, 120),
      reviewedAt: now,
      verifiedByProvider: passed ? input.vendor : "",
      identityExpiresAt: passed ? input.result.documentExpiresAt : null,
      ...(legalName ? { legalName } : {}),
      ...(dateOfBirth ? { dateOfBirth } : {}),
    },
  });
  if (passed) {
    // The vendor checks the ID; Influrios still screens the verified name against the sanctions lists.
    const { screenKycSubmission } = await import("@/lib/kyc-compliance");
    await screenKycSubmission(updated.id, now).catch((error) => console.error("kyc sanctions screening", error));
  }
  return { submission: updated, outcome: passed ? ("verified" as const) : ("rejected" as const) };
}
