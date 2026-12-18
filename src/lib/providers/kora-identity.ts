/**
 * Kora identity check: looks an ID number up in the national register through Kora and decides,
 * in code, whether it belongs to the influencer. Kora only returns what the register holds; the
 * decision (name, date of birth, selfie match) is made here and never by an AI.
 *
 * Endpoints follow Kora's identity API: POST identities/<country>/<type> with verification_consent true.
 * Confirmed from Kora's public docs (Dec 2026): ng/nin, ng/bvn, ke/national-id. Ghana and South Africa
 * are in Kora's identity service, but their endpoint paths were not confirmed, so those countries use
 * the fallback ID check (Smile ID or Didit) until they are added here.
 */
import { namesMatch } from "@/lib/kyc-compliance";
import { koraRequest } from "@/lib/providers/kora";

export { KORA_IDENTITY_COUNTRIES } from "@/lib/providers/kora";

export type KoraIdType = { code: string; label: string; country: string; path: string; digits: RegExp; selfie: boolean };

export const KORA_ID_TYPES: readonly KoraIdType[] = [
  { code: "ng_nin", label: "National Identification Number (NIN)", country: "NG", path: "identities/ng/nin", digits: /^\d{11}$/, selfie: true },
  { code: "ng_bvn", label: "Bank Verification Number (BVN)", country: "NG", path: "identities/ng/bvn", digits: /^\d{11}$/, selfie: true },
  { code: "ke_national_id", label: "Kenyan national ID number", country: "KE", path: "identities/ke/national-id", digits: /^\d{6,9}$/, selfie: true },
];

export function koraIdTypesFor(country: string | null | undefined) {
  const code = (country ?? "").trim().toUpperCase();
  return KORA_ID_TYPES.filter((type) => type.country === code);
}

export function koraIdType(code: string | null | undefined) {
  return KORA_ID_TYPES.find((type) => type.code === code) ?? null;
}

/** What is wrong with an ID number before it is sent, or null. */
export function koraIdNumberProblem(type: KoraIdType | null, idNumber: string) {
  if (!type) return "Choose an ID type offered in your country.";
  const value = idNumber.replace(/\s+/g, "");
  if (!type.digits.test(value)) return `That does not look like a ${type.label}. Check the number and try again.`;
  return null;
}

export type KoraIdentityRecord = {
  firstName: string;
  middleName: string;
  lastName: string;
  dateOfBirth: string;
  /** Kora's selfie match result, when a selfie was sent. */
  selfieMatch: boolean | null;
  selfieConfidence: number | null;
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** Read the register record out of Kora's answer, tolerating the field spellings Kora uses across countries. */
export function readKoraIdentity(data: unknown): KoraIdentityRecord {
  const row = record(data);
  const validation = record(row.validation);
  const selfie = record(validation.selfie ?? row.selfie_validation);
  const confidence = Number(selfie.confidence_rating ?? selfie.confidence);
  return {
    firstName: text(row.first_name ?? row.firstname),
    middleName: text(row.middle_name ?? row.middlename),
    lastName: text(row.last_name ?? row.lastname ?? row.surname),
    dateOfBirth: text(row.date_of_birth ?? row.dob ?? row.birthdate),
    selfieMatch: typeof selfie.match === "boolean" ? selfie.match : null,
    selfieConfidence: Number.isFinite(confidence) ? confidence : null,
  };
}

function isoDay(value: string) {
  const trimmed = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3})[-/](\d{4})$/.exec(trimmed);
  if (!dmy) return "";
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const month = /^\d+$/.test(dmy[2]!) ? Number(dmy[2]) : months.indexOf(dmy[2]!.toLowerCase()) + 1;
  if (month < 1 || month > 12) return "";
  return `${dmy[3]}-${String(month).padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
}

export type KoraIdentityDecision = { pass: boolean; reasons: string[]; registerName: string };

/**
 * The code rule: the register name must match the legal name given, the date of birth must match
 * when the register has one, and a selfie (when sent) must match. Anything short of that goes to
 * admin review; it is never an automatic rejection.
 */
export function decideKoraIdentity(input: { record: KoraIdentityRecord; legalName: string; dateOfBirth?: string | null; selfieSent: boolean }): KoraIdentityDecision {
  const { record: found } = input;
  const registerName = [found.firstName, found.middleName, found.lastName].filter(Boolean).join(" ");
  const reasons: string[] = [];
  if (!registerName) reasons.push("The register returned no name.");
  else if (!namesMatch(registerName, input.legalName)) reasons.push("The name on the register does not match the legal name given.");
  const given = isoDay(input.dateOfBirth ?? "");
  const held = isoDay(found.dateOfBirth);
  if (given && held && given !== held) reasons.push("The date of birth on the register does not match.");
  if (input.selfieSent && found.selfieMatch !== true) reasons.push("The selfie did not match the register photo.");
  return { pass: reasons.length === 0, reasons, registerName };
}

/** Look one ID number up through Kora. Never throws. */
export async function lookupKoraIdentity(input: {
  secretKey: string;
  baseUrl?: string | null;
  type: KoraIdType;
  idNumber: string;
  legalName: string;
  dateOfBirth?: string | null;
  /** Base64 selfie, when the influencer took one. */
  selfie?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; record: KoraIdentityRecord } | { ok: false; error: string }> {
  const [firstName, ...rest] = input.legalName.trim().split(/\s+/);
  const validation: Record<string, string> = {};
  if (firstName) validation.first_name = firstName;
  if (rest.length) validation.last_name = rest[rest.length - 1]!;
  if (input.dateOfBirth) validation.date_of_birth = input.dateOfBirth;
  if (input.selfie && input.type.selfie) validation.selfie = input.selfie;
  const result = await koraRequest<unknown>({
    baseUrl: input.baseUrl,
    key: input.secretKey,
    method: "POST",
    path: input.type.path,
    body: { id: input.idNumber.replace(/\s+/g, ""), verification_consent: true, validation },
    fetchImpl: input.fetchImpl,
    timeoutMs: 30_000,
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, record: readKoraIdentity(result.data) };
}
