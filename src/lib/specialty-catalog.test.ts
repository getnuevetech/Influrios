import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { prisma } from "@/lib/db";
import { addSpecialty, renameSpecialty } from "@/lib/directory";
import { getSpecialtyCatalog, specialtySlugFromName } from "@/lib/specialty-catalog";

async function dbReady() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

describe("Specialties added and renamed on Taxonomy & search", () => {
  it("makes stable link names from the shown name", () => {
    assert.equal(specialtySlugFromName("Food & Drink"), "food-and-drink");
    assert.equal(specialtySlugFromName("  Café Culture! "), "cafe-culture");
  });

  it("member pickers read the live list, not the built-in one", () => {
    for (const file of ["src/app/global-collab/view.tsx", "src/app/campaign-brief/view.tsx", "src/app/collab-ideas/view.tsx", "src/app/get-your-card/view.tsx", "src/app/claim/publish/[draftId]/page.tsx"]) {
      const src = readFileSync(file, "utf8");
      assert.equal(src.includes("SPECIALTY_TAXONOMY"), false, file);
      assert.match(src, /getSpecialtyCatalog\(\)/, file);
    }
    assert.match(readFileSync("prisma/seed.ts", "utf8"), /specialty\.upsert\(\{[\s\S]*?update: \{\}/);
  });

  it("identity labels are a Taxonomy tab and the old page sends admins there", () => {
    const page = readFileSync("src/app/admin/taxonomy/page.tsx", "utf8");
    assert.match(page, /id: "identity", label: "Identity labels"/);
    assert.match(page, /<IdentityLabels/);
    assert.match(readFileSync("src/app/admin/influencer-identity/page.tsx", "utf8"), /redirect\("\/admin\/taxonomy\?tab=identity"\)/);
    assert.match(readFileSync("src/app/admin/landing/actions.ts", "utf8"), /\/admin\/taxonomy\?tab=identity&saved=1/);
  });

  it("adds a sub-specialty, renames it, keeps its slug and shows it in the live list", async (t) => {
    if (!(await dbReady())) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const parent = await addSpecialty({ actor: "test", name: `Test parent ${stamp}` });
    const child = await addSpecialty({ actor: "test", name: `Test child ${stamp}`, parentSlug: parent.slug });
    try {
      await assert.rejects(addSpecialty({ actor: "test", name: `Test child ${stamp}`, parentSlug: parent.slug }), /already exists/);
      await assert.rejects(addSpecialty({ actor: "test", name: `Nested ${stamp}`, parentSlug: child.slug }), /top-level/);
      const renamed = await renameSpecialty({ actor: "test", slug: child.slug, name: `Renamed child ${stamp}` });
      assert.equal(renamed.slug, child.slug);
      const catalog = await getSpecialtyCatalog();
      const row = catalog.find((item) => item.slug === parent.slug);
      assert.ok(row, "new parent is listed");
      assert.deepEqual(row.children, [{ slug: child.slug, name: `Renamed child ${stamp}` }]);
    } finally {
      await prisma.specialty.deleteMany({ where: { id: { in: [child.id, parent.id] } } });
    }
  });
});
