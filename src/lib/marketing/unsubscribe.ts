import { createHmac, timingSafeEqual } from "crypto";
import { requireAuthSecret } from "@/lib/app-secret";

/** Unsubscribe links carry the email hash and a signature, so they work without signing in. */
export function unsubscribeToken(emailHash: string, secret = requireAuthSecret("account")) {
  const sig = createHmac("sha256", secret).update(`marketing-unsubscribe:${emailHash}`).digest("base64url");
  return `${emailHash}.${sig}`;
}

export function readUnsubscribeToken(token: string, secret = requireAuthSecret("account")): string | null {
  const [emailHash, sig] = token.split(".");
  if (!emailHash || !sig || !/^[a-f0-9]{64}$/.test(emailHash)) return null;
  const expected = unsubscribeToken(emailHash, secret).split(".")[1]!;
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return emailHash;
}
