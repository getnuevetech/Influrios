import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { prisma } from "@/lib/db";
import { moderateListing } from "@/lib/marketplace-listings";

async function dbReady() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

describe("Opportunity board is moderation only", () => {
  it("admin can no longer edit or re-own a listing someone else wrote", () => {
    const actions = readFileSync("src/app/admin/marketplace-listings/actions.ts", "utf8");
    assert.equal(actions.includes("actionSaveCreatorOpportunity"), false);
    assert.match(actions, /A business wrote this listing/);
    assert.match(actions, /workspaceId: null/);
    const page = readFileSync("src/app/admin/marketplace-listings/page.tsx", "utf8");
    assert.equal(page.includes('name="workspaceId"'), false);
    assert.match(page, /<OwnerListing/);
  });

  it("hide needs a reason, changes only the status and is logged", async (t) => {
    if (!(await dbReady())) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const row = await prisma.marketplaceBusinessRequest.create({
      data: {
        id: `req-mod-${stamp}`,
        brand: `Brand ${stamp}`,
        category: "beauty",
        budget: "$1K",
        location: "USA",
        tags: [],
        summary: "Owner text that must not change",
        lookingFor: "creators",
        status: "published",
        sortOrder: 1,
        publishedAt: new Date(),
      },
    });
    const refused = await moderateListing({ kind: "request", id: row.id, action: "hide", reason: "no", actor: "a@example.com" });
    assert.equal(refused.ok, false);
    const done = await moderateListing({ kind: "request", id: row.id, action: "hide", reason: "Budget has no currency", actor: "a@example.com" });
    assert.equal(done.ok, true);
    const after = await prisma.marketplaceBusinessRequest.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(after.status, "draft");
    assert.equal(after.summary, "Owner text that must not change");
    const log = await prisma.auditLog.findFirst({ where: { objectId: row.id, action: "listing.hide" } });
    assert.ok(log);
    await prisma.auditLog.deleteMany({ where: { objectId: row.id } });
    await prisma.marketplaceBusinessRequest.delete({ where: { id: row.id } });
  });
});
