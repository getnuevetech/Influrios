import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  adminSessionCookieLooksValid,
  edgeAdminSessionKey,
} from "@/lib/admin-session-edge";
import { REFERRAL_COOKIE, referralId } from "@/lib/referral-cookie";
import { RequestRateLimiter, rateBucketFor, visitorAddress } from "@/lib/request-rate-limit";
import {
  isShortLinkHost,
  normalizeShortHost,
  SHORT_RESOLVE_HOST_HEADER,
  SHORT_RESOLVE_PATH_HEADER,
  shortResolveRewriteTarget,
} from "@/lib/short-link-hosts";

const GUEST_COOKIE = "influrios_guest";
const rateLimiter = new RequestRateLimiter();

/**
 * Edge-safe gate: require a valid signed admin session cookie for /admin/*
 * (except login). Also mint a guest id so profile and search limits can be
 * counted in Node.
 */
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // Too many form posts or API calls from one visitor in a minute: refuse before any page or action runs.
  const bucket = rateBucketFor(req.method, pathname);
  const visitor = bucket ? visitorAddress(req.headers) : null;
  if (bucket && visitor && !rateLimiter.allow(bucket, visitor)) {
    return new NextResponse("Too many requests. Wait a minute and try again.", {
      status: 429,
      headers: { "Retry-After": "60", "Cache-Control": "no-store" },
    });
  }
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (isShortLinkHost(host)) {
    if (pathname === "/api/short/resolve" || pathname.startsWith("/api/short/resolve/")) {
      return NextResponse.next();
    }
    const url = req.nextUrl.clone();
    // Keep the visitor path in the pathname. Node handlers ignore search
    // params added by this rewrite, so inflr.me/ag used to render the root page.
    url.pathname = shortResolveRewriteTarget(pathname);
    const requestHeaders = new Headers(req.headers);
    requestHeaders.set(SHORT_RESOLVE_HOST_HEADER, normalizeShortHost(host));
    requestHeaders.set(SHORT_RESOLVE_PATH_HEADER, pathname);
    return NextResponse.rewrite(url, { request: { headers: requestHeaders } });
  }
  // One public origin: www.influrios.com served a second copy of the site with its own cookies.
  if ((host ?? "").toLowerCase().split(":")[0] === "www.influrios.com") {
    const target = new URL(req.nextUrl.pathname + req.nextUrl.search, "https://influrios.com");
    return NextResponse.redirect(target, 308);
  }
  // Admin-made landing pages are served from /lp/{slug} behind their one-part address; keep one address.
  const landing = /^\/lp\/([a-z0-9-]+)\/?$/.exec(pathname);
  if (landing) return NextResponse.redirect(new URL(`/${landing[1]}${req.nextUrl.search}`, req.url), 308);
  const secureCookie = (req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "")).split(",")[0].trim() === "https";
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-pathname", pathname);
  requestHeaders.set("x-search", req.nextUrl.search);
  let guest = req.cookies.get(GUEST_COOKIE)?.value;
  const minted = !guest;
  if (!guest) {
    guest = crypto.randomUUID();
    requestHeaders.set("x-influrios-guest", guest);
  }

  const needsAdmin =
    pathname.startsWith("/admin") &&
    pathname !== "/admin/login" &&
    !pathname.startsWith("/admin/login/");
  if (needsAdmin) {
    const token = req.cookies.get(ADMIN_SESSION_COOKIE)?.value;
    const secret = await edgeAdminSessionKey();
    const ok = await adminSessionCookieLooksValid(token, secret);
    if (!ok) {
      return NextResponse.redirect(
        new URL(`/admin/login?next=${encodeURIComponent(pathname)}`, req.url),
      );
    }
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });

  // Do not mint a cookie on /admin. That response is also the login action, and a
  // second Set-Cookie here was competing with the admin session cookie.
  if (minted && !pathname.startsWith("/admin")) {
    response.cookies.set(GUEST_COOKIE, guest, {
      httpOnly: true,
      secure: secureCookie,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 180,
    });
  }
  const referral = referralId(req.nextUrl.searchParams.get("ref"));
  if (referral && !pathname.startsWith("/admin")) {
    response.cookies.set(REFERRAL_COOKIE, referral, {
      httpOnly: true,
      secure: secureCookie,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
