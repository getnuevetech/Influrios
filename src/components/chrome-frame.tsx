"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { CountryBanner } from "@/components/country-banner";
import { hidesMarketingChrome } from "@/lib/chrome-routes";

/** Plan pages and signed-in shells draw their own header. The URL decides, not a request header. */
export function ChromeFrame({
  header,
  footer,
  children,
}: {
  header: ReactNode;
  footer: ReactNode;
  children: ReactNode;
}) {
  const path = usePathname() ?? "";
  const bare = hidesMarketingChrome(path);
  return (
    <>
      {/* data-site-chrome: an admin-made landing page (FocusedLandingLayout) hides these with CSS, as its address isn't known here. */}
      {bare ? null : (
        <div data-site-chrome className="contents">
          <CountryBanner />
          {header}
        </div>
      )}
      <main>{children}</main>
      {bare ? null : (
        <div data-site-chrome className="contents">
          {footer}
        </div>
      )}
    </>
  );
}
