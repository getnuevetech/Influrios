/**
 * Which parts of the admin home page an admin may see. Each tile follows the admin area it summarises,
 * so a Content or Support admin does not see ledger totals, KYC counts or the admin activity log.
 */

export type DashboardVisibility = {
  /** Influencer and business counts, signup growth. */
  signups: boolean;
  /** Active collaborations and the collaboration volume chart. */
  collaborations: boolean;
  /** Marketplace volume, country corridors, upcoming payouts. */
  money: boolean;
  kyc: boolean;
  disputes: boolean;
  invitations: boolean;
  /** Top influencer categories. */
  categories: boolean;
  /** Provider and integration health. */
  health: boolean;
  /** Recent admin activity (audit log). */
  activity: boolean;
};

function anyModule(permissions: readonly string[], modules: readonly string[]) {
  return permissions.some((permission) => modules.some((module) => permission.startsWith(`${module}.`)));
}

export function dashboardVisibility(permissions: readonly string[]): DashboardVisibility {
  return {
    signups: anyModule(permissions, ["accounts"]),
    collaborations: anyModule(permissions, ["collaborations", "contracts", "marketplace", "collab_finance"]),
    money: anyModule(permissions, ["marketplace", "collab_finance", "payouts"]),
    kyc: anyModule(permissions, ["kyc"]),
    disputes: anyModule(permissions, ["trust"]),
    invitations: anyModule(permissions, ["invitations"]),
    categories: anyModule(permissions, ["taxonomy", "intelligence", "accounts", "matching"]),
    health: anyModule(permissions, ["gateways", "ai", "mail", "signing", "jobs", "social", "search", "marketplace", "collab_finance"]),
    activity: permissions.includes("access.audit"),
  };
}

/** Quick links on the admin home page, each shown only with its area. */
export const DASHBOARD_QUICK_LINKS: { href: string; label: string; icon: string; modules: string[]; permission?: string }[] = [
  { href: "/admin/kyc", label: "Review KYC", icon: "kyc", modules: ["kyc"] },
  { href: "/admin/business-accounts", label: "Business accounts", icon: "business", modules: ["accounts"] },
  { href: "/admin/banners", label: "Create Banner", icon: "banner", modules: ["banners"] },
  { href: "/admin/homepage", label: "Edit homepage", icon: "homepage", modules: ["homepage"] },
  { href: "/admin/marketplace", label: "Payouts & ledger", icon: "wallet", modules: ["marketplace", "payouts"] },
  {
    href: "/admin/access",
    label: "Manage Access Levels",
    icon: "access",
    modules: [],
    permission: "access.manage_roles",
  },
];

export function dashboardQuickLinks(permissions: readonly string[]) {
  return DASHBOARD_QUICK_LINKS.filter((link) =>
    link.permission ? permissions.includes(link.permission) : anyModule(permissions, link.modules),
  ).map(({ href, label, icon }) => ({ href, label, icon }));
}
