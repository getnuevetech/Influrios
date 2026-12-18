import { Suspense } from "react";
import { SessionWatch } from "@/components/session-watch";
import { ENDED_ELSEWHERE_MESSAGE, SESSION_CHECK_SECONDS, oneDeviceAtATime } from "@/lib/session-policy";
import { ACCESS_ADMIN_PERMISSIONS, canAccessModule, getAdminSession, hasPermission, type AdminModule, type AdminPermission } from "@/lib/admin-auth";
import { AdminShell, AdminSidebar, AdminTopBar, type AdminNavGroup } from "@/components/admin-shell";

type SideLink = {
  href: string;
  label: string;
  module?: AdminModule | "dashboard";
  anyModules?: AdminModule[];
  /** Shown only with this exact permission (single-purpose sensitive tools). */
  permission?: AdminPermission | AdminPermission[];
  icon?: string;
};

type SideGroup = { name: string; links: SideLink[] };

const SIDE_GROUPS: SideGroup[] = [
  {
    name: "Main menu",
    links: [
      { href: "/admin", label: "Dashboard", module: "dashboard", icon: "home" },
      { href: "/admin/banners", label: "Banners", module: "banners", icon: "banners" },
      { href: "/admin/example-portraits", label: "Example portraits", module: "banners", icon: "cards" },
      { href: "/admin/value-prop", label: "Value proposition", module: "homepage", icon: "value" },
      { href: "/admin/homepage", label: "Homepage", module: "homepage", icon: "homepage" },
      {
        href: "/admin/collaboration-landing",
        label: "Collaboration landing",
        module: "landing",
        icon: "collab",
      },
      {
        href: "/admin/business-landing",
        label: "Business landing",
        module: "landing",
        icon: "business",
      },
      { href: "/admin/faq", label: "FAQ", module: "faq", icon: "faq" },
      { href: "/admin/stats", label: "Site stats", module: "site_stats", icon: "stats" },
      { href: "/admin/cards", label: "Influencer cards", module: "cards", icon: "cards" },
      { href: "/admin/wallet", label: "Wallet passes", module: "wallet", icon: "cards" },
    ],
  },
  {
    name: "Marketing",
    links: [
      { href: "/admin/marketing", label: "Marketing overview", module: "marketing", icon: "stats" },
      { href: "/admin/marketing/accounts", label: "Temporary accounts", module: "marketing", icon: "accounts" },
      { href: "/admin/marketing/demo-accounts", label: "Demo accounts", module: "marketing", icon: "accounts" },
      { href: "/admin/marketing/influencer", label: "Influencer page", module: "marketing", icon: "stats" },
      { href: "/admin/marketing/business", label: "Business page", module: "marketing", icon: "stats" },
      { href: "/admin/marketing/global", label: "Global page", module: "marketing", icon: "stats" },
      { href: "/admin/marketing/pages", label: "Landing pages", module: "marketing", icon: "value" },
      { href: "/admin/marketing/traffic", label: "Traffic by channel", module: "marketing", icon: "stats" },
      { href: "/admin/marketing/links", label: "Tracked links", module: "marketing", icon: "value" },
      { href: "/admin/marketing/waitlist", label: "Country waitlist", module: "marketing", icon: "accounts" },
      { href: "/admin/marketing/campaign-pages", label: "Campaign pages", module: "campaign_pages", icon: "value" },
      { href: "/admin/marketing/campaign-pages/list", label: "Campaign page list", module: "campaign_pages", icon: "stats" },
      { href: "/admin/marketing/featured", label: "Featured placement", module: "cards", icon: "cards" },
      { href: "/admin/marketing/emails", label: "Marketing emails", module: "marketing", icon: "invites" },
      { href: "/admin/marketing/settings", label: "Marketing settings", module: "marketing", icon: "value" },
    ],
  },
  {
    name: "Members & access",
    links: [
      { href: "/admin/accounts", label: "Influencer accounts", module: "accounts", icon: "accounts" },
      {
        href: "/admin/business-accounts",
        label: "Business accounts",
        module: "accounts",
        icon: "bizAccounts",
      },
      { href: "/admin/accounts?tab=all", label: "All accounts", module: "accounts", icon: "agency" },
      { href: "/admin/admin-users", label: "Admin users", permission: ACCESS_ADMIN_PERMISSIONS, icon: "accounts" },
      { href: "/admin/access", label: "Access levels", permission: ACCESS_ADMIN_PERMISSIONS, icon: "access" },
      { href: "/admin/activity", label: "Admin activity", permission: "access.audit", icon: "stats" },
      { href: "/admin/invitations", label: "Invitations", module: "invitations", icon: "invites" },
      { href: "/admin/guests", label: "Guest gates", module: "plans", icon: "guests" },
    ],
  },
  {
    name: "Subscriptions",
    links: [
      { href: "/admin/plans", label: "Plans & features", module: "plans", icon: "plans" },
      { href: "/admin/billing", label: "Billing activity", module: "billing", icon: "billing" },
    ],
  },
  {
    name: "Collaborations",
    links: [
      {
        href: "/admin/deals",
        label: "Deals",
        anyModules: ["collaborations", "contracts", "marketplace"],
        icon: "collab",
      },
      { href: "/admin/contracts", label: "Contracts", module: "contracts", icon: "faq" },
      { href: "/admin/collaborations", label: "Proposals", module: "collaborations", icon: "collab" },
      {
        href: "/admin/marketplace-listings",
        label: "Opportunity board",
        module: "listings",
        icon: "default",
      },
      { href: "/admin/marketplace/settings", label: "Marketplace settings", module: "marketplace", icon: "value" },
      { href: "/admin/matching", label: "Managed Matching", module: "matching", icon: "agency" },
      { href: "/admin/pairings", label: "Influencer Pairings", module: "matching", icon: "agency" },
      { href: "/admin/intelligence", label: "Intelligence", module: "intelligence", icon: "stats" },
      {
        href: "/admin/collaboration-ops",
        label: "Collaboration ops",
        module: "collab_finance",
        icon: "collab",
      },
      { href: "/admin/trust", label: "Trust & Disputes", module: "trust", icon: "access" },
      { href: "/admin/support", label: "Support tickets", module: "support", icon: "invites" },
    ],
  },
  {
    name: "Money",
    links: [
      {
        href: "/admin/payment-settings",
        label: "Payment settings",
        anyModules: ["gateways", "collab_finance", "marketplace", "commerce", "tax", "discounts"],
        icon: "billing",
      },
      {
        href: "/admin/payment-settings?section=discounts",
        label: "Discount codes",
        module: "discounts",
        icon: "billing",
      },
      { href: "/admin/marketplace", label: "Payouts & releases", anyModules: ["marketplace", "payouts"], icon: "billing" },
      { href: "/admin/contract-ledger", label: "Contract ledger", module: "marketplace", icon: "billing" },
      { href: "/admin/kyc", label: "KYC", module: "kyc", icon: "cards" },
      { href: "/admin/finance", label: "Finance", module: "collab_finance", icon: "billing" },
    ],
  },
  {
    name: "Settings & integrations",
    links: [
      { href: "/admin/ai", label: "AI pipelines", module: "ai", icon: "value" },
      { href: "/admin/signing", label: "Document signing", module: "signing", icon: "faq" },
      { href: "/admin/social", label: "Social networks", module: "social", icon: "agency" },
      { href: "/admin/legal", label: "Legal documents", module: "legal", icon: "faq" },
      { href: "/admin/short-links", label: "Short links", module: "shortlinks", icon: "homepage" },
      { href: "/admin/referrals", label: "Referrals", module: "referrals", icon: "invites" },
      { href: "/admin/mail", label: "Email", module: "mail", icon: "invites" },
      { href: "/admin/mail/templates", label: "Email templates", module: "mail", icon: "invites" },
      { href: "/admin/mail/health", label: "Email health", module: "mail", icon: "invites" },
      { href: "/admin/jobs", label: "Jobs", module: "jobs", icon: "stats" },
      { href: "/admin/taxonomy", label: "Taxonomy", module: "taxonomy", icon: "cards" },
      { href: "/admin/search", label: "Search", module: "search", icon: "stats" },
      { href: "/admin/cleanup", label: "Test data clean-up", permission: "accounts.cleanup", icon: "access" },
    ],
  },
];

/** Signed-in admin chrome with design top bar + left sidebar (login stays clean). */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getAdminSession();

  if (!session) {
    return <div>{children}</div>;
  }

  const watchSession = await oneDeviceAtATime();
  const groups: AdminNavGroup[] = SIDE_GROUPS.map((group) => ({
    name: group.name,
    links: group.links
      .filter((l) =>
        l.permission
          ? [l.permission].flat().some((permission) => hasPermission(session, permission))
          : l.anyModules
          ? l.anyModules.some((module) => canAccessModule(session, module))
          : l.module === "dashboard"
            ? true
            : canAccessModule(session, l.module as AdminModule),
      )
      .map((l) => ({ href: l.href, label: l.label, icon: l.icon })),
  })).filter((group) => group.links.length > 0);

  return (
    <AdminShell
      topBar={
        <AdminTopBar name={session.name} email={session.email} roleName={session.roleName} />
      }
      sidebar={
        <Suspense fallback={<div className="w-[240px] shrink-0 border-r border-[#E4EBFF] bg-white" />}>
          <AdminSidebar groups={groups} roleName={session.roleName} />
        </Suspense>
      }
    >
      {children}
      {watchSession ? (
        <SessionWatch kind="admin" everySeconds={SESSION_CHECK_SECONDS} signInPath={`/admin/login?error=${encodeURIComponent(ENDED_ELSEWHERE_MESSAGE)}`} />
      ) : null}
    </AdminShell>
  );
}
