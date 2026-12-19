/**
 * Admin access control — cookie sessions + Postgres roles/permissions.
 * Super admin can create access levels from granular feature permissions.
 * One-time import from data/admin-auth.json when the DB tables are empty.
 */
import { createHmac, timingSafeEqual, randomBytes, scryptSync } from "crypto";
import { promises as fs } from "fs";
import { cookies, headers } from "next/headers";
import path from "path";
import { lastSuperAdminRemovalBlocked, permissionsOutsideDelegation } from "@/lib/access-delegation";
import { ADMIN_SESSION_COOKIE } from "@/lib/admin-session-edge";
import { requirePurposeKey } from "@/lib/app-secret";
import { prisma } from "@/lib/db";

/** Granular feature permissions selectable when creating an access level. */
export const ADMIN_PERMISSIONS = [
  "banners.view",
  "banners.edit",
  "cards.view",
  "cards.edit",
  "matching.view",
  "matching.manage_optins",
  "matching.create_intros",
  "matching.advance_intros",
  "intelligence.view",
  "intelligence.export",
  "intelligence.edit",
  "billing.view",
  "plans.view",
  "plans.edit",
  "taxonomy.view",
  "taxonomy.edit",
  "trust.view",
  "trust.mediate",
  "agency.view",
  "agency.manage",
  "commerce.view",
  "commerce.manage",
  "access.manage_roles",
  "access.manage_users",
  "accounts.view",
  "accounts.edit",
  "invitations.view",
  "invitations.edit",
  "collaborations.view",
  "collaborations.edit",
  "ai.view",
  "ai.edit",
  "gateways.view",
  "gateways.edit",
  "signing.view",
  "signing.edit",
  "contracts.view",
  "contracts.templates",
  "contracts.message",
  "contracts.manage",
  "social.view",
  "social.edit",
  "legal.view",
  "legal.edit",
  "shortlinks.view",
  "shortlinks.edit",
  "mail.view",
  "mail.edit",
  "jobs.view",
  "jobs.retry",
  "marketplace.view",
  "marketplace.manage",
  "collab_finance.view",
  "collab_finance.manage",
  "collab_finance.high_risk",
  "homepage.view",
  "homepage.edit",
  "landing.view",
  "landing.edit",
  "faq.view",
  "faq.edit",
  "site_stats.view",
  "site_stats.edit",
  "search.view",
  "search.edit",
  "referrals.view",
  "referrals.edit",
  "listings.view",
  "listings.edit",
  "kyc.view",
  "kyc.review",
  "kyc.sanctions_override",
  "tax.view",
  "tax.edit",
  "discounts.view",
  "discounts.manage",
  "payouts.view",
  "payouts.release",
  "support.view",
  "support.reply",
  "wallet.view",
  "wallet.edit",
  "marketing.view",
  "marketing.edit",
  "billing.edit",
  "contracts.void",
  "contracts.delete",
  "access.security",
  "access.audit",
  "campaign_pages.view",
  "campaign_pages.review",
  "campaign_pages.manage",
  "marketing.accounts",
  "accounts.export",
  "accounts.cleanup",
  "kyc.documents",
  "billing.confirm_charges",
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export type AdminModule =
  | "banners"
  | "cards"
  | "matching"
  | "intelligence"
  | "billing"
  | "plans"
  | "taxonomy"
  | "trust"
  | "agency"
  | "commerce"
  | "access"
  | "accounts"
  | "invitations"
  | "collaborations"
  | "ai"
  | "gateways"
  | "signing"
  | "contracts"
  | "social"
  | "legal"
  | "shortlinks"
  | "mail"
  | "jobs"
  | "marketplace"
  | "collab_finance"
  | "homepage"
  | "landing"
  | "faq"
  | "site_stats"
  | "search"
  | "referrals"
  | "listings"
  | "kyc"
  | "tax"
  | "discounts"
  | "payouts"
  | "support"
  | "wallet"
  | "marketing"
  | "campaign_pages";

export const ADMIN_PERMISSION_GROUPS: {
  module: AdminModule;
  label: string;
  description: string;
  permissions: { id: AdminPermission; label: string; hint: string }[];
}[] = [
  {
    module: "banners",
    label: "Banners",
    description: "Landing hero, sponsored, card promo, and CTA banners",
    permissions: [
      { id: "banners.view", label: "View banners", hint: "Open the banners console" },
      { id: "banners.edit", label: "Edit banners", hint: "Update copy, CTAs, and uploads" },
    ],
  },
  {
    module: "cards",
    label: "Influencer cards",
    description: "Featured card sizing and per-creator feature toggles",
    permissions: [
      { id: "cards.view", label: "View cards CMS", hint: "Open the cards console" },
      { id: "cards.edit", label: "Edit cards CMS", hint: "Change globals and card flags" },
    ],
  },
  {
    module: "matching",
    label: "Managed matching",
    description: "Influencer opt-in, shortlist intros, and pipeline status",
    permissions: [
      { id: "matching.view", label: "View matching", hint: "See opt-ins and intro pipeline" },
      { id: "matching.manage_optins", label: "Manage opt-ins", hint: "Toggle influencer managed opt-in" },
      { id: "matching.create_intros", label: "Create intros", hint: "Deliver shortlist → create intro" },
      { id: "matching.advance_intros", label: "Advance intros", hint: "Move intro status / mark paid" },
    ],
  },
  {
    module: "intelligence",
    label: "Intelligence",
    description: "Audience snapshots, trends, and relationship signals",
    permissions: [
      { id: "intelligence.view", label: "View intelligence", hint: "Open the Insights tab on Managed matching" },
      { id: "intelligence.export", label: "Export intelligence", hint: "Download the JSON/CSV export" },
      { id: "intelligence.edit", label: "Edit intelligence notes", hint: "Team notes and watched specialties" },
    ],
  },
  {
    module: "billing",
    label: "Billing",
    description: "Plan payments on every gateway (Billing activity) and the Stripe billing settings on Providers",
    permissions: [
      { id: "billing.view", label: "View billing", hint: "Open Billing activity" },
      { id: "billing.edit", label: "Edit billing settings", hint: "Billing switches, Stripe checks, the price list and marking a bought campaign page refunded" },
      { id: "billing.confirm_charges", label: "Confirm plan payments", hint: "Confirm a plan payment by hand or check it with the gateway, which turns the paid plan on" },
    ],
  },
  {
    module: "plans",
    label: "Plan entitlements",
    description: "Plans, their features and limits, feature overrides and the member wording with plan numbers",
    permissions: [
      { id: "plans.view", label: "View plan limits", hint: "Open Plans & features" },
      { id: "plans.edit", label: "Edit plan limits", hint: "Change feature limits and record an audit entry" },
    ],
  },
  {
    module: "taxonomy",
    label: "Taxonomy",
    description: "Specialty tree, active state, and search synonyms",
    permissions: [
      { id: "taxonomy.view", label: "View taxonomy", hint: "Open specialties and synonyms" },
      { id: "taxonomy.edit", label: "Edit taxonomy", hint: "Enable specialties and add synonyms" },
    ],
  },
  {
    module: "trust",
    label: "Trust & disputes",
    description: "Ledger disputes. A decision records the next step and does not move the money.",
    permissions: [
      { id: "trust.view", label: "View trust", hint: "Open the ledger dispute queue" },
      { id: "trust.mediate", label: "Mediate disputes", hint: "Record a decision and add evidence" },
    ],
  },
  {
    module: "agency",
    label: "Agency",
    description: "Talent roster, campaigns, and joint portfolios",
    permissions: [
      { id: "agency.view", label: "View agency", hint: "Open agency ops console" },
      { id: "agency.manage", label: "Manage agency", hint: "Edit roster, campaigns, portfolios" },
    ],
  },
  {
    module: "commerce",
    label: "Collaboration fees",
    description: "Deal fee rules, the fee simulator and frozen fee snapshots, on Payment settings → Pricing & policies",
    permissions: [
      { id: "commerce.view", label: "View fee rules", hint: "See the deal fee rules" },
      { id: "commerce.manage", label: "Manage fee rules", hint: "Edit rules, run simulator, freeze snapshots" },
    ],
  },
  {
    module: "marketplace",
    label: "Deal money (marketplace)",
    description: "Money operations, Contract ledger, Deal rules, funded deals and milestone templates",
    permissions: [
      { id: "marketplace.view", label: "View deal money", hint: "Open payouts, prefund and milestone records" },
      { id: "marketplace.manage", label: "Manage deal money", hint: "Edit deal rules, templates, and the provider" },
    ],
  },
  {
    module: "collab_finance",
    label: "Collab finance",
    description: "Country routes, money exceptions and refunds, held cancellations and chargebacks",
    permissions: [
      {
        id: "collab_finance.view",
        label: "View collab finance",
        hint: "Open Country routes and the Exceptions and Refunds tabs on Money operations",
      },
      {
        id: "collab_finance.manage",
        label: "Manage collab finance",
        hint: "Edit country routes and the collaboration rules, except the dual-approval amount",
      },
      {
        id: "collab_finance.high_risk",
        label: "High-risk collab finance",
        hint: "Hold a cancellation, decide a chargeback and change the dual-approval amount. Asks for the admin's password each time",
      },
    ],
  },
  {
    module: "accounts",
    label: "Member accounts",
    description: "Influencer and business accounts, consent version, and password rules",
    permissions: [
      {
        id: "accounts.view",
        label: "View accounts",
        hint: "Open influencer and business account lists and consent settings",
      },
      {
        id: "accounts.edit",
        label: "Edit accounts",
        hint: "Suspend, change role or plan, and update account policy",
      },
      { id: "accounts.export", label: "Export accounts", hint: "Download the accounts CSV with members' personal details" },
      { id: "accounts.cleanup", label: "Test data clean-up", hint: "Open Test data clean-up and close, suspend or remove the ticked test records" },
    ],
  },
  {
    module: "invitations",
    label: "Invitations",
    description: "Claim links, templates, campaigns, and do-not-contact",
    permissions: [
      { id: "invitations.view", label: "View invitations", hint: "Open the outreach queue" },
      { id: "invitations.edit", label: "Edit invitations", hint: "Queue links, edit templates, suppress contacts" },
    ],
  },
  {
    module: "collaborations",
    label: "Collaborations",
    description: "The Proposals tab on Deals and the proposal rules on Plans & features",
    permissions: [
      { id: "collaborations.view", label: "View collaborations", hint: "Open proposal records" },
      { id: "collaborations.edit", label: "Edit collaborations", hint: "Change a proposal's status and the proposal rules" },
    ],
  },
  {
    module: "ai",
    label: "AI pipelines",
    description: "Model providers and which pipeline function each one serves",
    permissions: [
      { id: "ai.view", label: "View AI pipelines", hint: "Open providers and function assignments" },
      { id: "ai.edit", label: "Edit AI pipelines", hint: "Save API details and assign functions" },
    ],
  },
  {
    module: "gateways",
    label: "Payment gateways",
    description: "Gateway credentials and transaction fees on the Providers tab, and the default gateway",
    permissions: [
      { id: "gateways.view", label: "View gateways", hint: "Open the Providers tab and Country routes" },
      { id: "gateways.edit", label: "Edit gateways", hint: "Save gateway credentials and fees, set the default gateway and the ID-check vendor keys" },
    ],
  },
  {
    module: "signing",
    label: "Document signing",
    description: "How agreements are signed (in-app or DocuSign), on the Signing tab of Contracts",
    permissions: [
      { id: "signing.view", label: "View signing", hint: "Open the Signing tab on Contracts" },
      { id: "signing.edit", label: "Edit signing", hint: "Save API details" },
    ],
  },
  {
    module: "contracts",
    label: "Contract agreements",
    description: "Agreement template, stored PDFs, and messages kept on each contract",
    permissions: [
      { id: "contracts.view", label: "View contracts", hint: "Open any stored agreement. Signing and template edits stay on their own permissions." },
      { id: "contracts.templates", label: "Edit contract template", hint: "Change the agreement text and variables" },
      {
        id: "contracts.message",
        label: "Contract messages",
        hint: "Open the contract conversation. Super Admin has this until it is granted.",
      },
      {
        id: "contracts.manage",
        label: "Contract manager",
        hint: "Receive messages sent to the contract manager",
      },
      { id: "contracts.void", label: "Void agreements", hint: "Void an agreement (Deals and Contracts)" },
      { id: "contracts.delete", label: "Delete unused drafts", hint: "Delete an agreement draft that was never used" },
    ],
  },
  {
    module: "social",
    label: "Social networks",
    description: "Live account connections, follower and like sync, and the influencer terms",
    permissions: [
      { id: "social.view", label: "View social networks", hint: "Open network connections and the integration terms" },
      { id: "social.edit", label: "Edit social networks", hint: "Save API details and the terms influencers must accept" },
    ],
  },
  {
    module: "legal",
    label: "Legal documents",
    description: "Versioned terms and policies, publication, and the acceptance ledger",
    permissions: [
      { id: "legal.view", label: "View legal documents", hint: "Open the legal document manager" },
      { id: "legal.edit", label: "Edit legal documents", hint: "Draft, publish, supersede, and require re-acceptance" },
    ],
  },
  {
    module: "shortlinks",
    label: "Short links",
    description: "inflr.me domains, reserved slugs, suspensions, and abuse",
    permissions: [
      { id: "shortlinks.view", label: "View short links", hint: "Open domains, slugs, and audit events" },
      { id: "shortlinks.edit", label: "Edit short links", hint: "Reserve, suspend, and update domains" },
    ],
  },
  {
    module: "mail",
    label: "Email",
    description: "The mail connection, test sends, message templates and delivery health",
    permissions: [
      { id: "mail.view", label: "View email", hint: "Open Email" },
      { id: "mail.edit", label: "Edit email", hint: "Save SMTP and send a test" },
    ],
  },
  {
    module: "jobs",
    label: "Jobs",
    description: "Background jobs and scheduled checks",
    permissions: [
      { id: "jobs.view", label: "View jobs", hint: "Open the job list" },
      { id: "jobs.retry", label: "Retry jobs", hint: "Send a failed job again and run a scheduled check now" },
    ],
  },
  {
    module: "access",
    label: "Access control",
    description: "Create roles and admin users (typically Super Admin)",
    permissions: [
      { id: "access.manage_roles", label: "Manage roles", hint: "Create access levels / permission sets" },
      { id: "access.manage_users", label: "Manage users", hint: "Invite admins, set roles, enable/disable" },
      { id: "access.security", label: "Sign-in security", hint: "Turn the admin sign-in code on or off and reset an admin's authenticator" },
      { id: "access.audit", label: "Admin activity", hint: "Read the admin activity log and the recent activity on the admin home page" },
    ],
  },
  {
    module: "homepage",
    label: "Homepage",
    description: "Homepage sections, menus, categories, value proposition and public-page switches",
    permissions: [
      { id: "homepage.view", label: "View homepage settings", hint: "Open the homepage editors" },
      { id: "homepage.edit", label: "Edit homepage", hint: "Change sections, menus, value proposition and the live/sample switches" },
    ],
  },
  {
    module: "landing",
    label: "Landing pages",
    description: "Collaboration and business landing pages, and the identity labels on Taxonomy & search",
    permissions: [
      { id: "landing.view", label: "View landing pages", hint: "Open the landing page editors" },
      { id: "landing.edit", label: "Edit landing pages", hint: "Change landing copy and images" },
    ],
  },
  {
    module: "faq",
    label: "FAQ",
    description: "Public FAQ answers",
    permissions: [
      { id: "faq.view", label: "View FAQ", hint: "Open the FAQ editor" },
      { id: "faq.edit", label: "Edit FAQ", hint: "Add, change and remove answers" },
    ],
  },
  {
    module: "site_stats",
    label: "Site stats",
    description: "Audited footer counters",
    permissions: [
      { id: "site_stats.view", label: "View site stats", hint: "Open site stats" },
      { id: "site_stats.edit", label: "Edit site stats", hint: "Change and publish counters" },
    ],
  },
  {
    module: "search",
    label: "Search",
    description: "The search index on Taxonomy & search",
    permissions: [
      { id: "search.view", label: "View search settings", hint: "Open search settings" },
      { id: "search.edit", label: "Edit search", hint: "Change the host and rebuild the index" },
    ],
  },
  {
    module: "referrals",
    label: "Referrals",
    description: "Referral sign-up tracking on Marketing → Tracked links (no rewards)",
    permissions: [
      { id: "referrals.view", label: "View referrals", hint: "See referral registrations" },
      { id: "referrals.edit", label: "Edit referral tracking", hint: "Turn referral sign-up tracking on or off" },
    ],
  },
  {
    module: "listings",
    label: "Opportunity board",
    description: "Publish, hide or close member listings, and Influrios's own listings",
    permissions: [
      { id: "listings.view", label: "View listings", hint: "Open the opportunity board" },
      { id: "listings.edit", label: "Edit listings", hint: "Publish and change listings" },
    ],
  },
  {
    module: "kyc",
    label: "KYC",
    description: "Identity verification for influencer payouts",
    permissions: [
      { id: "kyc.view", label: "View KYC", hint: "Open KYC settings, statuses and submissions (not the uploaded files)" },
      { id: "kyc.documents", label: "Open KYC documents", hint: "Open uploaded ID, selfie and business documents" },
      { id: "kyc.review", label: "Review KYC", hint: "Approve or reject KYC, set requirements, override document and name checks" },
      {
        id: "kyc.sanctions_override",
        label: "Override sanctions matches",
        hint: "Clear or confirm a possible sanctions match so payouts can go ahead or stay stopped. The reviewer also needs Open KYC documents",
      },
    ],
  },
  {
    module: "tax",
    label: "Tax",
    description: "Country prices and tax rules on Pricing & policies, and the tax collected export",
    permissions: [
      { id: "tax.view", label: "View tax", hint: "See country prices and tax rules" },
      { id: "tax.edit", label: "Edit tax", hint: "Change country prices and tax rules" },
    ],
  },
  {
    module: "discounts",
    label: "Discount codes",
    description: "Plan and checkout discount codes",
    permissions: [
      { id: "discounts.view", label: "View discount codes", hint: "See codes and usage" },
      { id: "discounts.manage", label: "Manage discount codes", hint: "Issue and pause codes" },
    ],
  },
  {
    module: "payouts",
    label: "Payout releases",
    description: "Sending approved milestone payouts to influencers",
    permissions: [
      { id: "payouts.view", label: "View payout releases", hint: "See the release queue and log" },
      { id: "payouts.release", label: "Release payouts", hint: "Approve, send, retry and schedule payouts, and set release automation" },
    ],
  },
  {
    module: "support",
    label: "Support tickets",
    description: "Requests from the support page",
    permissions: [
      { id: "support.view", label: "View support tickets", hint: "Read tickets" },
      { id: "support.reply", label: "Reply to tickets", hint: "Reply, add notes, change status and assign" },
    ],
  },
  {
    module: "wallet",
    label: "Wallet passes",
    description: "Apple Wallet and Google Wallet credentials",
    permissions: [
      { id: "wallet.view", label: "View wallet passes", hint: "See setup status" },
      { id: "wallet.edit", label: "Edit wallet passes", hint: "Upload and remove credentials" },
    ],
  },
  {
    module: "marketing",
    label: "Marketing",
    description: "Marketing landing pages, tracked links, traffic, temporary and demo accounts and their emails",
    permissions: [
      { id: "marketing.view", label: "View marketing", hint: "Funnel, traffic, intake pages, temporary accounts and emails" },
      { id: "marketing.edit", label: "Edit marketing", hint: "Page copy, switches, retention days, offers, emails, tracked links and channels" },
      { id: "marketing.accounts", label: "Manage marketing accounts", hint: "Disable and delete temporary accounts, run the clean-up, and add, change or delete demo accounts" },
    ],
  },
  {
    module: "campaign_pages",
    label: "Campaign pages",
    description: "Member campaign pages: review queue, takedowns, limits and blocked links",
    permissions: [
      { id: "campaign_pages.view", label: "View campaign pages", hint: "Open campaign page settings, the page list and purchases" },
      { id: "campaign_pages.review", label: "Review campaign pages", hint: "Approve, reject and take down member pages" },
      { id: "campaign_pages.manage", label: "Manage campaign pages", hint: "Master switch, review rule, page and image limits, blocked button links" },
    ],
  },
];

export type AdminRole = {
  id: string;
  name: string;
  description: string;
  permissions: AdminPermission[];
  system?: boolean;
};

export type AdminUser = {
  id: string;
  email: string;
  name: string;
  roleId: string;
  passwordHash: string;
  passwordSalt: string;
  active: boolean;
  /** Bumped when role or active changes; must match the cookie stamp. */
  permissionVersion: number;
  /** Bound into the current setup link. A resend replaces it. */
  setupNonce?: string;
  createdAt: string;
  updatedAt: string;
};

export type AdminAuthStore = {
  roles: AdminRole[];
  users: AdminUser[];
};

/** Contract deletion is limited to the Super Admin role. Other admin levels cannot grant it. */
export function isSuperAdmin(session: { roleId?: string | null } | null | undefined) {
  return session?.roleId === "role_super";
}

export type AdminSession = {
  userId: string;
  email: string;
  name: string;
  roleId: string;
  roleName: string;
  permissions: AdminPermission[];
  exp: number;
  /** Optional for cookies minted before this field existed. */
  permissionVersion?: number;
  /** Marks an admin session token; any other signed token is refused as a session. */
  typ?: "admin-session";
};

const DATA_DIR = path.join(process.cwd(), "data");
const LEGACY_STORE_PATH = path.join(DATA_DIR, "admin-auth.json");
const LEGACY_MIGRATED_PATH = path.join(DATA_DIR, "admin-auth.json.migrated");
const COOKIE_NAME = ADMIN_SESSION_COOKIE;
/** Admin sign-ins last 12 hours (security review M4). */
const SESSION_HOURS = 12;

/** Map legacy coarse permissions → granular set (store migration). */
const LEGACY_PERMISSION_MAP: Record<string, AdminPermission[]> = {
  banners: ["banners.view", "banners.edit"],
  cards: ["cards.view", "cards.edit"],
  matching: [
    "matching.view",
    "matching.manage_optins",
    "matching.create_intros",
    "matching.advance_intros",
  ],
  intelligence: ["intelligence.view", "intelligence.export", "intelligence.edit"],
  billing: ["billing.view"],
  trust: ["trust.view", "trust.mediate"],
  agency: ["agency.view", "agency.manage"],
  commerce: ["commerce.view", "commerce.manage"],
  access: ["access.manage_roles", "access.manage_users"],
};

/** Every view permission. Sensitive reads (KYC files, accounts export, admin activity) are their own permissions. */
const READ_ONLY_PERMISSIONS: AdminPermission[] = ADMIN_PERMISSIONS.filter((permission) => permission.endsWith(".view"));

export const DEFAULT_ROLES: AdminRole[] = [
  {
    id: "role_super",
    name: "Super Admin",
    description: "Full access — every admin feature and access-control tools.",
    permissions: [...ADMIN_PERMISSIONS],
    system: true,
  },
  {
    id: "role_content",
    name: "Content Admin",
    description: "Homepage, landing pages, banners, FAQ, site stats, influencer cards and wallet passes.",
    permissions: [
      "banners.view",
      "banners.edit",
      "cards.view",
      "cards.edit",
      "taxonomy.view",
      "taxonomy.edit",
      "homepage.view",
      "homepage.edit",
      "landing.view",
      "landing.edit",
      "faq.view",
      "faq.edit",
      "site_stats.view",
      "site_stats.edit",
      "wallet.view",
      "wallet.edit",
    ],
    system: true,
  },
  {
    id: "role_ops",
    name: "Ops Admin",
    description: "Matching, intelligence, marketplace money, trust, KYC, support, agency and the campaign page review queue (no billing/access).",
    permissions: [
      "matching.view",
      "matching.manage_optins",
      "matching.create_intros",
      "matching.advance_intros",
      "intelligence.view",
      "intelligence.export",
      "intelligence.edit",
      "trust.view",
      "trust.mediate",
      "agency.view",
      "agency.manage",
      "commerce.view",
      "commerce.manage",
      "invitations.view",
      "invitations.edit",
      "collaborations.view",
      "collaborations.edit",
      "ai.view",
      "ai.edit",
      "signing.view",
      "signing.edit",
      "social.view",
      "social.edit",
      "legal.view",
      "legal.edit",
      "shortlinks.view",
      "shortlinks.edit",
      "mail.view",
      "mail.edit",
      "jobs.view",
      "jobs.retry",
      "marketplace.view",
      "marketplace.manage",
      "collab_finance.view",
      "collab_finance.manage",
      "collab_finance.high_risk",
      "listings.view",
      "listings.edit",
      "referrals.view",
      "referrals.edit",
      "support.view",
      "support.reply",
      "kyc.view",
      "kyc.review",
      "kyc.documents",
      "tax.view",
      "tax.edit",
      "discounts.view",
      "discounts.manage",
      "payouts.view",
      "payouts.release",
      "campaign_pages.view",
      "campaign_pages.review",
    ],
    system: true,
  },
  {
    id: "role_billing",
    name: "Billing Admin",
    description: "Plans and prices, billing activity and plan payments, and country payment gateways.",
    permissions: [
      "billing.view",
      "billing.edit",
      "billing.confirm_charges",
      "plans.view",
      "plans.edit",
      "gateways.view",
      "gateways.edit",
      "search.view",
      "search.edit",
      "discounts.view",
    ],
    system: true,
  },
  {
    id: "role_payments",
    name: "Payments Admin",
    description: "Marketplace ledger and payment gateways.",
    permissions: [
      "gateways.view",
      "gateways.edit",
      "marketplace.view",
      "marketplace.manage",
      "collab_finance.view",
      "collab_finance.manage",
      "collab_finance.high_risk",
      "payouts.view",
      "payouts.release",
      "kyc.view",
      "kyc.review",
      "kyc.documents",
      "tax.view",
      "tax.edit",
      "discounts.view",
      "discounts.manage",
      "search.view",
      "search.edit",
      "billing.edit",
      "billing.confirm_charges",
    ],
    system: true,
  },
  {
    id: "role_trust",
    name: "Trust Admin",
    description: "Ledger dispute decisions only.",
    permissions: ["trust.view", "trust.mediate"],
    system: true,
  },
  {
    id: "role_collab_finance",
    name: "Collab Finance Admin",
    description: "Corridors, collaboration ops, and high-risk money actions (with step-up).",
    permissions: [
      "collab_finance.view",
      "collab_finance.manage",
      "collab_finance.high_risk",
      "marketplace.view",
      "commerce.view",
      "trust.view",
      "kyc.view",
      "kyc.review",
      "kyc.documents",
      "tax.view",
      "tax.edit",
      "discounts.view",
      "discounts.manage",
      "payouts.view",
    ],
    system: true,
  },
  {
    id: "role_agency",
    name: "Agency Admin",
    description: "Agency roster, campaigns, and portfolios only.",
    permissions: ["agency.view", "agency.manage"],
    system: true,
  },
  {
    id: "role_marketing",
    name: "Marketing Admin",
    description: "Marketing pages, traffic and links, campaign pages, landing pages, homepage, short links and referrals.",
    permissions: [
      "marketing.view",
      "marketing.edit",
      "marketing.accounts",
      "campaign_pages.view",
      "campaign_pages.review",
      "campaign_pages.manage",
      "landing.view",
      "landing.edit",
      "homepage.view",
      "homepage.edit",
      "shortlinks.view",
      "shortlinks.edit",
      "referrals.view",
      "referrals.edit",
      "invitations.view",
    ],
    system: true,
  },
  {
    id: "role_support",
    name: "Support Admin",
    description: "Support tickets, with read access to accounts, KYC status, contracts and proposals.",
    permissions: [
      "support.view",
      "support.reply",
      "accounts.view",
      "kyc.view",
      "contracts.view",
      "collaborations.view",
    ],
    system: true,
  },
  {
    id: "role_contracts",
    name: "Contracts Admin",
    description: "Agreements, templates, contract messages, amendments and voiding (not deleting drafts).",
    permissions: [
      "contracts.view",
      "contracts.templates",
      "contracts.message",
      "contracts.manage",
      "contracts.void",
      "collaborations.view",
      "signing.view",
    ],
    system: true,
  },
  {
    id: "role_readonly",
    name: "Read-only (all areas)",
    description: "Can open every admin area without changing anything. KYC documents, the accounts export and admin activity stay separate.",
    permissions: READ_ONLY_PERMISSIONS,
    system: true,
  },
];

function sessionSecret(purpose: "admin-session" | "admin-mfa" | "admin-setup" = "admin-session") {
  return requirePurposeKey(purpose);
}

function hashPassword(password: string, salt: string) {
  return scryptSync(password, salt, 64).toString("hex");
}

function verifyPassword(password: string, salt: string, hash: string) {
  const next = hashPassword(password, salt);
  try {
    return timingSafeEqual(Buffer.from(next, "hex"), Buffer.from(hash, "hex"));
  } catch {
    return false;
  }
}

function signPayload(payload: string, purpose: "admin-session" | "admin-mfa" | "admin-setup" = "admin-session") {
  return createHmac("sha256", sessionSecret(purpose)).update(payload).digest("base64url");
}

function expandPermissions(raw: string[]): AdminPermission[] {
  const set = new Set<AdminPermission>();
  for (const p of raw) {
    if ((ADMIN_PERMISSIONS as readonly string[]).includes(p)) {
      set.add(p as AdminPermission);
      continue;
    }
    const mapped = LEGACY_PERMISSION_MAP[p];
    if (mapped) mapped.forEach((m) => set.add(m));
  }
  return [...set];
}

function normalizeStore(store: AdminAuthStore): AdminAuthStore {
  return {
    ...store,
    roles: store.roles.map((role) => ({
      ...role,
      permissions: expandPermissions(role.permissions as string[]),
    })),
    users: store.users.map((user) => ({
      ...user,
      permissionVersion:
        typeof user.permissionVersion === "number" && user.permissionVersion >= 1
          ? user.permissionVersion
          : 1,
      setupNonce: typeof user.setupNonce === "string" ? user.setupNonce : "",
    })),
  };
}

/**
 * Bootstrap credentials for an empty admin store. Never hardcode defaults —
 * public login must not reveal them, and production must fail closed without env.
 */
export function requireAdminBootstrapCredentials(
  env: NodeJS.ProcessEnv = process.env,
): { email: string; password: string } {
  const password = env.ADMIN_SUPER_PASSWORD?.trim() || "";
  const email = env.ADMIN_SUPER_EMAIL?.trim().toLowerCase() || "";
  if (!password) {
    throw new Error("ADMIN_SUPER_PASSWORD is required to bootstrap admin auth.");
  }
  if (!email) {
    throw new Error("ADMIN_SUPER_EMAIL is required to bootstrap admin auth.");
  }
  return { email, password };
}

function defaultStore(env: NodeJS.ProcessEnv = process.env): AdminAuthStore {
  const salt = randomBytes(16).toString("hex");
  const { email, password } = requireAdminBootstrapCredentials(env);
  return {
    roles: structuredClone(DEFAULT_ROLES),
    users: [
      {
        id: "user_super",
        email,
        name: "Super Admin",
        roleId: "role_super",
        passwordHash: hashPassword(password, salt),
        passwordSalt: salt,
        active: true,
        permissionVersion: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
  };
}

function roleFromDb(row: {
  id: string;
  name: string;
  description: string;
  system: boolean;
  permissions: string[];
}): AdminRole {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    system: row.system,
    permissions: expandPermissions(row.permissions),
  };
}

function userFromDb(row: {
  id: string;
  email: string;
  name: string;
  roleId: string;
  passwordHash: string;
  passwordSalt: string;
  active: boolean;
  permissionVersion?: number | null;
  setupNonce?: string | null;
  createdAt: Date;
  updatedAt: Date;
}): AdminUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    roleId: row.roleId,
    passwordHash: row.passwordHash,
    passwordSalt: row.passwordSalt,
    active: row.active,
    permissionVersion:
      typeof row.permissionVersion === "number" && row.permissionVersion >= 1
        ? row.permissionVersion
        : 1,
    setupNonce: row.setupNonce || "",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function loadStoreFromDb(): Promise<AdminAuthStore> {
  const [roles, users] = await Promise.all([
    prisma.adminRole.findMany({ orderBy: { name: "asc" } }),
    prisma.adminUser.findMany({ orderBy: { createdAt: "asc" } }),
  ]);
  return normalizeStore({
    roles: roles.map(roleFromDb),
    users: users.map(userFromDb),
  });
}

async function writeStoreToDb(store: AdminAuthStore) {
  const normalized = normalizeStore(store);
  await prisma.$transaction(async (tx) => {
    for (const role of normalized.roles) {
      await tx.adminRole.upsert({
        where: { id: role.id },
        create: {
          id: role.id,
          name: role.name,
          description: role.description,
          system: Boolean(role.system),
          permissions: role.permissions,
        },
        update: {
          name: role.name,
          description: role.description,
          system: Boolean(role.system),
          permissions: role.permissions,
        },
      });
    }
    for (const user of normalized.users) {
      await tx.adminUser.upsert({
        where: { id: user.id },
        create: {
          id: user.id,
          email: user.email,
          name: user.name,
          roleId: user.roleId,
          passwordHash: user.passwordHash,
          passwordSalt: user.passwordSalt,
          active: user.active,
          permissionVersion: user.permissionVersion,
          setupNonce: user.setupNonce || "",
          createdAt: new Date(user.createdAt),
          updatedAt: new Date(user.updatedAt),
        },
        update: {
          email: user.email,
          name: user.name,
          roleId: user.roleId,
          passwordHash: user.passwordHash,
          passwordSalt: user.passwordSalt,
          active: user.active,
          permissionVersion: user.permissionVersion,
          setupNonce: user.setupNonce || "",
          updatedAt: new Date(user.updatedAt),
        },
      });
    }
  });
}

async function syncSystemRolesDb() {
  for (const def of DEFAULT_ROLES) {
    await prisma.adminRole.upsert({
      where: { id: def.id },
      create: {
        id: def.id,
        name: def.name,
        description: def.description,
        system: true,
        permissions: [...def.permissions],
      },
      update: {
        name: def.name,
        description: def.description,
        system: true,
        permissions: [...def.permissions],
      },
    });
  }
}

async function readLegacyJsonStore(): Promise<AdminAuthStore | null> {
  try {
    const raw = await fs.readFile(LEGACY_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as AdminAuthStore;
    if (!parsed.roles?.length || !parsed.users?.length) return null;
    return normalizeStore(parsed);
  } catch {
    return null;
  }
}

async function markLegacyMigrated() {
  try {
    await fs.rename(LEGACY_STORE_PATH, LEGACY_MIGRATED_PATH);
  } catch {
    try {
      await fs.unlink(LEGACY_STORE_PATH);
    } catch {
      /* ignore */
    }
  }
}

/**
 * DB is authoritative. Empty tables import admin-auth.json once, else bootstrap
 * from ADMIN_SUPER_EMAIL / ADMIN_SUPER_PASSWORD (and DEFAULT_ROLES).
 */
async function ensureStore(): Promise<AdminAuthStore> {
  const userCount = await prisma.adminUser.count();
  if (userCount === 0) {
    const legacy = await readLegacyJsonStore();
    if (legacy) {
      await writeStoreToDb(legacy);
      await markLegacyMigrated();
    } else {
      await writeStoreToDb(defaultStore());
    }
  }
  await syncSystemRolesDb();
  return loadStoreFromDb();
}

async function saveStore(store: AdminAuthStore) {
  await writeStoreToDb(store);
}

export async function getAdminAuthStore() {
  return ensureStore();
}

export function encodeSession(session: AdminSession): string {
  const payload = Buffer.from(JSON.stringify({ ...session, typ: "admin-session" })).toString("base64url");
  const sig = signPayload(payload);
  return `${payload}.${sig}`;
}

const ADMIN_SETUP_MS = 7 * 24 * 60 * 60 * 1000;

/** Signed link an invited admin uses once to choose a password. */
export function issueAdminSetupToken(
  userId: string,
  permissionVersion: number,
  now = Date.now(),
  nonce = "",
) {
  const payload = Buffer.from(
    JSON.stringify({
      purpose: "admin-setup",
      userId,
      permissionVersion,
      nonce,
      exp: now + ADMIN_SETUP_MS,
    }),
  ).toString("base64url");
  return `${payload}.${signPayload(payload, "admin-setup")}`;
}

export function readAdminSetupToken(
  token: string | undefined | null,
  now = Date.now(),
): { userId: string; permissionVersion: number; nonce: string } | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = signPayload(payload, "admin-setup");
  try {
    const left = Buffer.from(sig);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  } catch {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      purpose?: string;
      userId?: string;
      permissionVersion?: number;
      nonce?: string;
      exp?: number;
    };
    if (data.purpose !== "admin-setup" || !data.userId || typeof data.permissionVersion !== "number") {
      return null;
    }
    if (!data.exp || now > data.exp) return null;
    return {
      userId: data.userId,
      permissionVersion: data.permissionVersion,
      nonce: typeof data.nonce === "string" ? data.nonce : "",
    };
  } catch {
    return null;
  }
}

export async function completeAdminSetup(token: string, password: string) {
  const parsed = readAdminSetupToken(token);
  if (!parsed) throw new Error("This setup link is invalid or expired.");
  if (password.trim().length < 10) throw new Error("Use at least 10 characters.");
  const store = await ensureStore();
  const user = store.users.find((u) => u.id === parsed.userId && u.active);
  if (
    !user ||
    user.permissionVersion !== parsed.permissionVersion ||
    (user.setupNonce || "") !== parsed.nonce
  ) {
    throw new Error("This setup link is invalid or expired.");
  }
  const salt = randomBytes(16).toString("hex");
  user.passwordSalt = salt;
  user.passwordHash = hashPassword(password, salt);
  user.setupNonce = randomBytes(9).toString("base64url");
  bumpPermissionVersion(user);
  await saveStore(store);
  return { id: user.id, email: user.email };
}

export function decodeSession(token: string | undefined | null): AdminSession | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = signPayload(payload);
  try {
    if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  } catch {
    return null;
  }
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as AdminSession;
    if (session.typ !== "admin-session" || !Array.isArray(session.permissions)) return null;
    if (!session.exp || Date.now() > session.exp) return null;
    session.permissions = expandPermissions(session.permissions as string[]);
    return session;
  } catch {
    return null;
  }
}

export async function loginAdmin(email: string, password: string): Promise<
  | { ok: true; token: string; session: AdminSession }
  | { ok: false; error: string }
> {
  const store = await ensureStore();
  const user = store.users.find((u) => u.email.toLowerCase() === email.toLowerCase() && u.active);
  if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
    return { ok: false, error: "Invalid email or password" };
  }
  // A missing role never falls back to another role's permissions.
  const role = store.roles.find((r) => r.id === user.roleId);
  if (!role) return { ok: false, error: "This admin has no access level. Ask a Super Admin to set one." };
  const session: AdminSession = {
    userId: user.id,
    email: user.email,
    name: user.name,
    roleId: role.id,
    roleName: role.name,
    permissions: expandPermissions(role.permissions as string[]),
    permissionVersion: user.permissionVersion,
    exp: Date.now() + SESSION_HOURS * 60 * 60 * 1000,
  };
  return { ok: true, token: encodeSession(session), session };
}

/** Sign the admin 2FA sign-in step with its own key: it can never pass as a session. */
export function signAdminPayload(payload: string) {
  return signPayload(payload, "admin-mfa");
}

/** A fresh session token for an active admin, issued after the second sign-in step succeeds. */
export async function adminSessionTokenFor(userId: string, permissionVersion: number) {
  const store = await ensureStore();
  const user = store.users.find((u) => u.id === userId && u.active);
  if (!user || user.permissionVersion !== permissionVersion) return null;
  const role = store.roles.find((r) => r.id === user.roleId);
  if (!role) return null;
  const session: AdminSession = {
    userId: user.id,
    email: user.email,
    name: user.name,
    roleId: role.id,
    roleName: role.name,
    permissions: expandPermissions(role.permissions as string[]),
    permissionVersion: user.permissionVersion,
    exp: Date.now() + SESSION_HOURS * 60 * 60 * 1000,
  };
  return { token: encodeSession(session), session };
}

/**
 * The session to set at the end of a sign-in. When Admin users > Sign-in security allows one device at a
 * time, it ends the admin's other sessions first (bumps permissionVersion), then issues the new one.
 */
export async function startAdminSession(userId: string, permissionVersion: number) {
  const issued = await adminSessionTokenFor(userId, permissionVersion);
  if (!issued) return null;
  const { oneDeviceAtATime } = await import("@/lib/session-policy");
  if (!(await oneDeviceAtATime())) return issued;
  await endAdminSessions(userId);
  const store = await ensureStore();
  const user = store.users.find((u) => u.id === userId);
  return user ? adminSessionTokenFor(userId, user.permissionVersion) : null;
}

/**
 * Re-check the signed cookie against live AdminUser / AdminRole.
 * Demote, deactivate, or a permissionVersion bump invalidates the session
 * without waiting for exp. Live role permissions replace the cookie copy.
 */
export function resolveAdminSession(
  decoded: AdminSession | null | undefined,
  store: AdminAuthStore,
): AdminSession | null {
  if (!decoded?.userId) return null;
  const user = store.users.find((u) => u.id === decoded.userId);
  if (!user || !user.active) return null;
  if (
    typeof decoded.permissionVersion === "number" &&
    decoded.permissionVersion !== user.permissionVersion
  ) {
    return null;
  }
  const role = store.roles.find((r) => r.id === user.roleId);
  if (!role) return null;
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    roleId: role.id,
    roleName: role.name,
    permissions: expandPermissions(role.permissions as string[]),
    permissionVersion: user.permissionVersion,
    exp: decoded.exp,
  };
}

export async function getAdminSession(): Promise<AdminSession | null> {
  const jar = await cookies();
  const decoded = decodeSession(jar.get(COOKIE_NAME)?.value);
  if (!decoded) return null;
  const store = await ensureStore();
  return resolveAdminSession(decoded, store);
}

export function hasPermission(
  session: AdminSession | null | undefined,
  permission: AdminPermission,
): boolean {
  return Boolean(session?.permissions.includes(permission));
}

/** Access levels and Admin users: any access permission except reading the activity log. */
export const ACCESS_ADMIN_PERMISSIONS: AdminPermission[] = ["access.manage_roles", "access.manage_users", "access.security"];

export function canOpenAccessAdmin(session: AdminSession | null | undefined): boolean {
  return ACCESS_ADMIN_PERMISSIONS.some((permission) => hasPermission(session, permission));
}

export function canAccessModule(
  session: AdminSession | null | undefined,
  module: AdminModule,
): boolean {
  if (!session) return false;
  const prefix = `${module}.`;
  return session.permissions.some((p) => p.startsWith(prefix));
}

/** Re-enter password for high-risk collab finance actions (Platform Spec §34 / Dev §20). */
export async function verifyAdminStepUp(
  session: AdminSession,
  password: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const store = await ensureStore();
  const user = store.users.find((u) => u.id === session.userId && u.active);
  if (!user) return { ok: false, error: "Admin session is no longer valid. Sign in again." };
  if (!password.trim()) {
    return { ok: false, error: "Re-enter your admin password to confirm this high-risk action." };
  }
  if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) {
    return { ok: false, error: "Password confirmation failed. Nothing was changed." };
  }
  return { ok: true };
}

/**
 * High-risk collab finance gate: requires `collab_finance.high_risk` + password step-up.
 * Super/payments roles that carry the permission can proceed after confirming password.
 */
export async function requireCollabFinanceHighRisk(
  session: AdminSession,
  password: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!hasPermission(session, "collab_finance.high_risk")) {
    return {
      ok: false,
      error: "This action needs the Collab finance · High-risk permission.",
    };
  }
  return verifyAdminStepUp(session, password);
}

export async function requireAdminSession(
  permission?: AdminPermission,
): Promise<AdminSession> {
  const session = await getAdminSession();
  if (!session) throw new AdminAuthError("unauthorized");
  if (permission && !hasPermission(session, permission)) {
    throw new AdminAuthError("forbidden");
  }
  return session;
}

export class AdminAuthError extends Error {
  constructor(public code: "unauthorized" | "forbidden") {
    super(code);
  }
}

export const ADMIN_COOKIE = COOKIE_NAME;

/** Secure only on HTTPS. The public site is served over HTTP, and a Secure cookie is dropped there. */
export function cookieIsSecure(forwardedProto: string | null | undefined) {
  const proto = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  return proto === "https";
}

export async function adminCookieOptions(maxAgeSeconds = SESSION_HOURS * 60 * 60) {
  const headerStore = await headers();
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: cookieIsSecure(headerStore.get("x-forwarded-proto")),
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

function assertDelegatedGrant(requested: readonly string[], actor: readonly string[] | undefined) {
  if (!actor) return;
  const outside = permissionsOutsideDelegation(expandPermissions([...requested]), expandPermissions([...actor]));
  if (outside.length) throw new Error("You cannot grant a permission you do not hold.");
}

export async function createAdminRole(input: {
  name: string;
  description: string;
  permissions: AdminPermission[];
  actorPermissions?: readonly string[];
}) {
  const store = await ensureStore();
  const permissions = expandPermissions(input.permissions);
  assertDelegatedGrant(permissions, input.actorPermissions);
  if (!permissions.length) throw new Error("Select at least one feature permission");
  const role: AdminRole = {
    id: `role_${randomBytes(4).toString("hex")}`,
    name: input.name.trim(),
    description: input.description.trim(),
    permissions,
  };
  store.roles.push(role);
  await saveStore(store);
  return role;
}

export async function updateAdminRole(input: {
  roleId: string;
  name: string;
  description: string;
  permissions: AdminPermission[];
  actorPermissions?: readonly string[];
}) {
  const store = await ensureStore();
  const role = store.roles.find((r) => r.id === input.roleId);
  if (!role) throw new Error("Role not found");
  if (role.system) throw new Error("System roles cannot be renamed or have permissions rewritten here");
  const permissions = expandPermissions(input.permissions);
  assertDelegatedGrant(permissions, input.actorPermissions);
  if (!permissions.length) throw new Error("Select at least one feature permission");
  role.name = input.name.trim();
  role.description = input.description.trim();
  role.permissions = permissions;
  // Force sessions on this role to re-auth after permission changes.
  for (const user of store.users) {
    if (user.roleId === role.id) bumpPermissionVersion(user);
  }
  await saveStore(store);
  return role;
}

export async function duplicateAdminRole(roleId: string, actorPermissions?: readonly string[]) {
  const store = await ensureStore();
  const source = store.roles.find((r) => r.id === roleId);
  if (!source) throw new Error("Role not found");
  return createAdminRole({
    name: `${source.name} (copy)`,
    description: source.description,
    permissions: [...source.permissions],
    actorPermissions,
  });
}

export async function createAdminUser(input: {
  email: string;
  name: string;
  password: string;
  roleId: string;
  actorPermissions?: readonly string[];
}) {
  const store = await ensureStore();
  const email = input.email.trim().toLowerCase();
  if (store.users.some((u) => u.email === email)) {
    throw new Error("Email already exists");
  }
  const role = store.roles.find((r) => r.id === input.roleId);
  if (!role) throw new Error("Unknown role");
  assertDelegatedGrant(role.permissions, input.actorPermissions);
  const salt = randomBytes(16).toString("hex");
  const user: AdminUser = {
    id: `user_${randomBytes(4).toString("hex")}`,
    email,
    name: input.name.trim(),
    roleId: input.roleId,
    passwordHash: hashPassword(input.password, salt),
    passwordSalt: salt,
    active: true,
    permissionVersion: 1,
    setupNonce: randomBytes(9).toString("base64url"),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  store.users.push(user);
  await saveStore(store);
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    roleId: user.roleId,
    permissionVersion: user.permissionVersion,
    setupNonce: user.setupNonce || "",
  };
}

/** Issue a fresh setup link and retire every earlier link for this admin. */
export async function reissueAdminSetup(userId: string) {
  const store = await ensureStore();
  const user = store.users.find((u) => u.id === userId);
  if (!user) throw new Error("User not found");
  if (!user.active) throw new Error("Restore this admin before sending a new setup link.");
  user.setupNonce = randomBytes(9).toString("base64url");
  user.updatedAt = new Date().toISOString();
  await saveStore(store);
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    roleId: user.roleId,
    permissionVersion: user.permissionVersion,
    setupNonce: user.setupNonce,
    token: issueAdminSetupToken(user.id, user.permissionVersion, Date.now(), user.setupNonce),
  };
}

/** Admin sign-out ends the session on the server too: a copied cookie stops working. */
export async function endAdminSessions(userId: string) {
  const store = await ensureStore();
  const user = store.users.find((u) => u.id === userId);
  if (!user) return;
  bumpPermissionVersion(user);
  await saveStore(store);
}

function bumpPermissionVersion(user: AdminUser) {
  user.permissionVersion = (user.permissionVersion || 1) + 1;
  user.updatedAt = new Date().toISOString();
}

export async function setAdminUserActive(userId: string, active: boolean) {
  const store = await ensureStore();
  const user = store.users.find((u) => u.id === userId);
  if (!user) throw new Error("User not found");
  if (lastSuperAdminRemovalBlocked(store.users, userId, { roleId: user.roleId, active })) {
    throw new Error("Cannot remove the last Super Admin");
  }
  user.active = active;
  bumpPermissionVersion(user);
  await saveStore(store);
}

export async function updateAdminUserRole(
  userId: string,
  roleId: string,
  actorPermissions?: readonly string[],
) {
  const store = await ensureStore();
  const user = store.users.find((u) => u.id === userId);
  if (!user) throw new Error("User not found");
  const role = store.roles.find((r) => r.id === roleId);
  if (!role) throw new Error("Unknown role");
  if (lastSuperAdminRemovalBlocked(store.users, userId, { roleId, active: user.active })) {
    throw new Error("Cannot remove the last Super Admin");
  }
  assertDelegatedGrant(role.permissions, actorPermissions);
  user.roleId = roleId;
  bumpPermissionVersion(user);
  await saveStore(store);
}

export function permissionLabel(p: AdminPermission | string) {
  for (const group of ADMIN_PERMISSION_GROUPS) {
    const found = group.permissions.find((x) => x.id === p);
    if (found) return found.label;
  }
  return String(p);
}

export function moduleLabel(module: AdminModule) {
  return ADMIN_PERMISSION_GROUPS.find((g) => g.module === module)?.label ?? module;
}
