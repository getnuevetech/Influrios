import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(path, "utf8");

describe("collaboration ops page is gone, its rules live where they are used", () => {
  it("old page only redirects", () => {
    const page = read("src/app/admin/collaboration-ops/page.tsx");
    assert.match(page, /requireAdminPage\("collab_finance"\)/);
    assert.match(page, /redirect\("\/admin\/marketplace\?tab=exceptions"\)/);
  });

  it("each rule part has a home page", () => {
    assert.match(read("src/app/admin/trust/page.tsx"), /<CollabRulesForm part="dual"/);
    assert.match(read("src/app/admin/plans/page.tsx"), /<CollabRulesForm part="mentorship"/);
    assert.match(read("src/app/admin/guests/page.tsx"), /<CollabRulesForm part="guest"/);
    assert.match(read("src/app/admin/marketplace-listings/page.tsx"), /<CollabRulesForm part="expire"/);
    assert.match(read("src/app/admin/jobs/page.tsx"), /action={actionRunSweepNow}/);
  });

  it("sidebar no longer links to it and each save touches only its part", () => {
    assert.equal(read("src/app/admin/layout.tsx").includes("/admin/collaboration-ops"), false);
    const actions = read("src/app/admin/collaboration-ops/actions.ts");
    assert.equal(actions.includes("actionSaveCollabControlPlane"), false);
    assert.match(actions, /requireCollabFinanceHighRisk/);
  });
});
