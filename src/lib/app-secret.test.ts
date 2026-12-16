import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { authSecretConfigured, purposeKeyFrom, requireAuthSecret, type KeyPurpose } from "./app-secret";
import { decodeSession, issueAdminSetupToken } from "./admin-auth";

describe("app secret", () => {
  it("reports whether a signing secret is configured", () => {
    assert.equal(authSecretConfigured({}), false);
    assert.equal(authSecretConfigured({ AUTH_SECRET: "  " }), false);
    assert.equal(authSecretConfigured({ AUTH_SECRET: "live-secret" }), true);
    assert.equal(authSecretConfigured({ ADMIN_SESSION_SECRET: "admin" }), true);
  });

  it("uses the development fallback outside production", () => {
    const secret = requireAuthSecret("account", { NODE_ENV: "test" });
    assert.equal(secret, "influrios-account-demo");
    assert.equal(requireAuthSecret("provider", { NODE_ENV: "development" }), "influrios-dev-admin-secret-change-me");
  });

  it("prefers AUTH_SECRET over the fallback", () => {
    assert.equal(
      requireAuthSecret("admin", { NODE_ENV: "production", AUTH_SECRET: "from-env" }),
      "from-env",
    );
  });

  it("throws in production when no secret is set", () => {
    assert.throws(
      () => requireAuthSecret("admin", { NODE_ENV: "production" }),
      /AUTH_SECRET is required/,
    );
    assert.throws(
      () => requireAuthSecret("account", { NODE_ENV: "production", AUTH_SECRET: "  " }),
      /AUTH_SECRET is required/,
    );
  });

  it("gives every kind of signed token its own key (security review L1)", () => {
    const purposes: KeyPurpose[] = ["admin-session", "admin-mfa", "admin-setup", "account-session", "creator-session", "agency-context"];
    const keys = purposes.map((purpose) => purposeKeyFrom("live-secret", purpose));
    assert.equal(new Set(keys).size, purposes.length);
    assert.equal(keys.includes("live-secret"), false);
    assert.equal(purposeKeyFrom("live-secret", "admin-session"), purposeKeyFrom("live-secret", "admin-session"));
  });

  it("an admin setup link is never accepted as an admin session", () => {
    assert.equal(decodeSession(issueAdminSetupToken("user_1", 1)), null);
  });
});
