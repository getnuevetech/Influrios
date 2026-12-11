/**
 * Pure rules for temporary marketing accounts: Card names, the 90-day clock and the reminder series.
 * Nothing here reads the database, so every rule is unit tested.
 */

export const DAY_MS = 86_400_000;

export function addDays(from: Date, days: number) {
  return new Date(from.getTime() + days * DAY_MS);
}

/** Same shape the INFLR.me resolver accepts for a name: 2 to 30 of a-z, 0-9 and single dashes. */
const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])$/;

export function isValidCardName(name: string) {
  return NAME_RE.test(name) && !name.includes("--");
}

/** The first name tried for a handle, such as "Amara.Glow_" → "amara-glow". */
export function cardNameBase(handle: string) {
  const base = handle
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 26)
    .replace(/-+$/g, "");
  return base.length >= 2 ? base : "";
}

/** Names tried in order: the base, then base-2, base-3 and so on. */
export function cardNameCandidates(handle: string, count = 20): string[] {
  const base = cardNameBase(handle);
  if (!base) return [];
  const out = [base];
  for (let n = 2; out.length < count; n += 1) out.push(`${base}-${n}`);
  return out.filter(isValidCardName);
}

export type AccountClock = {
  stage: string;
  startedAt: Date;
  endsAt: Date;
  disabledAt: Date | null;
  deleteAfter: Date;
};

/** What the sweep should do with an account right now. */
export function accountAction(account: AccountClock, now: Date): "none" | "disable" | "delete" {
  if (now.getTime() >= account.deleteAfter.getTime()) return "delete";
  if (account.stage === "temporary" && now.getTime() >= account.endsAt.getTime()) return "disable";
  return "none";
}

/** Fixed when the account starts. A later change in settings applies only to new accounts. */
export function accountClockFor(start: Date, settings: { temporaryDays: number; recoveryDays: number }) {
  const endsAt = addDays(start, settings.temporaryDays);
  return { startedAt: start, endsAt, deleteAfter: addDays(endsAt, settings.recoveryDays) };
}

export function daysLeft(until: Date, now: Date) {
  return Math.max(0, Math.ceil((until.getTime() - now.getTime()) / DAY_MS));
}

export type ReminderKind = "notice" | "nudge" | "expiry" | "recovery";

export type ReminderStep = {
  key: string;
  kind: ReminderKind;
  /** When the email becomes due for this account. */
  dueAt: (clock: AccountClock) => Date | null;
  /** Only while the account is in this stage. */
  stage: "temporary" | "disabled";
};

/**
 * The reminder series. Day numbers follow a 90-day window with 30 days of recovery; with other lengths
 * the late emails keep their distance from the end date.
 */
export const REMINDER_SERIES: ReminderStep[] = [
  { key: "saved", kind: "notice", stage: "temporary", dueAt: (c) => c.startedAt },
  { key: "share", kind: "nudge", stage: "temporary", dueAt: (c) => addDays(c.startedAt, 3) },
  { key: "benefits", kind: "nudge", stage: "temporary", dueAt: (c) => addDays(c.startedAt, 10) },
  { key: "left_60", kind: "nudge", stage: "temporary", dueAt: (c) => addDays(c.endsAt, -60) },
  { key: "left_30", kind: "nudge", stage: "temporary", dueAt: (c) => addDays(c.endsAt, -30) },
  { key: "left_14", kind: "expiry", stage: "temporary", dueAt: (c) => addDays(c.endsAt, -14) },
  { key: "left_2", kind: "expiry", stage: "temporary", dueAt: (c) => addDays(c.endsAt, -2) },
  { key: "offline", kind: "recovery", stage: "disabled", dueAt: (c) => c.disabledAt },
  { key: "last_chance", kind: "recovery", stage: "disabled", dueAt: (c) => addDays(c.deleteAfter, -3) },
];

/**
 * The one email to send now, or null. At most one email a day: when several are due, only the latest
 * one in the series is sent and the earlier ones are skipped. Steps due before the account started (for
 * example "60 days left" on a short window) are skipped, never sent late.
 */
export function dueReminder(
  clock: AccountClock,
  input: { sentKeys: ReadonlySet<string>; lastSentAt: Date | null; now: Date },
): { send: ReminderStep | null; skip: ReminderStep[] } {
  const stage = clock.stage === "disabled" ? "disabled" : "temporary";
  const due = REMINDER_SERIES.filter((step) => {
    if (step.stage !== stage || input.sentKeys.has(step.key)) return false;
    const at = step.dueAt(clock);
    if (!at || at.getTime() > input.now.getTime()) return false;
    return at.getTime() >= clock.startedAt.getTime();
  });
  if (!due.length) return { send: null, skip: [] };
  if (input.lastSentAt && input.now.getTime() - input.lastSentAt.getTime() < DAY_MS) return { send: null, skip: [] };
  const send = due[due.length - 1]!;
  return { send, skip: due.slice(0, -1) };
}

/** A signup nudge respects the person's opt-out; expiry and recovery notices are service messages. */
export function reminderAllowed(step: ReminderStep, input: { optedOut: boolean; paused: boolean }) {
  if (input.paused) return false;
  if (step.kind === "nudge") return !input.optedOut;
  return true;
}
