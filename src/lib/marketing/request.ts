/**
 * Request helpers for the marketing pages: the guest browser key, the marketing sign-in cookie and the
 * signed unsubscribe link. The marketing cookie never signs anyone in to the member account area.
 */
import { cookies, headers } from "next/headers";
import { cookieIsSecure } from "@/lib/admin-auth";
import { clientIpFrom } from "@/lib/client-ip";
import { accountForSessionToken, hashGuestKey, hashIp, MARKETING_SESSION_COOKIE } from "@/lib/marketing/store";

const RETURN_EMAIL_COOKIE = "influrios_marketing_return";

export async function guestKeyHash() {
  const headerStore = await headers();
  const jar = await cookies();
  const raw = headerStore.get("x-influrios-guest") || jar.get("influrios_guest")?.value || "";
  return hashGuestKey(raw);
}

export async function requestIpHash() {
  return hashIp(clientIpFrom(await headers()));
}

async function secure() {
  return cookieIsSecure((await headers()).get("x-forwarded-proto"));
}

export async function setMarketingSession(token: string, expiresAt: Date) {
  const jar = await cookies();
  jar.set(MARKETING_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: await secure(),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function marketingSessionToken() {
  return (await cookies()).get(MARKETING_SESSION_COOKIE)?.value ?? null;
}

export async function clearMarketingSession() {
  (await cookies()).delete(MARKETING_SESSION_COOKIE);
}

export async function currentMarketingAccount() {
  return accountForSessionToken(await marketingSessionToken()).catch(() => null);
}

/** The email typed on the return page, kept for 15 minutes so the code step does not put it in the address bar. */
export async function rememberReturnEmail(email: string, path = "/get-your-card") {
  (await cookies()).set(RETURN_EMAIL_COOKIE, email, {
    httpOnly: true,
    secure: await secure(),
    sameSite: "lax",
    path,
    maxAge: 15 * 60,
  });
}

export async function returnEmail() {
  return (await cookies()).get(RETURN_EMAIL_COOKIE)?.value ?? "";
}

export async function clearReturnEmail(path = "/get-your-card") {
  (await cookies()).delete({ name: RETURN_EMAIL_COOKIE, path });
}
