/**
 * Per-visitor request limits applied in the middleware (Edge-safe: no Node APIs).
 *
 * Form posts (server actions) and API calls are counted per visitor address in a fixed one-minute window.
 * Provider webhooks and the cron endpoint are never limited here: they authenticate with signatures or a
 * secret, and a provider may retry in bursts. Counts live in memory, which fits the single web container.
 */

export const RATE_WINDOW_MS = 60_000;
/** Form posts per visitor per minute, across every page. */
export const POSTS_PER_MINUTE = 60;
/** API requests per visitor per minute (beacons, image progress, QR codes). */
export const API_PER_MINUTE = 240;

const UNLIMITED_PREFIXES = [
  "/api/billing/webhook",
  "/api/marketplace/webhook",
  "/api/signing/webhook",
  "/api/social/meta/webhook",
  "/api/cron/",
  "/api/health",
  "/api/wallet/apple/v1/",
];

export type RateBucketKind = "post" | "api";

/** Which bucket a request counts toward, or null when it is not limited. */
export function rateBucketFor(method: string, pathname: string): RateBucketKind | null {
  if (UNLIMITED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix))) return null;
  if (pathname.startsWith("/api/")) return "api";
  if (method.toUpperCase() === "POST") return "post";
  return null;
}

type Window = { start: number; count: number };

export class RequestRateLimiter {
  private windows = new Map<string, Window>();

  constructor(private readonly limits: Record<RateBucketKind, number> = { post: POSTS_PER_MINUTE, api: API_PER_MINUTE }) {}

  /** Counts the request; false when the visitor is over the limit for this window. */
  allow(kind: RateBucketKind, visitor: string, now = Date.now()): boolean {
    if (this.windows.size > 20_000) this.prune(now);
    const key = `${kind}:${visitor || "unknown"}`;
    const current = this.windows.get(key);
    if (!current || now - current.start >= RATE_WINDOW_MS) {
      this.windows.set(key, { start: now, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= this.limits[kind];
  }

  private prune(now: number) {
    for (const [key, window] of this.windows) {
      if (now - window.start >= RATE_WINDOW_MS) this.windows.delete(key);
    }
  }
}

/**
 * The visitor address nginx sets from the connection (X-Real-IP), else the last X-Forwarded-For entry.
 * Null for a request that did not come through the proxy at all (health checks and scripts on the server
 * itself, CI journeys): those are not counted.
 */
export function visitorAddress(headers: Pick<Headers, "get">): string | null {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 120);
  const last = headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean).pop();
  return last ? last.slice(0, 120) : null;
}
