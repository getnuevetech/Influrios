"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { hidesMarketingChrome, usesLandingHeader } from "@/lib/chrome-routes";

/** Plan pages and signed-in shells draw their own header. The URL decides, not a request header. */
export function ChromeFrame({
  header,
  landingHeader,
  footer,
  children,
}: {
  header: ReactNode;
  /** Shown instead of the site header on the growth landing pages. */
  landingHeader?: ReactNode;
  footer: ReactNode;
  children: ReactNode;
}) {
  const path = usePathname() ?? "";
  const bare = hidesMarketingChrome(path);
  return (
    <>
      {bare ? null : landingHeader && usesLandingHeader(path) ? landingHeader : header}
      <main>{children}</main>
      {bare ? null : footer}
    </>
  );
}
