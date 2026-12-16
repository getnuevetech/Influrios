import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { sessionVersionMatches } from "./accounts";

const read = (path: string) => readFileSync(path, "utf8");
const slice = (source: string, from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));

describe("sessions can be ended (security review M1, M2, M3, L2)", () => {
  it("a session lives only while its version matches the account", () => {
    assert.equal(sessionVersionMatches(0, 0), true);
    assert.equal(sessionVersionMatches(undefined, 0), true, "sessions from before versions stay signed in");
    assert.equal(sessionVersionMatches(undefined, 1), false);
    assert.equal(sessionVersionMatches(2, 3), false);
    assert.equal(sessionVersionMatches("3", 3), false);
  });

  it("password change, reset, suspension and sign-out-everywhere bump the version", () => {
    const accounts = read("src/lib/accounts.ts");
    assert.match(slice(accounts, "export async function setAccountPassword", "export async function signOutEverywhere"), /sessionVersion: \{ increment: 1 \}/);
    assert.match(slice(accounts, "export async function resetPassword", "async function attachOnboarding"), /sessionVersion: \{ increment: 1 \}/);
    assert.match(slice(accounts, "export async function signOutEverywhere", "async function closeOpenResets"), /sessionVersion: \{ increment: 1 \}/);
    assert.match(slice(accounts, "export async function getAccountSession", "\n}\n"), /sessionVersionMatches\(parsed\.v, user\.sessionVersion\)/);
    const admin = read("src/app/admin/accounts/actions.ts");
    assert.equal((admin.match(/sessionVersion: \{ increment: 1 \}/g) ?? []).length, 2);
  });

  it("password change and reset close other reset links and email the member", () => {
    const accounts = read("src/lib/accounts.ts");
    for (const name of ["export async function setAccountPassword", "export async function resetPassword"]) {
      const body = slice(accounts, name, "\n}\n");
      assert.match(body, /closeOpenResets\(/);
      assert.match(body, /notifyPasswordChanged\(/);
    }
    assert.match(read("src/lib/email-live.ts"), /templateId: "account\.password_changed"/);
  });

  it("the first-password form cannot replace an existing password", () => {
    const actions = read("src/app/account/actions.ts");
    const setPassword = slice(actions, "export async function actionSetPassword", "export async function actionLogout");
    assert.match(setPassword, /if \(session\.hasPassword\) redirect\("\/account\?tab=security"\)/);
    const replace = slice(actions, "export async function actionReplacePassword", "\n}\n");
    assert.match(replace, /lockoutMessage\("account-login"/);
  });

  it("admin sign-out ends the session on the server", () => {
    const auth = read("src/app/admin/actions-auth.ts");
    assert.match(slice(auth, "export async function actionAdminLogout", "\n}\n"), /endAdminSessions\(session\.userId\)/);
  });
});
