/**
 * Admin access coverage: every admin page, server action and route is behind the access system, every permission
 * is in the role editor, and the system roles only hold real permissions. A new admin surface without a check fails here.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  ACCESS_ADMIN_PERMISSIONS,
  ADMIN_PERMISSIONS,
  ADMIN_PERMISSION_GROUPS,
  DEFAULT_ROLES,
  canOpenAccessAdmin,
  type AdminSession,
} from "./admin-auth";
import { dashboardQuickLinks, dashboardVisibility } from "./admin-dashboard-access";
import { activityArea, activityHref, activityWhere, parseActivityFilters } from "./admin-activity";

const ROOT = path.join(process.cwd(), "src");
const ADMIN_DIR = path.join(ROOT, "app", "admin");

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");
const read = (file: string) => readFileSync(file, "utf8");
const adminFiles = walk(ADMIN_DIR);

const PAGE_GUARDS = [
  "requireAdminPage(",
  "requireAnyAdminModule(",
  "requireAdminPermissionPage(",
  "requireAdminSession(",
  "canOpenAccessAdmin(",
];

/** Pages that are reached before or without an access level. */
const PUBLIC_ADMIN_PAGES = new Set([
  "app/admin/login/page.tsx",
  "app/admin/login/verify/page.tsx",
  "app/admin/setup/page.tsx",
]);

/** Pages for every signed-in admin: the home page (tiles follow permissions) and their own sign-in security. */
const ANY_ADMIN_PAGES = new Set(["app/admin/page.tsx", "app/admin/security/page.tsx"]);

/** Actions that sign in, sign out or manage the admin's own authenticator. */
const SESSION_ACTIONS = new Set([
  "actionAdminLogin",
  "actionAdminLogout",
  "actionCompleteAdminSetup",
  "actionAdminMfaVerify",
  "actionConfirmMyAuthenticator",
  "actionRemoveMyAuthenticator",
]);

const ACTION_CHECK = /requireAdminAction\("|requireAdminSession\("|hasPermission\(session, "|canIssue\(session\)|await gate\(|sanctionsAdmin\(|requireCollabFinanceHighRisk\(|await import\("@\/app\/admin\/[^"]+"\)/;

function exportedActions(source: string) {
  const out: { name: string; body: string }[] = [];
  const pattern = /export\s+async\s+function\s+(\w+)/g;
  const matches = [...source.matchAll(pattern)];
  matches.forEach((match, index) => {
    const end = index + 1 < matches.length ? matches[index + 1].index : source.length;
    out.push({ name: match[1], body: source.slice(match.index, end) });
  });
  return out;
}

describe("admin permission catalog and role editor", () => {
  it("lists every permission in exactly one role editor group, under its own module", () => {
    const seen = new Map<string, number>();
    for (const group of ADMIN_PERMISSION_GROUPS) {
      for (const permission of group.permissions) {
        assert.ok(permission.id.startsWith(`${group.module}.`), `${permission.id} sits in the ${group.module} group`);
        seen.set(permission.id, (seen.get(permission.id) ?? 0) + 1);
        assert.ok(permission.label.trim() && permission.hint.trim(), `${permission.id} has a label and hint`);
      }
    }
    for (const permission of ADMIN_PERMISSIONS) {
      assert.equal(seen.get(permission), 1, `${permission} appears once in the role editor`);
    }
    assert.equal(seen.size, ADMIN_PERMISSIONS.length, "the role editor lists no unknown permission");
  });

  it("gives every module a page to land on and a role editor bucket", () => {
    const guard = read(path.join(ADMIN_DIR, "guard.ts"));
    const editor = read(path.join(ROOT, "components", "admin-access-levels-ui.tsx"));
    for (const group of ADMIN_PERMISSION_GROUPS) {
      assert.match(guard, new RegExp(`\\b${group.module}: "/admin/`), `${group.module} has a landing page`);
      assert.match(editor, new RegExp(`"${group.module}"`), `${group.module} is placed in a role editor bucket`);
    }
  });

  it("drops the dead payments permissions everywhere", () => {
    assert.ok(!(ADMIN_PERMISSIONS as readonly string[]).includes("payments.view"));
    assert.ok(!(ADMIN_PERMISSIONS as readonly string[]).includes("payments.manage"));
    for (const role of DEFAULT_ROLES) {
      assert.ok(!role.permissions.some((permission) => permission.startsWith("payments.")), role.name);
    }
  });

  it("keeps system roles to real permissions, and Super Admin to all of them", () => {
    const known = new Set<string>(ADMIN_PERMISSIONS);
    for (const role of DEFAULT_ROLES) {
      for (const permission of role.permissions) assert.ok(known.has(permission), `${role.name}: ${permission}`);
    }
    const superRole = DEFAULT_ROLES.find((role) => role.id === "role_super");
    assert.deepEqual([...(superRole?.permissions ?? [])].sort(), [...ADMIN_PERMISSIONS].sort());
  });

  it("leaves only access control, account changes, draft deletes and sanctions overrides to Super Admin", () => {
    const held = new Set(DEFAULT_ROLES.filter((role) => role.id !== "role_super").flatMap((role) => role.permissions));
    const onlySuper = ADMIN_PERMISSIONS.filter((permission) => !held.has(permission));
    assert.deepEqual(onlySuper.sort(), [
      "access.audit",
      "access.manage_roles",
      "access.manage_users",
      "access.security",
      "accounts.cleanup",
      "accounts.edit",
      "accounts.export",
      "contracts.delete",
      "kyc.sanctions_override",
    ]);
  });

  it("keeps Read-only (all areas) to view permissions only", () => {
    const readOnly = DEFAULT_ROLES.find((role) => role.id === "role_readonly");
    assert.ok(readOnly);
    assert.ok(readOnly.permissions.every((permission) => permission.endsWith(".view")));
    assert.ok(!readOnly.permissions.includes("kyc.documents"));
    assert.ok(!readOnly.permissions.includes("accounts.export"));
    assert.ok(!readOnly.permissions.includes("access.audit"));
    assert.equal(readOnly.permissions.length, ADMIN_PERMISSIONS.filter((permission) => permission.endsWith(".view")).length);
  });

  it("adds the approved system roles", () => {
    const byId = new Map(DEFAULT_ROLES.map((role) => [role.id, role.permissions]));
    assert.ok(byId.get("role_billing")?.includes("plans.edit"));
    assert.ok(byId.get("role_billing")?.includes("billing.confirm_charges"));
    assert.ok(byId.get("role_marketing")?.includes("campaign_pages.manage"));
    assert.ok(byId.get("role_support")?.includes("support.reply"));
    assert.ok(byId.get("role_contracts")?.includes("contracts.void"));
    assert.ok(!byId.get("role_contracts")?.includes("contracts.delete"));
    assert.ok(byId.get("role_ops")?.includes("campaign_pages.review"));
  });

  it("opens Access levels and Admin users for access managers, not for activity readers", () => {
    const session = (permissions: string[]) => ({ permissions }) as unknown as AdminSession;
    assert.equal(canOpenAccessAdmin(session(["access.audit"])), false);
    for (const permission of ACCESS_ADMIN_PERMISSIONS) assert.equal(canOpenAccessAdmin(session([permission])), true);
  });
});

describe("every admin surface checks access", () => {
  it("guards every admin page", () => {
    const pages = adminFiles.filter((file) => file.endsWith("page.tsx"));
    assert.ok(pages.length > 70);
    for (const file of pages) {
      const name = rel(file);
      if (PUBLIC_ADMIN_PAGES.has(name)) continue;
      const source = read(file);
      if (ANY_ADMIN_PAGES.has(name)) {
        assert.match(source, /getAdminSession\(\)/, name);
        continue;
      }
      const redirectOnly = /export default (async )?function \w+\([^)]*\)[^{]*\{\s*redirect\(/.test(source) ||
        /^\s*redirect\(paymentSettingsHref/m.test(source);
      const guarded = PAGE_GUARDS.some((guard) => source.includes(guard)) ||
        (name === "app/admin/payment-settings/page.tsx" && source.includes("visiblePaymentSettingsSections("));
      assert.ok(guarded || redirectOnly, `${name} has no access check`);
    }
  });

  it("checks an exact permission in every admin server action", () => {
    const actionFiles = adminFiles.filter((file) => /actions?[\w-]*\.ts$/.test(file) && read(file).startsWith('"use server"'));
    assert.ok(actionFiles.length > 40);
    for (const file of actionFiles) {
      for (const action of exportedActions(read(file))) {
        if (SESSION_ACTIONS.has(action.name)) continue;
        assert.match(action.body, ACTION_CHECK, `${rel(file)} ${action.name} has no permission check`);
      }
    }
  });

  it("keeps member actions out of the admin folder", () => {
    for (const file of adminFiles.filter((name) => name.endsWith(".ts"))) {
      assert.ok(!read(file).includes("getAccountSession"), `${rel(file)} uses a member session`);
    }
  });

  it("checks a permission in every admin route and admin API", () => {
    const routes = [
      ...adminFiles.filter((file) => file.endsWith("route.ts")),
      path.join(ROOT, "app", "api", "admin-campaign-assets", "[id]", "route.ts"),
    ];
    for (const file of routes) {
      assert.match(read(file), /hasPermission\(|canAccessModule\(|requireAdminPage\(/, `${rel(file)} has no access check`);
    }
  });

  it("puts every admin menu link under a module or a permission", () => {
    const layout = read(path.join(ADMIN_DIR, "layout.tsx"));
    const links = [...layout.matchAll(/\{\s*href: "([^"]+)",([^}]*)\}/g)];
    assert.ok(links.length > 50);
    for (const [, href, rest] of links) {
      assert.match(rest, /module: "|anyModules: \[|permission: /, `${href} in the admin menu`);
    }
    assert.match(layout, /href: "\/admin\/activity", label: "Admin activity", permission: "access.audit"/);
    assert.match(layout, /href: "\/admin\/cleanup", label: "Test data clean-up", permission: "accounts.cleanup"/);
  });
});

describe("narrowed permissions", () => {
  const source = (file: string) => read(path.join(ROOT, file));
  const checks = (file: string, action: string) =>
    exportedActions(source(file)).find((row) => row.name === action)?.body ?? "";

  it("moves Campaign pages off Marketing", () => {
    const file = "app/admin/marketing/campaign-pages/actions.ts";
    assert.match(checks(file, "actionSaveCampaignSettings"), /requireAdminAction\("campaign_pages\.manage"\)/);
    assert.match(checks(file, "actionDecideCampaignReview"), /requireAdminAction\("campaign_pages\.review"\)/);
    assert.match(checks(file, "actionTakedownCampaignPage"), /requireAdminAction\("campaign_pages\.review"\)/);
    assert.match(checks(file, "actionSaveCampaignPlan"), /requireAdminAction\("plans\.edit"\)/);
    assert.match(checks(file, "actionMarkCampaignCreditRefunded"), /requireAdminAction\("billing\.edit"\)/);
    assert.match(source("app/admin/marketing/campaign-pages/page.tsx"), /requireAdminPage\("campaign_pages"\)/);
    assert.match(source("app/admin/marketing/campaign-pages/list/page.tsx"), /requireAdminPage\("campaign_pages"\)/);
    assert.match(source("app/api/admin-campaign-assets/[id]/route.ts"), /canAccessModule\(admin, "campaign_pages"\)/);
  });

  it("puts account deletes behind Manage marketing accounts", () => {
    for (const action of ["actionDisableMarketingAccount", "actionDeleteMarketingAccount", "actionRunMarketingSweep"]) {
      assert.match(checks("app/admin/marketing/actions.ts", action), /requireAdminAction\("marketing\.accounts"\)/, action);
    }
    for (const action of exportedActions(source("app/admin/marketing/demo-accounts/actions.ts"))) {
      assert.match(action.body, /requireAdminAction\("marketing\.accounts"\)/, action.name);
    }
  });

  it("splits clean-up, export, KYC files and plan payment confirmation", () => {
    assert.match(checks("app/admin/cleanup/actions.ts", "actionApplyCleanup"), /requireAdminAction\("accounts\.cleanup"\)/);
    assert.match(source("app/admin/cleanup/page.tsx"), /requireAdminPermissionPage\("accounts\.cleanup"/);
    assert.match(source("app/admin/accounts/export/route.ts"), /hasPermission\(session, "accounts\.export"\)/);
    assert.match(source("app/admin/kyc/file/[documentId]/route.ts"), /hasPermission\(session, "kyc\.documents"\)/);
    assert.match(source("app/admin/kyc/business-file/[documentId]/route.ts"), /hasPermission\(session, "kyc\.documents"\)/);
    assert.match(checks("app/admin/billing/actions.ts", "actionConfirmPlanCharge"), /requireAdminAction\("billing\.confirm_charges"\)/);
    assert.match(checks("app/admin/billing/actions.ts", "actionPauseAnnualCode"), /requireAdminAction\("discounts\.manage"\)/);
  });

  it("checks the right permission on exports, analytics and contract PDFs", () => {
    assert.match(source("app/admin/payment-settings/tax-export/route.ts"), /hasPermission\(session, "tax\.view"\)/);
    assert.match(source("app/admin/marketing/waitlist/export/route.ts"), /hasPermission\(session, "marketing\.view"\)/);
    assert.match(source("app/api/short-links/[id]/analytics/route.ts"), /hasPermission\(admin, "shortlinks\.view"\)/);
    assert.match(source("app/collaboration/contracts/[id]/pdf/route.ts"), /hasPermission\(admin, "contracts\.view"\)/);
    assert.doesNotMatch(source("app/collaboration/contracts/[id]/pdf/route.ts"), /startsWith\("contracts\."\)/);
  });

  it("shows the amendment form only to admins the action accepts", () => {
    const page = source("app/admin/deals/[id]/page.tsx");
    assert.match(page, /const canAmend = hasPermission\(session, "contracts\.manage"\);/);
    assert.match(page, /const canOpenAgreement = hasPermission\(session, "contracts\.view"\);/);
  });
});

describe("admin home page tiles", () => {
  it("shows a Content admin no money, KYC, disputes or activity", () => {
    const content = DEFAULT_ROLES.find((role) => role.id === "role_content")?.permissions ?? [];
    const show = dashboardVisibility(content);
    assert.deepEqual(
      { money: show.money, kyc: show.kyc, disputes: show.disputes, activity: show.activity, signups: show.signups },
      { money: false, kyc: false, disputes: false, activity: false, signups: false },
    );
    assert.deepEqual(
      dashboardQuickLinks(content).map((link) => link.href),
      ["/admin/banners", "/admin/homepage"],
    );
  });

  it("shows a Super Admin everything", () => {
    const show = dashboardVisibility([...ADMIN_PERMISSIONS]);
    assert.ok(Object.values(show).every(Boolean));
    assert.equal(dashboardQuickLinks([...ADMIN_PERMISSIONS]).length, 6);
  });

  it("ties recent activity to Admin activity only", () => {
    assert.equal(dashboardVisibility(["accounts.view", "marketplace.view"]).activity, false);
    assert.equal(dashboardVisibility(["access.audit"]).activity, true);
  });
});

describe("admin activity filters", () => {
  it("reads the area from the action prefix", () => {
    assert.equal(activityArea("access.role_update"), "access");
    assert.equal(activityArea("funding_released"), "funding");
    assert.equal(activityArea("admin.login"), "admin");
  });

  it("ignores bad input and keeps filters in page links", () => {
    const filters = parseActivityFilters({ area: "Access", from: "2026-12-01", to: "nope", page: "-3", actor: " a@b.co " });
    assert.deepEqual(filters, { actor: "a@b.co", area: "access", q: "", from: "2026-12-01", to: "", page: 1 });
    assert.equal(activityHref(filters, 2), "/admin/activity?actor=a%40b.co&area=access&from=2026-12-01&page=2");
    assert.equal(parseActivityFilters({ area: "x'; drop" }).area, "");
  });

  it("includes the whole last day", () => {
    const where = activityWhere(parseActivityFilters({ from: "2026-12-01", to: "2026-12-14" })) as {
      AND: { createdAt?: { gte: Date; lt: Date } }[];
    };
    const range = where.AND.find((row) => row.createdAt)?.createdAt;
    assert.equal(range?.gte.toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal(range?.lt.toISOString(), "2026-12-15T00:00:00.000Z");
  });
});
