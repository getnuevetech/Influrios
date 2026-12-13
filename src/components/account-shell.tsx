import Link from "next/link";
import { MemberMobileNav } from "@/components/member-mobile-nav";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import {
  IconBell,
  IconBuilding,
  IconFileText,
  IconHandshake,
  IconHome,
  IconIdCard,
  IconIntelligence,
  IconLink,
  IconLogout,
  IconMail,
  IconSearch,
  IconSettings,
  IconShieldPay,
  IconUser,
  IconUsers,
  IconWallet,
} from "@/components/icons";
import { InfluriosWordmark } from "@/components/influrios-wordmark";
import { actionLogout } from "@/app/account/actions";
import { accountAudience, type AccountAudience } from "@/lib/account-audience";
import { unreadNoticeCount } from "@/lib/account-notices";
import { getAccountSession, homePathForRole } from "@/lib/accounts";
import { loadBusinessHub } from "@/lib/collaboration-hub";
import { loadCreatorHome } from "@/lib/creator-home";
import { memberNavActive } from "@/lib/member-nav";
import { sidebarBadgeCounts, sidebarBadgeFor, sidebarBadgeLabel } from "@/lib/sidebar-badges";
import { getWorkspace } from "@/lib/business";
import { prisma } from "@/lib/db";
import { planLabel } from "@/lib/entitlements";
import { campaignPagesOn } from "@/lib/campaign-pages/settings";

type NavItem = { href: string; label: string; icon: ReactNode };

const CREATOR_NAV: NavItem[] = [
  { href: "/creator", label: "Dashboard", icon: <IconHome size={18} /> },
  { href: "/collaboration/inbox", label: "Action inbox", icon: <IconBell size={18} /> },
  { href: "/dashboard", label: "My Profile", icon: <IconUser size={18} /> },
  { href: "/collaboration/hub?view=collaborations", label: "Collaborations", icon: <IconHandshake size={18} /> },
  { href: "/collaboration/pairings", label: "Suggested collabs", icon: <IconUsers size={18} /> },
  { href: "/collaboration/contracts", label: "Contracts", icon: <IconFileText size={18} /> },
  { href: "/creator/campaign-pages", label: "Campaign Pages", icon: <IconLink size={18} /> },
  { href: "/creator/earnings", label: "Earnings & Payouts", icon: <IconWallet size={18} /> },
  { href: "/creator/messages", label: "Messages", icon: <IconMail size={18} /> },
  { href: "/account", label: "Settings", icon: <IconSettings size={18} /> },
];

const AGENCY_NAV: NavItem[] = [
  { href: "/agency", label: "Agency overview", icon: <IconHome size={18} /> },
  { href: "/collaboration/inbox", label: "Action inbox", icon: <IconBell size={18} /> },
  { href: "/agency?view=clients", label: "Clients", icon: <IconBuilding size={18} /> },
  { href: "/agency?view=roster", label: "Influencer roster", icon: <IconUsers size={18} /> },
  { href: "/agency?view=campaigns", label: "Campaigns", icon: <IconHandshake size={18} /> },
  { href: "/collaboration/contracts", label: "Contracts", icon: <IconFileText size={18} /> },
  { href: "/payments", label: "Payments", icon: <IconWallet size={18} /> },
  { href: "/agency?view=team", label: "Team & access", icon: <IconIdCard size={18} /> },
  { href: "/account", label: "Settings", icon: <IconSettings size={18} /> },
];

const BUSINESS_NAV: NavItem[] = [
  { href: "/business/home", label: "Dashboard", icon: <IconHome size={18} /> },
  { href: "/collaboration/inbox", label: "Action inbox", icon: <IconBell size={18} /> },
  { href: "/business/profile", label: "Company Profile", icon: <IconBuilding size={18} /> },
  { href: "/discover", label: "Discover Influencers", icon: <IconSearch size={18} /> },
  { href: "/collaboration/business", label: "Collaborations", icon: <IconHandshake size={18} /> },
  { href: "/collaboration/contracts", label: "Contracts", icon: <IconFileText size={18} /> },
  { href: "/business/campaign-pages", label: "Campaign Pages", icon: <IconLink size={18} /> },
  { href: "/business/intelligence", label: "Analytics", icon: <IconIntelligence size={18} /> },
  { href: "/collaboration/team", label: "Team", icon: <IconUsers size={18} /> },
  { href: "/business/billing", label: "Billing & Plans", icon: <IconIdCard size={18} /> },
  { href: "/payments", label: "Collaboration Payments", icon: <IconShieldPay size={18} /> },
  { href: "/account/verification", label: "Verification", icon: <IconIdCard size={18} /> },
  { href: "/account?audience=business", label: "Settings", icon: <IconSettings size={18} /> },
];

export async function MemberFrame({
  audience: audienceHint,
  children,
}: {
  /**
   * Optional hint from a layout. Chrome always follows User.role — never a missing
   * creator profile. When the hint conflicts with role on an exclusive shell, callers
   * should use requireBusinessSession / requireCreatorSession before rendering.
   */
  audience?: AccountAudience;
  children: React.ReactNode;
}) {
  const headerList = await headers();
  const path = headerList.get("x-pathname") ?? "";
  const search = headerList.get("x-search") ?? "";
  const account = await getAccountSession().catch(() => null);
  // Role is the only source of truth for influencer vs business chrome.
  const audience = accountAudience(account);
  if (account && audienceHint && audienceHint !== audience) {
    // Layout asked for the wrong shell — send the member to their real home.
    redirect(homePathForRole(account.role));
  }
  if (account && !account.hasPassword && !path.startsWith("/account/password")) {
    redirect(
      `/account/password?next=${encodeURIComponent(path || homePathForRole(account.role))}`,
    );
  }
  // Not signed in yet (for example, verifying the email during sign-up): no member sidebar, which would
  // otherwise default to the influencer's.
  if (!account) {
    return <div className="min-h-[70vh] bg-[#F7F9FF]">{children}</div>;
  }
  const name = account?.name || account?.email || "Account";
  let company = "";
  let contactPerson = "";
  let creatorPlan = "STARTER";
  if (audience === "business" && account) {
    const [workspace, profile] = await Promise.all([
      getWorkspace(account.id).catch(() => null),
      prisma.businessProfile
        .findUnique({ where: { userId: account.id }, select: { contactName: true } })
        .catch(() => null),
    ]);
    if (workspace?.name) company = workspace.name;
    contactPerson = profile?.contactName?.trim() || "";
  }
  let badgeCounts = sidebarBadgeCounts({ invitations: 0, signatures: 0, work: 0, payments: 0 });
  let unreadNotices = 0;
  if (account) unreadNotices = await unreadNoticeCount(account.id).catch(() => 0);
  if (audience === "creator" && account) {
    const [user, creator, pending, home] = await Promise.all([
      prisma.user.findUnique({ where: { id: account.id }, select: { planTier: true } }).catch(() => null),
      prisma.creator.findUnique({ where: { userId: account.id }, select: { planTier: true } }).catch(() => null),
      prisma.contractParty
        .count({
          where: {
            status: "pending",
            document: { status: { in: ["sent", "draft"] }, signingChannel: "native" },
            OR: [{ userId: account.id }, { email: { equals: account.email, mode: "insensitive" } }],
          },
        })
        .catch(() => 0),
      loadCreatorHome(account.id).catch(() => null),
    ]);
    creatorPlan = creator?.planTier || user?.planTier || "STARTER";
    const attention = home?.attention ?? [];
    badgeCounts = sidebarBadgeCounts({
      invitations: home ? attention.filter((item) => item.kind === "invitation").length : 0,
      signatures: home ? attention.filter((item) => item.kind === "agreement").length : pending,
      work: attention.filter((item) => item.kind === "deliverable").length,
      // Only states that need the influencer to act, and only while collaborations are active.
      payments: home && (home.payoutState === "setup_required" || home.payoutState === "action_required") && home.activeCollabs > 0 ? 1 : 0,
    });
  }
  if (audience === "business" && account) {
    const [hub, pending] = await Promise.all([
      loadBusinessHub({ userId: account.id }).catch(() => null),
      prisma.contractParty
        .count({
          where: {
            status: "pending",
            document: { status: { in: ["sent", "draft"] }, signingChannel: "native" },
            OR: [{ userId: account.id }, { email: { equals: account.email, mode: "insensitive" } }],
          },
        })
        .catch(() => 0),
    ]);
    badgeCounts = sidebarBadgeCounts({
      invitations: hub?.status.pendingReview ?? 0,
      signatures: pending,
      work: (hub?.pipeline ?? []).filter((item) => item.stage === "Review").length,
      payments: (hub?.pipeline ?? []).filter((item) => item.awaitingFunding).length,
    });
  }
  const agencyAccount = account?.role === "AGENCY";
  // Campaign Pages show only while the admin master switch is on.
  const campaignOn = await campaignPagesOn().catch(() => false);
  const nav = (agencyAccount ? AGENCY_NAV : audience === "business" ? BUSINESS_NAV : CREATOR_NAV).filter(
    (item) => campaignOn || !item.href.endsWith("/campaign-pages"),
  );
  const home = agencyAccount ? "/agency" : audience === "business" ? "/business/home" : "/creator";
  // Approved business chrome: signed-in contact person first, company name second.
  const primaryName = audience === "business" ? contactPerson || company || name : name;
  const secondaryName = agencyAccount ? "Agency" : audience === "business" ? company || "Business" : "Influencer";
  const searchPlaceholder =
    audience === "business"
      ? "Search influencers, campaigns, or anything..."
      : "Search opportunities, brands, or anything...";

  // Mobile bar: three primary destinations per role (Dashboard, Collaborations, then Earnings or Contracts).
  const primaryHrefs =
    audience === "business" && !agencyAccount
      ? ["/business/home", "/collaboration/business", "/collaboration/contracts"]
      : audience === "creator"
        ? ["/creator", "/collaboration/hub?view=collaborations", "/creator/earnings"]
        : nav.slice(0, 3).map((item) => item.href);
  const toMobile = (item: (typeof nav)[number]) => {
    const count = sidebarBadgeFor(item.href, badgeCounts);
    return {
      href: item.href,
      label: item.label === "Earnings & Payouts" ? "Earnings" : item.label,
      icon: item.icon,
      badge: sidebarBadgeLabel(count),
      badgeCount: Math.max(0, count),
      active: memberNavActive(item.href, path, search),
    };
  };
  const mobileItems = [
    ...primaryHrefs.map((href) => nav.find((item) => item.href === href)).filter((item): item is (typeof nav)[number] => Boolean(item)),
    ...nav.filter((item) => !primaryHrefs.includes(item.href)),
  ].map(toMobile);

  return (
    <div className="flex min-h-screen bg-[#F5F7FB] text-indigo">
      <aside className="sticky top-0 hidden h-screen w-[15.5rem] shrink-0 flex-col border-r border-[#E6ECF7] bg-white lg:flex">
        <Link href={home} className="flex shrink-0 items-center px-5 py-5 text-indigo">
          <InfluriosWordmark markClassName="inline-flex h-8 w-8 items-center justify-center rounded-full brand-gradient text-sm text-white" />
        </Link>
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3">
          {nav.map((item) => {
            const on = memberNavActive(item.href, path, search);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={on ? "page" : undefined}
                className={`relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold ${
                  on ? "bg-[#F1ECFF] text-violet" : "text-[#4E5872] hover:bg-[#F7F8FC]"
                }`}
              >
                {on ? <span className="absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-violet" /> : null}
                <span className={on ? "text-violet" : "text-[#8A93A8]"}>{item.icon}</span>
                <span className="truncate">{item.label}</span>
                {sidebarBadgeLabel(sidebarBadgeFor(item.href, badgeCounts)) ? (
                  <span className="ml-auto rounded-full bg-[#6D4AFF] px-1.5 text-[10px] font-bold text-white">
                    {sidebarBadgeLabel(sidebarBadgeFor(item.href, badgeCounts))}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
        {audience === "creator" ? (
          <Link
            href="/account?tab=billing"
            className="mx-3 mb-2 flex shrink-0 items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-violet hover:bg-[#F7F5FF]"
          >
            <span>{planLabel(creatorPlan) || "Plan"}</span>
            <span>Billing & Plan</span>
          </Link>
        ) : null}
        <div className="shrink-0 border-t border-[#E6ECF7] p-4 text-[11px] text-muted">
          <form action={actionLogout}>
            <button
              type="submit"
              className="flex items-center gap-2 font-semibold text-[#4E5872] hover:text-violet hover:underline"
            >
              <IconLogout size={14} />
              Log out
            </button>
          </form>
          <p className="mt-2">© {new Date().getFullYear()} Influrios. All rights reserved.</p>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-[#E6ECF7] bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
          <form action="/discover" className="hidden min-w-0 flex-1 md:block">
            <label className="relative block max-w-xl">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8A93A8]">
                <IconSearch size={16} />
              </span>
              <input
                aria-label="Search"
                name="q"
                placeholder={searchPlaceholder}
                className="w-full rounded-full border border-[#E6ECF7] bg-[#F7F9FD] py-2.5 pl-10 pr-4 text-sm outline-none focus:border-violet"
              />
            </label>
          </form>
          <div className="ml-auto flex items-center gap-3">
            <Link
              href={audience === "creator" ? "/creator/notifications" : "/collaboration/inbox"}
              aria-label={unreadNotices > 0 ? `Notifications, ${unreadNotices} unread` : "Notifications"}
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E6ECF7] text-[#4E5872]"
            >
              <IconBell size={18} />
              {unreadNotices > 0 ? (
                <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#6D4AFF] px-1 text-[10px] font-bold text-white">
                  {unreadNotices > 9 ? "9+" : unreadNotices}
                </span>
              ) : null}
            </Link>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#EDE7FF] text-sm font-bold text-violet">
                {primaryName.slice(0, 1).toUpperCase()}
              </span>
              <div className="hidden text-right sm:block">
                <p className="text-sm font-bold leading-tight">{primaryName}</p>
                <p className="text-[11px] text-muted">{secondaryName}</p>
              </div>
            </div>
            <form action={actionLogout}>
              <button
                type="submit"
                title="Log out"
                aria-label="Log out"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E6ECF7] text-[#4E5872] hover:border-violet hover:text-violet"
              >
                <IconLogout size={16} />
              </button>
            </form>
          </div>
        </header>

        <MemberMobileNav primary={mobileItems.slice(0, 3)} more={mobileItems.slice(3)} />

        <div className="px-4 py-6 sm:px-6 lg:px-8">{children}</div>
      </div>
    </div>
  );
}
