/**
 * Session and provider-secret key.
 * Production refuses to sign or encrypt when AUTH_SECRET and ADMIN_SESSION_SECRET are both unset.
 */

import { createHmac } from "crypto";

const DEV_ADMIN = "influrios-dev-admin-secret-change-me";
const DEV_ACCOUNT = "influrios-account-demo";

type SecretEnv = {
  NODE_ENV?: string;
  AUTH_SECRET?: string;
  ADMIN_SESSION_SECRET?: string;
  [key: string]: string | undefined;
};

export function authSecretConfigured(env: SecretEnv = process.env): boolean {
  return Boolean(env.AUTH_SECRET?.trim() || env.ADMIN_SESSION_SECRET?.trim());
}

export function requireAuthSecret(purpose: "admin" | "account" | "provider", env: SecretEnv = process.env): string {
  const configured = env.AUTH_SECRET?.trim() || env.ADMIN_SESSION_SECRET?.trim();
  if (configured) return configured;
  if (env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET is required in production.");
  }
  return purpose === "account" ? DEV_ACCOUNT : DEV_ADMIN;
}

/**
 * Each kind of signed token gets its own key, derived from the app secret, so a token made for one purpose
 * (an admin 2FA step, a setup link, a member session) can never be accepted as another. The Edge
 * middleware derives the admin-session key the same way (admin-session-edge.ts).
 */
export type KeyPurpose =
  | "admin-session"
  | "admin-mfa"
  | "admin-setup"
  | "account-session"
  | "creator-session"
  | "agency-context"
  | "member-step-up";

export function purposeKeyFrom(secret: string, purpose: KeyPurpose): string {
  return createHmac("sha256", secret).update(`influrios-key:${purpose}`).digest("hex");
}

export function requirePurposeKey(purpose: KeyPurpose, env: SecretEnv = process.env): string {
  const base = requireAuthSecret(purpose.startsWith("admin") ? "admin" : "account", env);
  return purposeKeyFrom(base, purpose);
}
