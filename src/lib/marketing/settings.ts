import { prisma } from "@/lib/db";

/** Retention and AI limits for the marketing pages. Admins edit them in Marketing → Settings. */
export type IntakeSettingsValues = {
  guestDraftDays: number;
  temporaryDays: number;
  recoveryDays: number;
  aiTimeoutMs: number;
  aiMaxTokens: number;
  aiDailyRuns: number;
};

export const INTAKE_SETTINGS_DEFAULTS: IntakeSettingsValues = {
  guestDraftDays: 7,
  temporaryDays: 90,
  recoveryDays: 30,
  aiTimeoutMs: 12000,
  aiMaxTokens: 1500,
  aiDailyRuns: 500,
};

/** Safe ranges. A value outside its range is refused, never clamped silently. */
export const INTAKE_SETTINGS_LIMITS: Record<keyof IntakeSettingsValues, { min: number; max: number; label: string }> = {
  guestDraftDays: { min: 1, max: 30, label: "Unsaved Card drafts (days)" },
  temporaryDays: { min: 30, max: 365, label: "Temporary account (days)" },
  recoveryDays: { min: 7, max: 90, label: "Recovery after expiry (days)" },
  aiTimeoutMs: { min: 2000, max: 30000, label: "AI timeout (milliseconds)" },
  aiMaxTokens: { min: 300, max: 4000, label: "AI output tokens" },
  aiDailyRuns: { min: 0, max: 100000, label: "AI runs per day (0 turns AI off)" },
};

export const INTAKE_SETTING_KEYS = Object.keys(INTAKE_SETTINGS_LIMITS) as (keyof IntakeSettingsValues)[];

/** Reads a submitted form into settings, or returns the problems. */
export function parseIntakeSettings(
  raw: Partial<Record<keyof IntakeSettingsValues, unknown>>,
): { ok: true; values: IntakeSettingsValues } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const values = { ...INTAKE_SETTINGS_DEFAULTS };
  for (const key of INTAKE_SETTING_KEYS) {
    const limit = INTAKE_SETTINGS_LIMITS[key];
    const text = String(raw[key] ?? "").trim();
    const value = Number(text);
    if (!text || !Number.isInteger(value)) {
      problems.push(`${limit.label} must be a whole number.`);
      continue;
    }
    if (value < limit.min || value > limit.max) {
      problems.push(`${limit.label} must be between ${limit.min} and ${limit.max}.`);
      continue;
    }
    values[key] = value;
  }
  return problems.length ? { ok: false, problems } : { ok: true, values };
}

function pick(row: Partial<IntakeSettingsValues> | null | undefined): IntakeSettingsValues {
  const values = { ...INTAKE_SETTINGS_DEFAULTS };
  if (!row) return values;
  for (const key of INTAKE_SETTING_KEYS) {
    const value = row[key];
    const limit = INTAKE_SETTINGS_LIMITS[key];
    if (typeof value === "number" && Number.isInteger(value) && value >= limit.min && value <= limit.max) {
      values[key] = value;
    }
  }
  return values;
}

/** On/off and reminder choices that sit beside the numbers. */
export type IntakeSwitches = {
  cardIntakeEnabled: boolean;
  /** Demo profiles appear in "Possible collaborations" only when on. */
  demoAccountsEnabled: boolean;
  /** The influencer collaboration page (/collab-ideas). */
  influencerIntakeEnabled: boolean;
  /** The business campaign brief page (/campaign-brief). */
  businessIntakeEnabled: boolean;
  globalIntakeEnabled: boolean;
  socialConnectEnabled: boolean;
  cardAiIdeasEnabled: boolean;
  /** "Request introductions" on saved briefs, reviewed in Marketing admin. */
  businessReviewEnabled: boolean;
  remindersPaused: boolean;
  /** An existing discount code shown in signup reminders. Blank shows none. */
  reminderOfferCode: string;
};

export const INTAKE_SWITCH_DEFAULTS: IntakeSwitches = {
  cardIntakeEnabled: false,
  demoAccountsEnabled: false,
  influencerIntakeEnabled: false,
  businessIntakeEnabled: false,
  globalIntakeEnabled: false,
  socialConnectEnabled: false,
  cardAiIdeasEnabled: false,
  businessReviewEnabled: false,
  remindersPaused: false,
  reminderOfferCode: "",
};

/** Offer codes are shown, never applied here: letters, digits, dash and underscore only. */
export function parseOfferCode(raw: unknown): { ok: true; code: string } | { ok: false; problem: string } {
  const code = String(raw ?? "").trim().toUpperCase();
  if (!code) return { ok: true, code: "" };
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) return { ok: false, problem: "The offer code may use letters, digits, dash and underscore (3 to 40)." };
  return { ok: true, code };
}

export type IntakeSettingsView = IntakeSettingsValues & IntakeSwitches & { updatedAt: Date | null; updatedBy: string };

export async function getIntakeSettings(): Promise<IntakeSettingsView> {
  const row = await prisma.intakeSettings.findUnique({ where: { id: "default" } }).catch(() => null);
  return {
    ...pick(row),
    cardIntakeEnabled: row?.cardIntakeEnabled ?? INTAKE_SWITCH_DEFAULTS.cardIntakeEnabled,
    demoAccountsEnabled: row?.demoAccountsEnabled ?? INTAKE_SWITCH_DEFAULTS.demoAccountsEnabled,
    influencerIntakeEnabled: row?.influencerIntakeEnabled ?? INTAKE_SWITCH_DEFAULTS.influencerIntakeEnabled,
    businessIntakeEnabled: row?.businessIntakeEnabled ?? INTAKE_SWITCH_DEFAULTS.businessIntakeEnabled,
    globalIntakeEnabled: row?.globalIntakeEnabled ?? INTAKE_SWITCH_DEFAULTS.globalIntakeEnabled,
    socialConnectEnabled: row?.socialConnectEnabled ?? INTAKE_SWITCH_DEFAULTS.socialConnectEnabled,
    cardAiIdeasEnabled: row?.cardAiIdeasEnabled ?? INTAKE_SWITCH_DEFAULTS.cardAiIdeasEnabled,
    businessReviewEnabled: row?.businessReviewEnabled ?? INTAKE_SWITCH_DEFAULTS.businessReviewEnabled,
    remindersPaused: row?.remindersPaused ?? INTAKE_SWITCH_DEFAULTS.remindersPaused,
    reminderOfferCode: row?.reminderOfferCode ?? INTAKE_SWITCH_DEFAULTS.reminderOfferCode,
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedBy ?? "",
  };
}

/**
 * Saves settings and writes the old and new values to the audit log. Running temporary accounts keep the
 * end date they were given: a new length applies to accounts that start after the change.
 */
export async function saveIntakeSettings(values: IntakeSettingsValues & IntakeSwitches, actor: string) {
  const before = await getIntakeSettings();
  const data = {
    guestDraftDays: values.guestDraftDays,
    temporaryDays: values.temporaryDays,
    recoveryDays: values.recoveryDays,
    aiTimeoutMs: values.aiTimeoutMs,
    aiMaxTokens: values.aiMaxTokens,
    aiDailyRuns: values.aiDailyRuns,
    cardIntakeEnabled: values.cardIntakeEnabled,
    demoAccountsEnabled: values.demoAccountsEnabled,
    influencerIntakeEnabled: values.influencerIntakeEnabled,
    businessIntakeEnabled: values.businessIntakeEnabled,
    globalIntakeEnabled: values.globalIntakeEnabled,
    socialConnectEnabled: values.socialConnectEnabled,
    cardAiIdeasEnabled: values.cardAiIdeasEnabled,
    businessReviewEnabled: values.businessReviewEnabled,
    remindersPaused: values.remindersPaused,
    reminderOfferCode: values.reminderOfferCode,
  };
  const saved = await prisma.intakeSettings.upsert({
    where: { id: "default" },
    create: { id: "default", ...data, updatedBy: actor },
    update: { ...data, updatedBy: actor },
  });
  const keys = [...INTAKE_SETTING_KEYS, "cardIntakeEnabled", "demoAccountsEnabled", "influencerIntakeEnabled", "businessIntakeEnabled", "globalIntakeEnabled", "socialConnectEnabled", "cardAiIdeasEnabled", "businessReviewEnabled", "remindersPaused", "reminderOfferCode"] as const;
  const changed = keys.filter((key) => before[key] !== values[key]);
  if (changed.length) {
    await prisma.auditLog.create({
      data: {
        actor,
        action: "marketing_settings_updated",
        objectType: "IntakeSettings",
        objectId: "default",
        before: Object.fromEntries(changed.map((key) => [key, before[key]])),
        after: Object.fromEntries(changed.map((key) => [key, values[key]])),
      },
    });
  }
  return { saved, changed };
}
