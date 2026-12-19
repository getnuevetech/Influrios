import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(path, "utf8");

describe("Money operations joins Payouts & releases and Finance", () => {
  it("one page with Releases, Exceptions and Refunds tabs", () => {
    const page = read("src/app/admin/marketplace/page.tsx");
    assert.match(page, /Money operations/);
    for (const id of ["releases", "exceptions", "refunds"]) assert.match(page, new RegExp(`id: "${id}"`));
    assert.match(page, /requireAnyAdminModule\(\["marketplace", "payouts", "collab_finance"\]\)/);
    assert.match(page, /<MoneyExceptions/);
    assert.match(page, /<MoneyRefunds/);
  });

  it("old Finance URL forwards to the right tab and the sidebar has one entry", () => {
    const finance = read("src/app/admin/finance/page.tsx");
    assert.match(finance, /query\.settlement \|\| query\.queued \? "refunds" : "exceptions"/);
    const layout = read("src/app/admin/layout.tsx");
    assert.equal(layout.includes('href: "/admin/finance"'), false);
    assert.match(layout, /label: "Money operations"/);
  });

  it("money actions return to Money operations, not Finance", () => {
    for (const file of ["src/app/admin/marketplace/actions.ts", "src/app/payments/standard-actions.ts"]) {
      assert.equal(read(file).includes("/admin/finance"), false, file);
    }
  });

  it("revenue-share wording is gone", () => {
    assert.equal(read("src/app/admin/marketplace/page.tsx").includes("Revenue-share"), false);
  });
});
