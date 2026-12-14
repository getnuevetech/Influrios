/** @jsxRuntime automatic */
/** @jsxImportSource react */
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * The frame every public Campaign Page sits in, Influencer or Business: the page's name (and the owner's picture when
 * there is one) on top, no platform menu, and a slim footer with "Made with Influrios", "Report this page" and the privacy and
 * terms links. The editor preview draws the same frame with `preview`, where the links do nothing.
 */
export function CampaignPublicLayout({
  ownerName,
  pageName = "",
  ownerImageUrl = "",
  code = "",
  preview = false,
  branding = "visible",
  children,
}: {
  ownerName: string;
  /** The campaign's own name, such as "Ola's Food Truck". Shown in the header; the owner's name is the fallback. */
  pageName?: string;
  ownerImageUrl?: string;
  code?: string;
  preview?: boolean;
  /** The owner's Platform branding row: visible links "Made with Influrios", reduced shows it as text, minimal leaves it out. */
  branding?: "visible" | "reduced" | "minimal";
  children: ReactNode;
}) {
  const title = pageName.trim() || ownerName;
  const byline = title.toLowerCase() === ownerName.trim().toLowerCase() ? "" : ownerName;
  return (
    <div className={`flex flex-col bg-white text-indigo ${preview ? "min-h-full" : "min-h-screen"}`} data-campaign-layout>
      <header className="border-b border-[#EEF0F8]">
        <div className="mx-auto flex max-w-4xl items-center justify-center gap-3 px-5 py-3">
          <OwnerMark name={title} imageUrl={ownerImageUrl} />
          <span className="min-w-0 text-left leading-tight">
            <span className="block truncate text-lg font-bold">{title}</span>
            {byline ? <span className="block truncate text-xs text-[#8A93A8]">by {byline}</span> : null}
          </span>
        </div>
      </header>
      <div className="flex-1">{children}</div>
      <CampaignFooter code={code} preview={preview} branding={branding} />
    </div>
  );
}

function OwnerMark({ name, imageUrl }: { name: string; imageUrl: string }) {
  if (imageUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={imageUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />;
  }
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "";
  return (
    <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F1ECFF] text-sm font-extrabold text-violet">
      {initial}
    </span>
  );
}

function CampaignFooter({ code, preview, branding }: { code: string; preview: boolean; branding: "visible" | "reduced" | "minimal" }) {
  const report = `/support?topic=${encodeURIComponent("Report a problem")}&ref=${encodeURIComponent(`campaign-page:${code}`)}`;
  const links = [
    { href: report, text: "Report this page" },
    { href: "/legal/privacy-policy", text: "Privacy" },
    { href: "/legal/terms-of-service", text: "Terms" },
  ];
  const linkClass = "underline-offset-2 hover:underline";
  return (
    <footer className="border-t border-[#EEF0F8] bg-[#FAFBFD]">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-x-4 gap-y-1 px-5 py-3 text-xs text-[#8A93A8]">
        {branding === "minimal" ? null : preview || branding === "reduced" ? (
          <span>Made with Influrios</span>
        ) : (
          <Link href="/" className={linkClass}>
            Made with Influrios
          </Link>
        )}
        {links.map((link) =>
          preview ? (
            <span key={link.text}>{link.text}</span>
          ) : (
            <Link key={link.text} href={link.href} className={linkClass} rel={link.text === "Report this page" ? "nofollow" : undefined}>
              {link.text}
            </Link>
          ),
        )}
      </div>
    </footer>
  );
}
