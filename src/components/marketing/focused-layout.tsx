/** @jsxRuntime automatic */
/** @jsxImportSource react */
import Link from "next/link";
import type { ReactNode } from "react";

import { InfluriosWordmark } from "@/components/influrios-wordmark";

/**
 * The frame for the growth landing pages (Get your Card, Collab ideas, Campaign brief, Global collab): the
 * Influrios logo centred on top with no site menu, so the page's one action has the visitor's attention, and a slim footer
 * with the privacy, terms and support links. The site header and footer are hidden for these paths
 * (hidesMarketingChrome), the same way public Campaign Pages draw their own frame.
 */
export function FocusedLandingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col" data-focused-landing>
      <header className="border-b border-[#E6ECF7] bg-white">
        <div className="mx-auto flex w-full max-w-[90rem] items-center justify-center px-4 py-3 sm:px-6 lg:px-10">
          <Link href="/" aria-label="Influrios home">
            <InfluriosWordmark />
          </Link>
        </div>
      </header>
      <div className="flex-1">{children}</div>
      <footer className="border-t border-[#E6ECF7] bg-white">
        <div className="mx-auto flex w-full max-w-[90rem] flex-wrap items-center justify-center gap-x-5 gap-y-1 px-4 py-4 text-xs text-[#8A93A8] sm:px-6 lg:px-10">
          <span>© {new Date().getFullYear()} Influrios</span>
          <Link href="/legal/privacy-policy" className="hover:underline">
            Privacy
          </Link>
          <Link href="/legal/terms-of-service" className="hover:underline">
            Terms
          </Link>
          <Link href="/support" className="hover:underline">
            Contact support
          </Link>
        </div>
      </footer>
    </div>
  );
}

