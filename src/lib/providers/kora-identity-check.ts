/**
 * Runs the Kora identity check for an influencer and stores the result on their KYC submission.
 * A pass verifies the ID (verifiedByProvider "kora") and is screened against the sanctions lists.
 * Anything else waits for admin review in Admin → KYC; Kora's answer alone never rejects anyone.
 */
import { prisma } from "@/lib/db";
import { completeGatewayKyc } from "@/lib/kyc-document";
import { loadKoraConfig, loadKoraRow } from "@/lib/providers/kora-config";
import { decideKoraIdentity, koraIdNumberProblem, koraIdType, lookupKoraIdentity } from "@/lib/providers/kora-identity";

function maskId(value: string) {
  const digits = value.replace(/\s+/g, "");
  return digits.length <= 4 ? "••••" : `${"•".repeat(digits.length - 4)}${digits.slice(-4)}`;
}

export async function runKoraIdentityCheck(input: {
  slug: string;
  creatorId: string | null;
  countryCode: string;
  idType: string;
  idNumber: string;
  legalName: string;
  dateOfBirth: string;
  /** Base64 selfie (no data: prefix), optional. */
  selfie?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<{ outcome: "verified" | "review"; reasons: string[] }> {
  const config = await loadKoraConfig();
  if (!config?.identityCheckOn) throw new Error("Kora's ID check is not switched on yet. Try again later.");
  const type = koraIdType(input.idType);
  if (type && type.country !== input.countryCode.toUpperCase()) throw new Error("That ID type is not offered in your country.");
  const idNumber = input.idNumber.replace(/\s+/g, "");
  const problem = koraIdNumberProblem(type, idNumber);
  if (problem) throw new Error(problem);
  const legalName = input.legalName.trim().replace(/\s+/g, " ").slice(0, 200);
  if (legalName.split(" ").length < 2) throw new Error("Enter your full legal name as it appears on your ID.");
  const dateOfBirth = input.dateOfBirth.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) throw new Error("Enter your date of birth.");

  const found = await lookupKoraIdentity({
    secretKey: config.secretKey,
    baseUrl: config.baseUrl,
    type: type!,
    idNumber,
    legalName,
    dateOfBirth,
    selfie: input.selfie ?? null,
    fetchImpl: input.fetchImpl,
  });
  if (!found.ok) throw new Error(`Kora could not check the ID right now (${found.error}). Nothing was saved; try again.`);
  const decision = decideKoraIdentity({ record: found.record, legalName, dateOfBirth, selfieSent: Boolean(input.selfie && type!.selfie) });

  const providerRow = await loadKoraRow().catch(() => null);
  const details = {
    checker: "kora",
    idType: type!.code,
    idNumber: maskId(idNumber),
    registerName: decision.registerName,
    selfieConfidence: found.record.selfieConfidence,
    reasons: decision.reasons,
  };
  const data = {
    creatorId: input.creatorId,
    countryCode: input.countryCode.toUpperCase(),
    kycModel: "gateway",
    gatewayProviderId: providerRow?.id ?? null,
    gatewaySessionId: "",
    gatewaySessionUrl: "",
    // A pass is completed below; anything else waits for admin review.
    status: "submitted",
    legalName,
    dateOfBirth,
    detailsJson: details,
    rejectionReason: "",
    reviewedBy: "",
    reviewedAt: null,
    verifiedByProvider: "",
    identityExpiresAt: null,
  };
  const submission = await prisma.creatorKycSubmission.upsert({
    where: { creatorSlug: input.slug },
    update: data,
    create: { creatorSlug: input.slug, ...data },
  });
  await prisma.auditLog
    .create({
      data: {
        actor: `creator:${input.slug}`.slice(0, 120),
        action: decision.pass ? "kyc.kora.passed" : "kyc.kora.review",
        objectType: "CreatorKycSubmission",
        objectId: submission.id,
        after: details,
      },
    })
    .catch(() => undefined);

  const { screenKycSubmission } = await import("@/lib/kyc-compliance");
  if (decision.pass) {
    await completeGatewayKyc({ creatorSlug: input.slug, decision: "verified", provider: "kora" });
    // Kora checks the register; Influrios still screens the verified name against the sanctions lists.
    await screenKycSubmission(submission.id).catch((error) => console.error("kyc sanctions screening", error));
    return { outcome: "verified", reasons: [] };
  }
  if (input.creatorId) {
    await prisma.creator.update({ where: { id: input.creatorId }, data: { identityVerified: "PENDING" } }).catch(() => undefined);
  }
  await screenKycSubmission(submission.id).catch((error) => console.error("kyc sanctions screening", error));
  return { outcome: "review", reasons: decision.reasons };
}
