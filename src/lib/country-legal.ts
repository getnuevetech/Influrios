/**
 * Legal review per country, kept on Admin -> Legal -> Countries. It is the only per-country switch that can hold a
 * country back (person's rule, 19 Dec 2026): a country whose route is on with a gateway is Live only once its review
 * is APPROVED and in effect. PENDING (the default, also when there is no row) and BLOCKED keep it Coming soon.
 */
import { prisma } from "@/lib/db";
import { countryByCode } from "@/lib/countries";
import { asLegalReviewStatus, LEGAL_REVIEW_STATUSES, type LegalReviewStatus } from "@/lib/jurisdiction-capabilities";

export { LEGAL_REVIEW_STATUSES, type LegalReviewStatus };

export const LEGAL_STATUS_LABELS: Record<LegalReviewStatus, string> = {
  APPROVED: "Approved",
  PENDING: "Pending",
  BLOCKED: "Blocked",
};

export type CountryLegal = {
  countryCode: string;
  status: LegalReviewStatus;
  requiredDocumentKeys: string[];
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  notes: string;
  reviewedBy: string;
  reviewedAt: Date | null;
};

function emptyLegal(code: string): CountryLegal {
  return { countryCode: code, status: "PENDING", requiredDocumentKeys: [], effectiveFrom: null, effectiveTo: null, notes: "", reviewedBy: "", reviewedAt: null };
}

function fromRow(row: { countryCode: string; status: string; requiredDocumentKeys: string[] | null; effectiveFrom: Date | null; effectiveTo: Date | null; notes: string; reviewedBy: string; reviewedAt: Date | null }): CountryLegal {
  return {
    countryCode: row.countryCode,
    status: asLegalReviewStatus(row.status),
    requiredDocumentKeys: row.requiredDocumentKeys ?? [],
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
    notes: row.notes,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
  };
}

/** The end date counts as a whole day. */
function endOfDay(date: Date) {
  return new Date(date.getTime() + 24 * 60 * 60 * 1000 - 1);
}

/** Why a country's legal review does not let it go Live, or null when it does. */
export function legalHoldReason(legal: Pick<CountryLegal, "status" | "effectiveFrom" | "effectiveTo">, now = new Date()): string | null {
  if (legal.status === "BLOCKED") return "Legal review blocked";
  if (legal.status !== "APPROVED") return "Legal review pending";
  if (legal.effectiveFrom && now < legal.effectiveFrom) return "Legal approval not in effect yet";
  if (legal.effectiveTo && now > endOfDay(legal.effectiveTo)) return "Legal approval expired";
  return null;
}

export async function countryLegalFor(countryCode: string): Promise<CountryLegal> {
  const code = countryCode.trim().toUpperCase();
  const row = await prisma.countryLegalReview.findUnique({ where: { countryCode: code } }).catch(() => null);
  return row ? fromRow(row) : emptyLegal(code);
}

/** Every stored review by country code. A country with no row is PENDING. */
export async function countryLegalMap(): Promise<Map<string, CountryLegal>> {
  const rows = await prisma.countryLegalReview.findMany().catch(() => []);
  return new Map(rows.map((row) => [row.countryCode, fromRow(row)]));
}

/** Country codes whose legal review is APPROVED and in effect now. */
export async function legalApprovedCodes(now = new Date()): Promise<Set<string>> {
  const all = await countryLegalMap();
  return new Set([...all.values()].filter((row) => legalHoldReason(row, now) === null).map((row) => row.countryCode));
}

/** The deal-rule view of a country's review, for the capability checks on a deal (jurisdiction-capabilities). */
export function legalCapabilityFields(legal: CountryLegal | undefined | null) {
  return {
    legalReviewStatus: legal?.status ?? ("PENDING" as LegalReviewStatus),
    capabilityNotes: legal?.notes ?? "",
    capabilitiesEffectiveFrom: legal?.effectiveFrom ?? null,
    capabilitiesEffectiveTo: legal?.effectiveTo ?? null,
  };
}

/** Add each row's country legal review (by `code`) for the deal capability checks. */
export async function withCountryLegal<T extends { code: string }>(rows: T[]): Promise<(T & ReturnType<typeof legalCapabilityFields>)[]> {
  const all = await countryLegalMap();
  return rows.map((row) => ({ ...row, ...legalCapabilityFields(all.get(row.code)) }));
}

/** Published legal document keys that count for this country (every-country ones and this country's own). */
export async function publishedDocumentKeysFor(countryCode: string): Promise<Set<string>> {
  const code = countryCode.trim().toUpperCase();
  const docs = await prisma.legalDocument.findMany({
    where: { publishedStatus: "published", jurisdiction: { in: ["global", code, code.toLowerCase()] } },
    select: { documentKey: true },
  });
  return new Set(docs.map((row) => row.documentKey));
}

function parseDay(value: string | null | undefined): Date | null | "bad" {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "bad";
  const date = new Date(`${raw}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? "bad" : date;
}

/**
 * Save one country's legal review. APPROVED needs every required document published for that country. Every
 * change is kept in the audit log with the reason, so the history shows who changed what and why.
 */
export async function saveCountryLegalReview(input: {
  countryCode: string;
  status: string;
  requiredDocumentKeys: string[];
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  notes?: string;
  reason: string;
  actor: string;
}): Promise<{ ok: true; legal: CountryLegal } | { ok: false; error: string }> {
  const code = input.countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || !countryByCode(code)) return { ok: false, error: "Choose a country." };
  const raw = input.status.trim().toUpperCase();
  if (!(LEGAL_REVIEW_STATUSES as readonly string[]).includes(raw)) return { ok: false, error: "Choose Approved, Pending or Blocked." };
  const status = raw as LegalReviewStatus;
  const reason = input.reason.trim().slice(0, 500);
  if (reason.length < 8) return { ok: false, error: "Give a reason of at least 8 characters. It is kept in the history." };
  const from = parseDay(input.effectiveFrom);
  const to = parseDay(input.effectiveTo);
  if (from === "bad" || to === "bad") return { ok: false, error: "Use dates like 2027-01-31." };
  if (from && to && to < from) return { ok: false, error: "The end date must be on or after the start date." };
  const keys = [...new Set(input.requiredDocumentKeys.map((key) => key.trim().toLowerCase()).filter(Boolean))].slice(0, 40);
  if (status === "APPROVED") {
    const published = await publishedDocumentKeysFor(code);
    const missing = keys.filter((key) => !published.has(key));
    if (missing.length) return { ok: false, error: `Publish these documents for ${countryByCode(code)?.name ?? code} first: ${missing.join(", ")}.` };
  }
  const before = await countryLegalFor(code);
  const now = new Date();
  const data = {
    status,
    requiredDocumentKeys: keys,
    effectiveFrom: from,
    effectiveTo: to,
    notes: (input.notes ?? "").trim().slice(0, 1000),
    reviewedBy: input.actor.slice(0, 120),
    reviewedAt: now,
  };
  const row = await prisma.countryLegalReview.upsert({ where: { countryCode: code }, update: data, create: { countryCode: code, ...data } });
  await prisma.auditLog.create({
    data: {
      actor: input.actor,
      action: "legal.country_review_saved",
      objectType: "CountryLegalReview",
      objectId: code,
      before: JSON.parse(JSON.stringify(before)),
      after: JSON.parse(JSON.stringify({ ...data, reason })),
    },
  });
  return { ok: true, legal: fromRow(row) };
}

/** The latest changes to one country's review, newest first. */
export async function countryLegalHistory(countryCode: string, take = 10) {
  const rows = await prisma.auditLog.findMany({
    where: { objectType: "CountryLegalReview", objectId: countryCode.trim().toUpperCase() },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, actor: true, createdAt: true, before: true, after: true },
  });
  return rows.map((row) => {
    const after = (row.after ?? {}) as Record<string, unknown>;
    const before = (row.before ?? {}) as Record<string, unknown>;
    return { id: row.id, actor: row.actor, at: row.createdAt, from: String(before.status ?? "PENDING"), to: String(after.status ?? ""), reason: String(after.reason ?? "") };
  });
}
