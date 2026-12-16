import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { encodeSession, signAdminPayload, type AdminSession } from "./admin-auth";
import { purposeKeyFrom } from "./app-secret";
import {
  adminSessionCookieLooksValid,
  edgeAdminSessionKey,
  edgeAdminSessionSecret,
} from "./admin-session-edge";

function nodeSign(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

describe("admin session edge cookie verify", () => {
  it("resolves the same secret fallback as Node admin signing in non-production", () => {
    assert.equal(
      edgeAdminSessionSecret({ NODE_ENV: "test" }),
      "influrios-dev-admin-secret-change-me",
    );
    assert.equal(
      edgeAdminSessionSecret({ NODE_ENV: "production", AUTH_SECRET: "live-secret" }),
      "live-secret",
    );
    assert.equal(edgeAdminSessionSecret({ NODE_ENV: "production" }), null);
  });

  it("accepts cookies signed by Node encodeSession and rejects junk", async () => {
    const secret = "edge-hmac-test-secret";
    const prevAuth = process.env.AUTH_SECRET;
    const prevAdmin = process.env.ADMIN_SESSION_SECRET;
    process.env.AUTH_SECRET = secret;
    process.env.ADMIN_SESSION_SECRET = "";
    try {
      const session: AdminSession = {
        userId: "user_super",
        email: "admin@example.com",
        name: "Super",
        roleId: "role_super",
        roleName: "Super Admin",
        permissions: ["banners.view"],
        permissionVersion: 1,
        exp: Date.now() + 60_000,
      };
      const token = encodeSession(session);
      const key = await edgeAdminSessionKey({ NODE_ENV: "test", AUTH_SECRET: secret });
      assert.equal(key, purposeKeyFrom(secret, "admin-session"), "Edge and Node derive the same admin-session key");
      assert.equal(await adminSessionCookieLooksValid(token, key), true);
      assert.equal(await adminSessionCookieLooksValid(token, secret), false, "the raw app secret no longer signs sessions");
      assert.equal(await adminSessionCookieLooksValid(token, "wrong-secret"), false);
      assert.equal(await adminSessionCookieLooksValid("not-a-token", key), false);
      assert.equal(await adminSessionCookieLooksValid("", key), false);

      const [payload] = token.split(".");
      const bad = `${payload}.${nodeSign(payload!, "other")}`;
      assert.equal(await adminSessionCookieLooksValid(bad, key), false);

      const expired: AdminSession = { ...session, exp: Date.now() - 1_000 };
      assert.equal(await adminSessionCookieLooksValid(encodeSession(expired), key), false);

      // A 2FA sign-in step carries userId and exp but is signed with its own key and has no session typ.
      const step = Buffer.from(JSON.stringify({ purpose: "admin-mfa", userId: "user_super", permissionVersion: 1, exp: Date.now() + 60_000 })).toString("base64url");
      assert.equal(await adminSessionCookieLooksValid(`${step}.${signAdminPayload(step)}`, key), false);
      assert.equal(await adminSessionCookieLooksValid(`${step}.${nodeSign(step, key!)}`, key), false, "no session typ");
    } finally {
      if (prevAuth === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prevAuth;
      if (prevAdmin === undefined) delete process.env.ADMIN_SESSION_SECRET;
      else process.env.ADMIN_SESSION_SECRET = prevAdmin;
    }
  });
});
