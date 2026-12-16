import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { POSTS_PER_MINUTE, RATE_WINDOW_MS, RequestRateLimiter, rateBucketFor, visitorAddress } from "./request-rate-limit";

const read = (path: string) => readFileSync(path, "utf8");

describe("browser and server hardening (security review M5, M6, L4, L5)", () => {
  it("limits form posts and API calls but never webhooks or cron", () => {
    assert.equal(rateBucketFor("POST", "/login"), "post");
    assert.equal(rateBucketFor("GET", "/login"), null);
    assert.equal(rateBucketFor("GET", "/api/campaign-ai-image/a1"), "api");
    assert.equal(rateBucketFor("POST", "/api/billing/webhook"), null);
    assert.equal(rateBucketFor("POST", "/api/marketplace/webhook"), null);
    assert.equal(rateBucketFor("POST", "/api/social/meta/webhook"), null);
    assert.equal(rateBucketFor("GET", "/api/cron/sweeps"), null);
  });

  it("refuses a visitor over the limit until the window turns", () => {
    const limiter = new RequestRateLimiter({ post: 3, api: 10 });
    const now = 1_000_000;
    for (let i = 0; i < 3; i++) assert.equal(limiter.allow("post", "1.2.3.4", now), true);
    assert.equal(limiter.allow("post", "1.2.3.4", now), false);
    assert.equal(limiter.allow("post", "5.6.7.8", now), true, "other visitors are not affected");
    assert.equal(limiter.allow("api", "1.2.3.4", now), true, "buckets are separate");
    assert.equal(limiter.allow("post", "1.2.3.4", now + RATE_WINDOW_MS), true);
    assert.ok(POSTS_PER_MINUTE >= 30, "a person filling forms never meets the limit");
  });

  it("uses the address nginx sets, not one the visitor claims", () => {
    assert.equal(visitorAddress(new Headers({ "x-real-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1, 9.9.9.9" })), "9.9.9.9");
    assert.equal(visitorAddress(new Headers({ "x-forwarded-for": "1.1.1.1, 8.8.8.8" })), "8.8.8.8");
    assert.equal(visitorAddress(new Headers()), null, "requests from the server itself are not counted");
  });

  it("runs the limiter in the middleware before any page or action", () => {
    const middleware = read("src/middleware.ts");
    assert.ok(middleware.indexOf("rateLimiter.allow") < middleware.indexOf("isShortLinkHost(host)"));
    assert.match(middleware, /status: 429/);
  });

  it("enforces the content security policy instead of only reporting", () => {
    const config = read("next.config.ts");
    assert.equal(config.includes("Content-Security-Policy-Report-Only"), false);
    assert.match(config, /"object-src 'none'"/);
    assert.match(config, /"frame-src 'self' https:\/\/js\.stripe\.com/);
  });

  it("downloads document deliverables instead of opening them on the site", () => {
    const route = read("src/app/api/deliverables/[fileId]/route.ts");
    assert.match(route, /const inline = file\.kind === "media";/);
  });

  it("warns at startup when database or search keys are the defaults", () => {
    const entry = read("deploy/docker/entrypoint.sh");
    assert.match(entry, /WARNING: POSTGRES_PASSWORD/);
    assert.match(entry, /WARNING: MEILI_API_KEY/);
  });
});
