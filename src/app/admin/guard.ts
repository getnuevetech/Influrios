import { redirect } from "next/navigation";
import {
  canAccessModule,
  getAdminSession,
  hasPermission,
  type AdminModule,
  type AdminPermission,
} from "@/lib/admin-auth";

const MODULE_PATH: Record<AdminModule, string> = {
  banners: "/admin/banners",
  cards: "/admin/cards",
  matching: "/admin/matching",
  intelligence: "/admin/matching?tab=insights",
  billing: "/admin/billing",
  plans: "/admin/plans",
  taxonomy: "/admin/taxonomy",
  trust: "/admin/trust",
  agency: "/admin/agency",
  commerce: "/admin/payment-settings?section=tax",
  marketplace: "/admin/marketplace",
  access: "/admin/access",
  accounts: "/admin/accounts",
  invitations: "/admin/invitations",
  collaborations: "/admin/deals?view=proposals",
  ai: "/admin/ai",
  gateways: "/admin/payment-settings?section=providers",
  signing: "/admin/contracts?tab=signing",
  contracts: "/admin/contracts",
  social: "/admin/social",
  legal: "/admin/legal",
  shortlinks: "/admin/short-links",
  mail: "/admin/mail",
  jobs: "/admin/jobs",
  collab_finance: "/admin/marketplace?tab=exceptions",
  homepage: "/admin/homepage",
  landing: "/admin/collaboration-landing",
  faq: "/admin/faq",
  site_stats: "/admin/stats",
  search: "/admin/taxonomy?tab=search",
  referrals: "/admin/marketing/links#referral-signups",
  listings: "/admin/marketplace-listings",
  kyc: "/admin/kyc",
  tax: "/admin/payment-settings?section=tax",
  discounts: "/admin/payment-settings?section=discounts",
  payouts: "/admin/marketplace",
  support: "/admin/support",
  wallet: "/admin/wallet",
  marketing: "/admin/marketing",
  campaign_pages: "/admin/marketing/campaign-pages",
};

/** Gate an admin page when any one of the modules is enough. */
export async function requireAnyAdminModule(modules: AdminModule[]) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  if (!modules.some((module) => canAccessModule(session, module))) {
    redirect("/admin?error=forbidden");
  }
  return session;
}

/** Gate an admin page by module (any feature under that module). */
export async function requireAdminPage(module: AdminModule) {
  const session = await getAdminSession();
  const next = MODULE_PATH[module];
  if (!session) redirect(`/admin/login?next=${encodeURIComponent(next)}`);
  if (!canAccessModule(session, module)) redirect("/admin?error=forbidden");
  return session;
}

/** Gate an admin page by one exact permission (for pages that are a single sensitive tool). */
export async function requireAdminPermissionPage(permission: AdminPermission, next: string) {
  const session = await getAdminSession();
  if (!session) redirect(`/admin/login?next=${encodeURIComponent(next)}`);
  if (!hasPermission(session, permission)) redirect("/admin?error=forbidden");
  return session;
}

/** Gate a mutating server action by exact feature permission. */
export async function requireAdminAction(permission: AdminPermission) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  if (!hasPermission(session, permission)) redirect("/admin?error=forbidden");
  return session;
}
