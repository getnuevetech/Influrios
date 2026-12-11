/**
 * Business verification (KYB) for brands. A brand gives its legal details, its directors and owners of
 * 25% or more, and two documents (certificate of incorporation, proof of company address). The company is
 * screened against listed companies and every person against listed people. Admin verifies, asks for more
 * information, or rejects. A brand funds a deal only once verified (an admin switch can turn the
 * requirement off).
 */
import { prisma } from "@/lib/db";

export const BUSINESS_DOCUMENT_KINDS = [
  { kind: "incorporation", label: "Certificate of incorporation (or business registration)", required: true },
  { kind: "address", label: "Proof of company address (utility bill or bank statement, last 3 months)", required: true },
  { kind: "ownership", label: "Register of directors or shareholders", required: false },
] as const;
export type BusinessDocumentKind = (typeof BUSINESS_DOCUMENT_KINDS)[number]["kind"];

export type BusinessPerson = { name: string; dateOfBirth: string; role: "director" | "owner" | "director_owner"; ownershipPct: number | null };

export type BusinessVerificationInput = {
  legalName: string;
  tradingName: string;
  registrationNumber: string;
  countryCode: string;
  addressLine1: string;
  city: string;
  region: string;
  postalCode: string;
  website: string;
  people: BusinessPerson[];
};

const text = (value: unknown, max = 200) => String(value ?? "").trim().slice(0, max);

/** The people from a form: rows with a name; dates as YYYY-MM-DD; ownership 0-100. */
export function readPeople(rows: { name?: unknown; dateOfBirth?: unknown; role?: unknown; ownershipPct?: unknown }[]): BusinessPerson[] {
  return rows
    .map((row) => {
      const pct = Number(String(row.ownershipPct ?? "").replace("%", ""));
      const role = String(row.role ?? "");
      return {
        name: text(row.name, 160),
        dateOfBirth: /^\d{4}-\d{2}-\d{2}$/.test(text(row.dateOfBirth, 10)) ? text(row.dateOfBirth, 10) : "",
        role: role === "owner" || role === "director_owner" ? role : "director",
        ownershipPct: Number.isFinite(pct) && pct > 0 && pct <= 100 ? Math.round(pct * 100) / 100 : null,
      } as BusinessPerson;
    })
    .filter((row) => row.name)
    .slice(0, 8);
}

/** What is missing before a verification can be submitted. */
export function businessVerificationErrors(input: BusinessVerificationInput, documents: { kind: string }[]) {
  const errors: string[] = [];
  if (input.legalName.length < 2) errors.push("Enter the company's legal name.");
  if (input.registrationNumber.length < 2) errors.push("Enter the company registration number.");
  if (!/^[A-Z]{2}$/.test(input.countryCode)) errors.push("Choose the country the company is registered in.");
  if (!input.addressLine1 || !input.city) errors.push("Enter the registered company address.");
  if (input.people.length === 0) errors.push("Add at least one director.");
  for (const person of input.people) {
    if (person.name.trim().split(/\s+/).length < 2) errors.push(`Enter ${person.name}'s full name (first and last).`);
    if (!person.dateOfBirth) errors.push(`Enter ${person.name}'s date of birth.`);
  }
  const owners = input.people.filter((person) => person.role !== "director");
  const declared = owners.reduce((sum, person) => sum + (person.ownershipPct ?? 0), 0);
  if (declared > 100) errors.push("Ownership adds up to more than 100%.");
  if (owners.some((person) => person.ownershipPct == null || person.ownershipPct < 25)) {
    errors.push("List owners who hold 25% or more, with their share.");
  }
  for (const doc of BUSINESS_DOCUMENT_KINDS) {
    if (doc.required && !documents.some((row) => row.kind === doc.kind)) errors.push(`Upload the ${doc.label.split(" (")[0]!.toLowerCase()}.`);
  }
  return [...new Set(errors)];
}

export async function loadBusinessVerification(workspaceId: string) {
  return prisma.businessVerification.findUnique({ where: { workspaceId }, include: { documents: { where: { purgedAt: null }, orderBy: { createdAt: "desc" } } } });
}

/** Save the details and any new documents, then submit and screen. Re-submitting after "needs info" is allowed. */
export async function submitBusinessVerification(input: {
  workspaceId: string;
  actor: string;
  details: BusinessVerificationInput;
  files: { kind: BusinessDocumentKind; file: File }[];
}) {
  const existing = await loadBusinessVerification(input.workspaceId);
  if (existing?.status === "verified") return { ok: false as const, error: "This business is already verified." };
  if (existing?.status === "submitted") return { ok: false as const, error: "The verification is with our team. You will hear back soon." };
  const kept = existing?.documents ?? [];
  const uploads = input.files.filter((item) => item.file && item.file.size > 0);
  const errors = businessVerificationErrors(input.details, [...kept, ...uploads]);
  if (errors.length) return { ok: false as const, error: errors.join(" ") };
  const { deleteStoredFile, saveKycFile } = await import("@/lib/kyc-document");
  const stored: { kind: string; storagePath: string; fileName: string }[] = [];
  try {
    for (const upload of uploads) stored.push({ kind: upload.kind, ...(await saveKycFile(`business-${input.workspaceId}`, upload.kind, upload.file)) });
  } catch (error) {
    for (const row of stored) await deleteStoredFile(row.storagePath);
    return { ok: false as const, error: error instanceof Error ? error.message : "Could not store the document." };
  }
  const data = {
    status: "submitted",
    legalName: input.details.legalName,
    tradingName: input.details.tradingName,
    registrationNumber: input.details.registrationNumber,
    countryCode: input.details.countryCode,
    addressLine1: input.details.addressLine1,
    city: input.details.city,
    region: input.details.region,
    postalCode: input.details.postalCode,
    website: input.details.website,
    peopleJson: input.details.people as never,
    submittedAt: new Date(),
    reviewNote: "",
  };
  const row = await prisma.businessVerification.upsert({ where: { workspaceId: input.workspaceId }, create: { workspaceId: input.workspaceId, ...data }, update: data });
  // A new upload replaces the earlier document of the same kind.
  for (const upload of stored) {
    const replaced = kept.filter((doc) => doc.kind === upload.kind);
    for (const doc of replaced) {
      await deleteStoredFile(doc.storagePath);
      await prisma.businessVerificationDocument.update({ where: { id: doc.id }, data: { purgedAt: new Date() } });
    }
    await prisma.businessVerificationDocument.create({ data: { verificationId: row.id, kind: upload.kind, storagePath: upload.storagePath, fileName: upload.fileName } });
  }
  await prisma.auditLog
    .create({ data: { actor: input.actor, action: "business_verification.submitted", objectType: "BusinessVerification", objectId: row.id, after: { workspaceId: input.workspaceId, legalName: data.legalName, countryCode: data.countryCode, people: input.details.people.length } } })
    .catch(() => undefined);
  await syncVerificationTasks(input.workspaceId, "submitted");
  await screenBusinessVerification(row.id).catch(() => undefined);
  return { ok: true as const, id: row.id };
}

/** The company against listed companies, each person against listed people (with their birth date). */
export async function screenBusinessVerification(id: string) {
  const row = await prisma.businessVerification.findUnique({ where: { id } });
  if (!row) return null;
  const { sanctionsListsLoaded, screenCompany, screenPerson } = await import("@/lib/sanctions");
  if (!(await sanctionsListsLoaded())) {
    await prisma.businessVerification.update({ where: { id }, data: { sanctionsStatus: "not_screened" } });
    return { status: "not_screened" as const, matches: [] };
  }
  try {
    const matches: Record<string, unknown>[] = [];
    for (const name of [row.legalName, row.tradingName].filter(Boolean)) {
      for (const match of await screenCompany({ name })) matches.push({ subject: name, kind: "company", ...match });
    }
    for (const person of (Array.isArray(row.peopleJson) ? row.peopleJson : []) as BusinessPerson[]) {
      for (const match of await screenPerson({ name: person.name, dateOfBirth: person.dateOfBirth })) matches.push({ subject: person.name, kind: "person", ...match });
    }
    const status = matches.length ? ("possible_match" as const) : ("clear" as const);
    await prisma.businessVerification.update({ where: { id }, data: { sanctionsStatus: status, sanctionsCheckedAt: new Date(), sanctionsMatchesJson: matches as never } });
    if (status === "possible_match") {
      await prisma.auditLog
        .create({ data: { actor: "system", action: "business_verification.sanctions_possible_match", objectType: "BusinessVerification", objectId: id, after: { matches: matches.slice(0, 5) } as never } })
        .catch(() => undefined);
    }
    return { status, matches };
  } catch (error) {
    // A source that cannot answer never counts as clear.
    await prisma.businessVerification.update({ where: { id }, data: { sanctionsStatus: "not_screened" } });
    await prisma.auditLog
      .create({ data: { actor: "system", action: "business_verification.screen_failed", objectType: "BusinessVerification", objectId: id, after: { error: error instanceof Error ? error.message : "Screening failed." } } })
      .catch(() => undefined);
    return { status: "not_screened" as const, matches: [] };
  }
}

/** Keep the existing "entity" and "authority" verification checks (dashboard badge) in step. */
async function syncVerificationTasks(workspaceId: string, status: string) {
  const workspace = await prisma.businessWorkspace.findUnique({ where: { id: workspaceId }, select: { ownerUserId: true } });
  if (!workspace?.ownerUserId) return;
  const taskStatus = status === "verified" ? "verified" : status === "rejected" ? "restricted" : status === "needs_info" ? "action_required" : "in_review";
  for (const checkKey of ["entity", "authority"]) {
    await prisma.paymentVerificationTask
      .upsert({
        where: { userId_role_checkKey: { userId: workspace.ownerUserId, role: "paying_business", checkKey } },
        create: { userId: workspace.ownerUserId, role: "paying_business", checkKey, status: taskStatus, ownerLabel: "Business verification" },
        update: { status: taskStatus },
      })
      .catch(() => undefined);
  }
}

async function noticeOwner(workspaceId: string, verificationId: string, title: string, detail: string) {
  const workspace = await prisma.businessWorkspace.findUnique({ where: { id: workspaceId }, select: { ownerUserId: true } });
  if (!workspace?.ownerUserId) return;
  await prisma.accountNotice
    .upsert({
      where: { userId_kind_sourceId: { userId: workspace.ownerUserId, kind: "business_verification", sourceId: verificationId } },
      create: { userId: workspace.ownerUserId, kind: "business_verification", sourceId: verificationId, title, detail, href: "/business/verification" },
      update: { title, detail, readAt: null, createdAt: new Date() },
    })
    .catch(() => undefined);
}

/**
 * Admin decision. Verifying over a possible sanctions match needs the sanctions override permission and a
 * written reason; screening must have run (a business that could not be screened is screened again first).
 */
export async function reviewBusinessVerification(input: {
  id: string;
  decision: "verify" | "needs_info" | "reject";
  note: string;
  actor: string;
  canClearSanctions: boolean;
}) {
  const row = await prisma.businessVerification.findUnique({ where: { id: input.id } });
  if (!row) return { ok: false as const, error: "That verification was not found." };
  const note = input.note.trim().slice(0, 1000);
  if ((input.decision === "needs_info" || input.decision === "reject") && note.length < 8) {
    return { ok: false as const, error: "Tell the business what is needed or why, in a sentence." };
  }
  let sanctions = row.sanctionsStatus;
  if (input.decision === "verify" && sanctions === "not_screened") {
    sanctions = (await screenBusinessVerification(row.id))?.status ?? "not_screened";
    if (sanctions === "not_screened") return { ok: false as const, error: "Sanctions screening has not run (the lists are not loaded or a source did not answer). Nothing was changed." };
  }
  if (input.decision === "verify" && sanctions === "possible_match") {
    if (!input.canClearSanctions) return { ok: false as const, error: "This business has possible sanctions matches. Only an admin with the sanctions override permission can verify it." };
    if (note.length < 20) return { ok: false as const, error: "Explain, in a sentence or two, why the possible matches are not this business or its people." };
  }
  const status = input.decision === "verify" ? "verified" : input.decision === "needs_info" ? "needs_info" : "rejected";
  await prisma.businessVerification.update({ where: { id: row.id }, data: { status, reviewNote: note, reviewedBy: input.actor, reviewedAt: new Date() } });
  await prisma.auditLog
    .create({ data: { actor: input.actor, action: `business_verification.${status}`, objectType: "BusinessVerification", objectId: row.id, before: { status: row.status }, after: { status, note, sanctionsStatus: sanctions } } })
    .catch(() => undefined);
  await syncVerificationTasks(row.workspaceId, status);
  if (status === "verified") {
    // A verified business can send agreements: record its verified country on the business profile, and
    // fill the Company profile country from it when that is still empty.
    const workspace = await prisma.businessWorkspace.findUnique({ where: { id: row.workspaceId }, select: { ownerUserId: true } }).catch(() => null);
    const country = (row.countryCode ?? "").trim().toUpperCase();
    if (workspace?.ownerUserId && country) {
      const profile = await prisma.businessProfile.findUnique({ where: { userId: workspace.ownerUserId }, select: { geography: true } }).catch(() => null);
      const { countryByCode } = await import("@/lib/countries");
      await prisma.businessProfile
        .update({
          where: { userId: workspace.ownerUserId },
          data: { verifiedCountryCode: country, ...(!profile?.geography?.trim() ? { geography: countryByCode(country)?.name ?? country } : {}) },
        })
        .catch(() => undefined);
    }
  }
  await noticeOwner(
    row.workspaceId,
    row.id,
    status === "verified" ? "Your business is verified" : status === "needs_info" ? "We need a little more to verify your business" : "We could not verify your business",
    status === "verified" ? "You can now fund collaborations." : note,
  );
  return { ok: true as const, status };
}

export async function businessVerificationRequired() {
  const settings = await prisma.marketplaceSettings.findUnique({ where: { id: "default" }, select: { businessVerificationRequired: true } }).catch(() => null);
  return settings?.businessVerificationRequired ?? true;
}

/** Whether this business may fund a deal now. */
export async function businessFundingGate(workspaceId: string | null | undefined) {
  if (!workspaceId) return { ok: true as const };
  if (!(await businessVerificationRequired())) return { ok: true as const };
  const row = await prisma.businessVerification.findUnique({ where: { workspaceId }, select: { status: true } });
  if (row?.status === "verified") return { ok: true as const };
  // A business an admin verified by hand (entity and authority checks) also counts.
  if (!row) {
    const { loadWorkspaceBusinessVerification } = await import("@/lib/business-status");
    if ((await loadWorkspaceBusinessVerification(workspaceId)).state === "verified") return { ok: true as const };
  }
  const reason =
    row?.status === "submitted"
      ? "Your business verification is being reviewed. You can fund this collaboration once it is approved. Nothing was charged."
      : row?.status === "needs_info"
        ? "We need a little more to verify your business (Business verification). Nothing was charged."
        : row?.status === "rejected"
          ? "Your business could not be verified, so it cannot fund collaborations. Contact support. Nothing was charged."
          : "Verify your business before funding a collaboration (Business verification). Nothing was charged.";
  return { ok: false as const, error: reason, href: "/business/verification" };
}
