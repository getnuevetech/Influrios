import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readMultiDeviceMode } from "./session-policy";

const read = (path: string) => readFileSync(path, "utf8");

describe("one device at a time", () => {
  it("denies several devices until an admin allows them", () => {
    assert.equal(readMultiDeviceMode(null), "deny");
    assert.equal(readMultiDeviceMode({ mode: "bogus" }), "deny");
    assert.equal(readMultiDeviceMode({ mode: "deny" }), "deny");
    assert.equal(readMultiDeviceMode({ mode: "allow" }), "allow");
  });

  it("every member sign-in starts its session as a new sign-in", () => {
    const src = read("src/lib/accounts.ts");
    const plain = src.match(/await setAccountSession\([^)]*\)/g) ?? [];
    const fresh = src.match(/await setAccountSession\([^,)]+, \{ newSignIn: true \}\)/g) ?? [];
    // Password login, email verify and claim sign-in are new sign-ins; set-password and reset already bump the version.
    assert.equal(fresh.length, 3);
    assert.equal(plain.length, 5);
    assert.match(src, /newSignIn && \(await oneDeviceAtATime\(\)\)[\s\S]{0,200}sessionVersion: \{ increment: 1 \}/);
  });

  it("both admin sign-in paths go through startAdminSession, which ends other sessions first", () => {
    assert.match(read("src/app/admin/actions-auth.ts"), /startAdminSession\(result\.session\.userId/);
    assert.doesNotMatch(read("src/app/admin/actions-auth.ts"), /jar\.set\(ADMIN_COOKIE, result\.token/);
    assert.match(read("src/app/admin/mfa-actions.ts"), /startAdminSession\(challenge\.userId, challenge\.permissionVersion\)/);
    const auth = read("src/lib/admin-auth.ts");
    const start = auth.slice(auth.indexOf("export async function startAdminSession"));
    assert.ok(start.indexOf("endAdminSessions(userId)") > start.indexOf("oneDeviceAtATime()"));
  });

  it("open pages watch the session and the switch is admin-only and audited", () => {
    assert.match(read("src/app/layout.tsx"), /<MemberSessionWatch \/>/);
    assert.match(read("src/app/admin/layout.tsx"), /<SessionWatch kind="admin"/);
    assert.match(read("src/app/api/session/alive/route.ts"), /status: live \? 200 : 401/);
    assert.match(read("src/app/admin/mfa-actions.ts"), /actionSaveMultiDeviceMode[\s\S]{0,120}requireAdminAction\("access\.security"\)[\s\S]{0,300}auth\.multi_device_mode/);
  });
});
