/**
 * Collab OS P6 — Admin Collaboration control plane.
 * Ops can suspend corridors, version thresholds, and inspect account purposes without a deploy.
 */
import { ACCOUNT_PURPOSES, type AccountPurpose } from "@/lib/account-purpose";
import { corridorCurrencyOptions, requireCorridorCountry } from "@/lib/corridor-countries";
import { prisma } from "@/lib/db";
import { storedCurrencyCode } from "@/lib/money";
import {
  ensureCountryActivationCorridors,
  listCountryActivationCorridors,
  PAYOUT_METHODS,
  PAYOUT_METHOD_LABELS,
  type PayoutMethod,
} from "@/lib/payout-readiness";

export const COLLAB_CONTROL_PLANE_KEY = "collab.controlPlane";

export type MentorshipEligibility = {
  enabled: boolean;
  minFollowers: number;
  requireIdentityVerified: boolean;
  requireGlobalPayoutReady: boolean;
  notes: string;
};

export type GuestCollabThresholds = {
  proposeSoft: number;
  proposeHard: number;
  applySoft: number;
  applyHard: number;
};

/** W2.3c — marketplace application EXPIRED: manual UI only, or auto after N days. */
export type ApplicationExpirePolicy = {
  mode: "manual" | "auto";
  afterDays: number;
};

export type CollabControlPlane = {
  version: number;
  dualApprovalThresholdCents: number;
  mentorship: MentorshipEligibility;
  guestCollab: GuestCollabThresholds;
  applicationExpire: ApplicationExpirePolicy;
  updatedAt: string | null;
};

export const DEFAULT_COLLAB_CONTROL_PLANE: CollabControlPlane = {
  version: 1,
  dualApprovalThresholdCents: 500_00, // $500
  mentorship: {
    enabled: true,
    minFollowers: 1_000,
    requireIdentityVerified: true,
    requireGlobalPayoutReady: false,
    notes: "Mentors must meet admin eligibility before appearing in Find a Mentor.",
  },
  guestCollab: {
    proposeSoft: 1,
    proposeHard: 2,
    applySoft: 2,
    applyHard: 3,
  },
  applicationExpire: {
    mode: "manual",
    afterDays: 14,
  },
  updatedAt: null,
};

export const ACCOUNT_PURPOSE_LABELS: Record<AccountPurpose, string> = {
  OPERATIONS: "Influrios Operations",
  COLLABORATION_HOLDING: "Collaboration account",
  TAX: "Tax",
  PLATFORM_FEE_CLEARING: "Platform Fee Clearing",
  REFUND_RESERVE: "Refund Reserve",
  REGIONAL_SETTLEMENT: "Regional Settlement",
};

export const ACCOUNT_PURPOSE_HINTS: Record<AccountPurpose, string> = {
  OPERATIONS: "Platform operating funds. Creator/protected money must not land here except earned fees.",
  COLLABORATION_HOLDING: "Provider-held collaboration funds until milestone release.",
  TAX: "Tax on every transaction, moved here as its own transfer and held until it is paid to the tax authority.",
  PLATFORM_FEE_CLEARING: "Transient fee clearing before Operations earn.",
  REFUND_RESERVE: "Reserve for refunds and chargebacks.",
  REGIONAL_SETTLEMENT: "Regional settlement wallets by corridor/currency.",
};

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asInt(value: unknown, fallback: number, min = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.floor(n));
}

function parseControlPlane(raw: unknown): CollabControlPlane {
  const row = asObject(raw);
  const mentorship = asObject(row.mentorship);
  const guest = asObject(row.guestCollab);
  const expire = asObject(row.applicationExpire);
  const expireMode = expire.mode === "auto" ? "auto" : "manual";
  return {
    version: asInt(row.version, DEFAULT_COLLAB_CONTROL_PLANE.version, 1),
    dualApprovalThresholdCents: asInt(
      row.dualApprovalThresholdCents,
      DEFAULT_COLLAB_CONTROL_PLANE.dualApprovalThresholdCents,
      0,
    ),
    mentorship: {
      enabled: mentorship.enabled !== false,
      minFollowers: asInt(mentorship.minFollowers, DEFAULT_COLLAB_CONTROL_PLANE.mentorship.minFollowers, 0),
      requireIdentityVerified: mentorship.requireIdentityVerified !== false,
      requireGlobalPayoutReady: mentorship.requireGlobalPayoutReady === true,
      notes:
        typeof mentorship.notes === "string" && mentorship.notes.trim()
          ? mentorship.notes.trim().slice(0, 500)
          : DEFAULT_COLLAB_CONTROL_PLANE.mentorship.notes,
    },
    guestCollab: {
      proposeSoft: asInt(guest.proposeSoft, DEFAULT_COLLAB_CONTROL_PLANE.guestCollab.proposeSoft, 1),
      proposeHard: asInt(guest.proposeHard, DEFAULT_COLLAB_CONTROL_PLANE.guestCollab.proposeHard, 1),
      applySoft: asInt(guest.applySoft, DEFAULT_COLLAB_CONTROL_PLANE.guestCollab.applySoft, 1),
      applyHard: asInt(guest.applyHard, DEFAULT_COLLAB_CONTROL_PLANE.guestCollab.applyHard, 1),
    },
    applicationExpire: {
      mode: expireMode,
      afterDays: asInt(
        expire.afterDays,
        DEFAULT_COLLAB_CONTROL_PLANE.applicationExpire.afterDays,
        1,
      ),
    },
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : null,
  };
}

export async function getCollabControlPlane(): Promise<CollabControlPlane> {
  const row = await prisma.platformSetting.findUnique({ where: { key: COLLAB_CONTROL_PLANE_KEY } }).catch(() => null);
  if (!row) return { ...DEFAULT_COLLAB_CONTROL_PLANE };
  return parseControlPlane(row.value);
}

export async function saveCollabControlPlane(
  input: Partial<CollabControlPlane> & {
    actor: string;
  },
): Promise<CollabControlPlane> {
  const prev = await getCollabControlPlane();
  const next: CollabControlPlane = {
    version: prev.version + 1,
    dualApprovalThresholdCents:
      input.dualApprovalThresholdCents != null
        ? asInt(input.dualApprovalThresholdCents, prev.dualApprovalThresholdCents, 0)
        : prev.dualApprovalThresholdCents,
    mentorship: {
      ...prev.mentorship,
      ...(input.mentorship ?? {}),
      minFollowers: asInt(
        input.mentorship?.minFollowers ?? prev.mentorship.minFollowers,
        prev.mentorship.minFollowers,
        0,
      ),
      notes: (input.mentorship?.notes ?? prev.mentorship.notes).trim().slice(0, 500),
    },
    guestCollab: {
      proposeSoft: asInt(
        input.guestCollab?.proposeSoft ?? prev.guestCollab.proposeSoft,
        prev.guestCollab.proposeSoft,
        1,
      ),
      proposeHard: asInt(
        input.guestCollab?.proposeHard ?? prev.guestCollab.proposeHard,
        prev.guestCollab.proposeHard,
        1,
      ),
      applySoft: asInt(input.guestCollab?.applySoft ?? prev.guestCollab.applySoft, prev.guestCollab.applySoft, 1),
      applyHard: asInt(input.guestCollab?.applyHard ?? prev.guestCollab.applyHard, prev.guestCollab.applyHard, 1),
    },
    applicationExpire: {
      mode: input.applicationExpire?.mode === "auto" ? "auto" : input.applicationExpire?.mode === "manual"
        ? "manual"
        : prev.applicationExpire.mode,
      afterDays: asInt(
        input.applicationExpire?.afterDays ?? prev.applicationExpire.afterDays,
        prev.applicationExpire.afterDays,
        1,
      ),
    },
    updatedAt: new Date().toISOString(),
  };
  // Soft ≤ hard for each pair.
  next.guestCollab.proposeSoft = Math.min(next.guestCollab.proposeSoft, next.guestCollab.proposeHard);
  next.guestCollab.applySoft = Math.min(next.guestCollab.applySoft, next.guestCollab.applyHard);
  next.applicationExpire.afterDays = Math.min(365, Math.max(1, next.applicationExpire.afterDays));

  await prisma.platformSetting.upsert({
    where: { key: COLLAB_CONTROL_PLANE_KEY },
    create: { key: COLLAB_CONTROL_PLANE_KEY, value: next },
    update: { value: next },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor.slice(0, 120),
      action: "collab.control_plane.save",
      objectType: "CollabControlPlane",
      objectId: COLLAB_CONTROL_PLANE_KEY,
      before: prev as unknown as object,
      after: next as unknown as object,
    },
  });
  return next;
}

/** Manual financial overrides above this threshold need a second distinct approver. */
export function requiresDualApproval(amountCents: number, thresholdCents: number): boolean {
  if (!Number.isInteger(amountCents) || amountCents <= 0) return false;
  if (!Number.isInteger(thresholdCents) || thresholdCents <= 0) return false;
  return amountCents >= thresholdCents;
}

export function evaluateDualApproval(input: {
  amountCents: number;
  thresholdCents: number;
  primaryActor: string;
  secondaryActor?: string | null;
}): { ok: true } | { ok: false; error: string; required: boolean } {
  const required = requiresDualApproval(input.amountCents, input.thresholdCents);
  if (!required) return { ok: true };
  const primary = input.primaryActor.trim().toLowerCase();
  const secondary = (input.secondaryActor ?? "").trim().toLowerCase();
  if (!secondary) {
    return {
      ok: false,
      required: true,
      error: `Dual approval required for overrides ≥ ${input.thresholdCents}¢. Enter a second approver.`,
    };
  }
  if (!primary || secondary === primary) {
    return {
      ok: false,
      required: true,
      error: "Second approver must be a different admin than the primary actor.",
    };
  }
  return { ok: true };
}

export function mentorshipEligibilityOk(input: {
  settings: MentorshipEligibility;
  followers: number;
  identityVerified: boolean;
  globalPayoutReady: boolean;
}): { ok: true } | { ok: false; blockers: string[] } {
  if (!input.settings.enabled) {
    return { ok: false, blockers: ["Mentorship is disabled by admin."] };
  }
  const blockers: string[] = [];
  if (input.followers < input.settings.minFollowers) {
    blockers.push(`Need at least ${input.settings.minFollowers} followers.`);
  }
  if (input.settings.requireIdentityVerified && !input.identityVerified) {
    blockers.push("Influencer identity must be verified.");
  }
  if (input.settings.requireGlobalPayoutReady && !input.globalPayoutReady) {
    blockers.push("Global Payout Ready is required.");
  }
  return blockers.length ? { ok: false, blockers } : { ok: true };
}

export async function listCorridorsForAdmin() {
  await ensureCountryActivationCorridors();
  return listCountryActivationCorridors();
}

function cleanPayoutMethods(methods: string[]): PayoutMethod[] {
  return methods
    .map((method) => String(method).trim())
    .filter((method): method is PayoutMethod => (PAYOUT_METHODS as readonly string[]).includes(method));
}

async function assertCollectionRoute(code: string | null, previous: string | null) {
  if (!code || code === previous) return;
  const known = await prisma.integrationProvider.findFirst({
    where: { code, kind: { in: ["payment", "marketplace"] } },
  });
  if (!known) throw new Error("Choose a collection route.");
}

export async function createCorridor(input: {
  countryCode: string;
  actor: string;
  collectionProviderCode?: string | null;
  payoutMethods?: string[];
}) {
  const country = requireCorridorCountry(input.countryCode);
  await ensureCountryActivationCorridors();
  const existing = await prisma.countryActivationCorridor.findUnique({ where: { countryCode: country.code } });
  if (existing) throw new Error(`${country.name} already has a corridor.`);
  const collectionProviderCode = input.collectionProviderCode?.trim() || null;
  await assertCollectionRoute(collectionProviderCode, null);
  const payoutMethods = cleanPayoutMethods(input.payoutMethods ?? []);
  if (payoutMethods.length === 0) throw new Error("Choose a payout method.");
  const after = await prisma.countryActivationCorridor.create({
    data: {
      countryCode: country.code,
      active: true,
      currency: country.currency,
      collectionProviderCode,
      payoutMethodsJson: payoutMethods,
      holdingEnabled: true,
      fxEnabled: country.currency !== "USD",
      notes: "",
    },
  });
  // One step adds a country: its jurisdiction is created with protected payments off and legal review pending.
  await prisma.collaborationJurisdiction.upsert({
    where: { code: country.code },
    update: {},
    create: { code: country.code, label: country.name, currency: country.currency, minorDigits: 2, providerCode: "primary" },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor.slice(0, 120),
      action: "corridor.create",
      objectType: "CountryActivationCorridor",
      objectId: country.code,
      after: after as unknown as object,
    },
  });
  return after;
}

export async function listCorridorGroups() {
  return prisma.corridorCountryGroup.findMany({
    include: { members: { orderBy: { countryCode: "asc" } } },
    orderBy: { name: "asc" },
  });
}

export async function saveCorridorGroup(input: {
  id?: string;
  name: string;
  countryCodes: string[];
  /** Gateway every member uses unless it has its own. Omitted keeps the group's current gateway. */
  gatewayCode?: string;
  actor: string;
}) {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("A group name is required.");
  const countryCodes = [...new Set(input.countryCodes.map((code) => code.trim().toUpperCase()))]
    .filter((code) => /^[A-Z]{2}$/.test(code))
    .sort();
  if (countryCodes.length === 0) throw new Error("Choose at least one country.");
  const gatewayCode = input.gatewayCode === undefined ? undefined : input.gatewayCode.trim().toLowerCase();
  if (gatewayCode) {
    const known = await prisma.integrationProvider.findFirst({ where: { kind: "payment", code: gatewayCode } });
    if (!known) throw new Error("Choose a payment gateway from Providers.");
  }
  // A country added to a group gets its records (currency from the country list) if it has none yet.
  const { ensureCountryRecords, syncGroupGateway } = await import("@/lib/country-gateways");
  for (const code of countryCodes) await ensureCountryRecords(code, input.actor);
  const previous = input.id
    ? await prisma.corridorCountryGroupMember.findMany({ where: { groupId: input.id }, select: { countryCode: true } })
    : [];

  const group = await prisma.$transaction(async (tx) => {
    let row = input.id ? await tx.corridorCountryGroup.findUnique({ where: { id: input.id } }) : null;
    if (input.id && !row) throw new Error("That country group was not found.");
    if (row) {
      row = await tx.corridorCountryGroup.update({ where: { id: row.id }, data: { name, ...(gatewayCode === undefined ? {} : { gatewayCode }) } });
    } else {
      row = await tx.corridorCountryGroup.create({ data: { name, gatewayCode: gatewayCode ?? "" } });
    }
    await tx.corridorCountryGroupMember.deleteMany({
      where: { OR: [{ groupId: row.id }, { countryCode: { in: countryCodes } }] },
    });
    await tx.corridorCountryGroupMember.createMany({
      data: countryCodes.map((countryCode) => ({ groupId: row.id, countryCode })),
    });
    return row;
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor.slice(0, 120),
      action: "corridor.group",
      objectType: "CorridorCountryGroup",
      objectId: group.id,
      after: { name, countryCodes, gatewayCode: group.gatewayCode },
    },
  });
  await syncGroupGateway({
    groupGateway: group.gatewayCode || null,
    members: countryCodes,
    leaving: previous.map((row) => row.countryCode).filter((code) => !countryCodes.includes(code)),
    actor: input.actor,
  });
  return group;
}

export async function deleteCorridorGroup(input: { id: string; actor: string }) {
  const id = input.id.trim();
  if (!id) throw new Error("Choose a country group.");
  const before = await prisma.corridorCountryGroup.findUnique({
    where: { id },
    include: { members: true },
  });
  if (!before) throw new Error("That country group was not found.");
  await prisma.corridorCountryGroup.delete({ where: { id } });
  const { syncGroupGateway } = await import("@/lib/country-gateways");
  await syncGroupGateway({ groupGateway: null, members: [], leaving: before.members.map((member) => member.countryCode), actor: input.actor });
  await prisma.auditLog.create({
    data: {
      actor: input.actor.slice(0, 120),
      action: "corridor.group.delete",
      objectType: "CorridorCountryGroup",
      objectId: id,
      before: { name: before.name, countryCodes: before.members.map((member) => member.countryCode) },
    },
  });
}

export async function setCorridorActive(input: {
  countryCode: string;
  active: boolean;
  actor: string;
}) {
  const code = input.countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) throw new Error("Use a two-letter country code.");
  await ensureCountryActivationCorridors();
  const before = await prisma.countryActivationCorridor.findUnique({ where: { countryCode: code } });
  if (!before) throw new Error(`Corridor ${code} was not found.`);
  const after = await prisma.countryActivationCorridor.update({
    where: { countryCode: code },
    data: { active: input.active },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor.slice(0, 120),
      action: input.active ? "corridor.activate" : "corridor.suspend",
      objectType: "CountryActivationCorridor",
      objectId: code,
      before: before as unknown as object,
      after: after as unknown as object,
    },
  });
  return after;
}

export async function updateCorridor(input: {
  countryCode: string;
  actor: string;
  currency?: string;
  collectionProviderCode?: string | null;
  holdingEnabled?: boolean;
  fxEnabled?: boolean;
  notes?: string;
  payoutMethods?: string[];
}) {
  const code = input.countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) throw new Error("Use a two-letter country code.");
  await ensureCountryActivationCorridors();
  const before = await prisma.countryActivationCorridor.findUnique({ where: { countryCode: code } });
  if (!before) throw new Error(`Corridor ${code} was not found.`);

  const currency = storedCurrencyCode(input.currency ?? before.currency);
  const allowed = new Set(corridorCurrencyOptions(before.currency));
  if (!currency || !allowed.has(currency)) throw new Error("Choose a currency.");

  const methods =
    input.payoutMethods ??
    (Array.isArray(before.payoutMethodsJson) ? (before.payoutMethodsJson as string[]) : []);
  const cleanedMethods = cleanPayoutMethods(methods);
  const collectionProviderCode =
    input.collectionProviderCode === undefined
      ? before.collectionProviderCode
      : input.collectionProviderCode?.trim() || null;
  await assertCollectionRoute(collectionProviderCode, before.collectionProviderCode);

  const after = await prisma.countryActivationCorridor.update({
    where: { countryCode: code },
    data: {
      currency,
      collectionProviderCode,
      holdingEnabled: input.holdingEnabled ?? before.holdingEnabled,
      fxEnabled: input.fxEnabled ?? before.fxEnabled,
      notes: (input.notes ?? before.notes).trim().slice(0, 500),
      payoutMethodsJson: cleanedMethods,
    },
  });
  await prisma.auditLog.create({
    data: {
      actor: input.actor.slice(0, 120),
      action: "corridor.update",
      objectType: "CountryActivationCorridor",
      objectId: code,
      before: before as unknown as object,
      after: after as unknown as object,
    },
  });
  return after;
}

export function accountPurposeCatalog() {
  return ACCOUNT_PURPOSES.map((purpose) => ({
    purpose,
    label: ACCOUNT_PURPOSE_LABELS[purpose],
    hint: ACCOUNT_PURPOSE_HINTS[purpose],
  }));
}

export function payoutMethodOptions() {
  return PAYOUT_METHODS.map((method) => ({
    method,
    label: PAYOUT_METHOD_LABELS[method],
  }));
}
