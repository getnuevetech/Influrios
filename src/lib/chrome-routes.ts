/** Signed-in account screens draw their own header. Public, plan and sign-in pages share the site header. */
const EXACT = new Set([
  "/billing",
  "/creator",
  "/business/billing",
  "/business/home",
  "/discover",
  "/notifications",
]);

export function hidesMarketingChrome(pathname: string): boolean {
  if (EXACT.has(pathname)) return true;
  if (pathname.startsWith("/dashboard")) return true;
  if (pathname.startsWith("/billing/")) return true;
  if (pathname.startsWith("/creator/")) return true;
  if (pathname.startsWith("/discover/")) return true;
  if (pathname.startsWith("/collaboration/hub")) return true;
  if (pathname.startsWith("/collaboration/requests")) return true;
  if (pathname.startsWith("/collaboration/applications")) return true;
  if (pathname.startsWith("/collaboration/business")) return true;
  if (pathname.startsWith("/collaboration/team")) return true;
  if (pathname.startsWith("/collaboration/records")) return true;
  if (pathname.startsWith("/collaboration/contract")) return true;
  if (pathname.startsWith("/collaboration/work")) return true;
  if (pathname.startsWith("/collaboration/pairings")) return true;
  if (pathname.startsWith("/collaboration/inbox")) return true;
  if (pathname.startsWith("/business/billing/")) return true;
  if (pathname.startsWith("/business/home/")) return true;
  if (pathname.startsWith("/business/campaigns")) return true;
  if (pathname.startsWith("/business/profile")) return true;
  if (pathname.startsWith("/business/intelligence")) return true;
  if (pathname.startsWith("/payments")) return true;
  if (pathname.startsWith("/account")) return true;
  // Admin draws AdminTopBar + sidebar; avoid stacking the marketing SiteHeader.
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return true;
  return false;
}

/** The four growth landing pages show a focused header: the Influrios logo centred, nothing else. */
const LANDING_PAGES = new Set(["/get-your-card", "/collab-ideas", "/campaign-brief", "/global-collab"]);

export function usesLandingHeader(pathname: string): boolean {
  return LANDING_PAGES.has(pathname.replace(/\/+$/, "") || "/");
}
