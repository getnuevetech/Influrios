/**
 * Primary and secondary AI for one function. No database: the runtime and the admin page use these rules.
 *
 * - The primary answers first. When it fails (error, timeout, empty or off-format answer, or an answer that
 *   fails the function's own check), the secondary takes over and the person never sees the weak answer.
 * - "Try another version" goes to the secondary; with no secondary, the primary answers again.
 * - A primary that keeps failing is skipped for a while, so people do not wait on it.
 */

export type AiRole = "primary" | "secondary";
export type AiOutcome = "ok" | "error" | "timeout" | "invalid";

export const AI_CAPABILITIES = ["text", "vision", "image"] as const;
export type AiCapability = (typeof AI_CAPABILITIES)[number];

export const AI_CAPABILITY_LABELS: Record<AiCapability, string> = {
  text: "Writes text",
  vision: "Reads images",
  image: "Makes images",
};

/** Stored as a comma list on the provider. A provider saved before this rule writes text only. */
export function parseAiCapabilities(value: unknown): AiCapability[] {
  const raw = typeof value === "string" ? value : "";
  const picked = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part): part is AiCapability => (AI_CAPABILITIES as readonly string[]).includes(part));
  return picked.length ? [...new Set(picked)] : ["text"];
}

export function aiCapabilitiesText(list: readonly string[]): string {
  return parseAiCapabilities(list.join(",")).join(",");
}

/** The order in which the two AIs are asked. */
export function attemptOrder(input: {
  hasPrimary: boolean;
  hasSecondary: boolean;
  /** The person asked for another version. */
  secondOption?: boolean;
  /** The primary failed too often lately; skip it while it cools down. */
  skipPrimary?: boolean;
}): AiRole[] {
  const { hasPrimary, hasSecondary } = input;
  if (input.secondOption) {
    if (hasSecondary) return hasPrimary ? ["secondary", "primary"] : ["secondary"];
    return hasPrimary ? ["primary"] : [];
  }
  if (input.skipPrimary && hasSecondary) return hasPrimary ? ["secondary", "primary"] : ["secondary"];
  const order: AiRole[] = [];
  if (hasPrimary) order.push("primary");
  if (hasSecondary) order.push("secondary");
  return order;
}

export type AiTakeoverSettings = {
  /** Failures in the window that make the primary skipped. 0 turns skipping off. */
  failures: number;
  windowMinutes: number;
  cooldownMinutes: number;
};

export const AI_TAKEOVER_DEFAULTS: AiTakeoverSettings = { failures: 5, windowMinutes: 10, cooldownMinutes: 15 };

export const AI_TAKEOVER_SETTING_KEY = "ai.takeover";

function wholeNumber(value: unknown, fallback: number, min: number, max: number) {
  const text = typeof value === "number" ? "" : String(value ?? "").trim();
  if (typeof value !== "number" && !text) return fallback;
  const n = typeof value === "number" ? value : Number(text);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function parseTakeoverSettings(value: unknown): AiTakeoverSettings {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    failures: wholeNumber(raw.failures, AI_TAKEOVER_DEFAULTS.failures, 0, 100),
    windowMinutes: wholeNumber(raw.windowMinutes, AI_TAKEOVER_DEFAULTS.windowMinutes, 1, 1440),
    cooldownMinutes: wholeNumber(raw.cooldownMinutes, AI_TAKEOVER_DEFAULTS.cooldownMinutes, 1, 1440),
  };
}

/**
 * Skip the primary when it failed `failures` times within the window and its latest failure is still inside
 * the cool-down. After the cool-down the primary is tried again.
 */
export function shouldSkipPrimary(input: {
  settings: AiTakeoverSettings;
  recentFailures: number;
  lastFailureAt: Date | null;
  now?: Date;
}): boolean {
  const { settings } = input;
  if (settings.failures < 1 || input.recentFailures < settings.failures || !input.lastFailureAt) return false;
  const now = input.now ?? new Date();
  return now.getTime() - input.lastFailureAt.getTime() < settings.cooldownMinutes * 60_000;
}

export function outcomeForError(error: unknown): { outcome: AiOutcome; reason: string } {
  const message = error instanceof Error ? error.message : String(error ?? "AI provider call failed");
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError" || /timed? ?out|aborted/i.test(message)) {
    return { outcome: "timeout", reason: "The AI took too long to answer." };
  }
  return { outcome: "error", reason: message.slice(0, 300) || "AI provider call failed" };
}

/** Timeout and answer length an admin may set on a function. */
export function cleanRouteLimits(input: { timeoutSeconds?: unknown; maxTokens?: unknown }) {
  return {
    timeoutMs: wholeNumber(input.timeoutSeconds, 8, 2, 120) * 1000,
    maxTokens: wholeNumber(input.maxTokens, 400, 50, 8000),
  };
}

export type AiCallRow = {
  providerId: string;
  providerCode: string;
  role: string;
  outcome: string;
  takeover: boolean;
  latencyMs: number;
};

export type AiProviderStats = {
  providerId: string;
  providerCode: string;
  calls: number;
  ok: number;
  successRate: number;
  /** Times this provider answered after the primary failed. */
  takeovers: number;
  /** Times this provider failed as primary, so the secondary was asked. */
  primaryFailures: number;
  averageMs: number;
};

/** Per-provider totals for the admin page. Connection tests are left out. */
export function summarizeAiCalls(rows: AiCallRow[]): AiProviderStats[] {
  const byProvider = new Map<string, AiProviderStats & { totalMs: number }>();
  for (const row of rows) {
    if (row.role === "test") continue;
    const key = row.providerId || row.providerCode;
    const entry = byProvider.get(key) ?? {
      providerId: row.providerId,
      providerCode: row.providerCode,
      calls: 0,
      ok: 0,
      successRate: 0,
      takeovers: 0,
      primaryFailures: 0,
      averageMs: 0,
      totalMs: 0,
    };
    entry.calls += 1;
    entry.totalMs += Math.max(0, row.latencyMs);
    if (row.outcome === "ok") entry.ok += 1;
    if (row.outcome === "ok" && row.takeover) entry.takeovers += 1;
    if (row.role === "primary" && row.outcome !== "ok") entry.primaryFailures += 1;
    byProvider.set(key, entry);
  }
  return [...byProvider.values()]
    .map(({ totalMs, ...entry }) => ({
      ...entry,
      successRate: entry.calls ? Math.round((entry.ok / entry.calls) * 100) : 0,
      averageMs: entry.calls ? Math.round(totalMs / entry.calls) : 0,
    }))
    .sort((a, b) => b.calls - a.calls || a.providerCode.localeCompare(b.providerCode));
}
