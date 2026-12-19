import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { prisma } from "@/lib/db";
import { JOBS_PAGE_SIZE, listJobs, runSweepNow } from "@/lib/jobs";

async function dbReady() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

describe("Jobs page filters, paging and Run now", () => {
  it("every scheduled-check card has its own Run now and the old button rows are gone", () => {
    const page = readFileSync("src/app/admin/jobs/page.tsx", "utf8");
    assert.match(page, /sweeps\.map[\s\S]*action={actionRunSweepNow}[\s\S]*name="kind" value={sweep\.kind}/);
    assert.match(page, /name="status"/);
    assert.match(page, /Page {list\.page} of {list\.pages}/);
    assert.equal(page.includes("RunDealChecksNow"), false);
    assert.equal(page.includes("CloseApplicationsNow"), false);
    assert.match(readFileSync("src/app/admin/jobs/actions.ts", "utf8"), /requireAdminAction\("jobs\.retry"\)[\s\S]*runSweepNow\(kind\)/);
  });

  it("refuses a kind that is not a scheduled check", async () => {
    assert.deepEqual(await runSweepNow("verification_email"), { ok: false, error: "Unknown scheduled check." });
  });

  it("filters by kind and status, pages, and hides successful checks by default", async (t) => {
    if (!(await dbReady())) return t.skip("no database");
    const kind = `test_kind_${Date.now().toString(36)}`;
    await prisma.job.createMany({ data: Array.from({ length: JOBS_PAGE_SIZE + 2 }, (_, i) => ({ kind, status: i === 0 ? "failed" : "succeeded", payload: {} })) });
    const sweep = await prisma.job.create({ data: { kind: "quote_expiry_sweep", status: "succeeded", payload: { test: kind } } });
    try {
      const all = await listJobs({ kind });
      assert.equal(all.total, JOBS_PAGE_SIZE + 2);
      assert.equal(all.rows.length, JOBS_PAGE_SIZE);
      assert.equal(all.pages, 2);
      assert.equal((await listJobs({ kind, page: 2 })).rows.length, 2);
      assert.equal((await listJobs({ kind, status: "failed" })).total, 1);
      const defaultView = await listJobs({ page: 1 });
      assert.equal(defaultView.rows.some((row) => row.id === sweep.id), false);
      assert.ok((await listJobs({ kind: "quote_expiry_sweep" })).rows.some((row) => row.id === sweep.id));
    } finally {
      await prisma.job.deleteMany({ where: { OR: [{ kind }, { id: sweep.id }] } });
    }
  });

  it("Run now adds nothing when that check is already queued", async (t) => {
    if (!(await dbReady())) return t.skip("no database");
    const open = await prisma.job.create({ data: { kind: "influencer_pairing_sweep", status: "queued", payload: { test: true }, runAfter: new Date(Date.now() + 3_600_000) } });
    try {
      const before = await prisma.job.count({ where: { kind: "influencer_pairing_sweep" } });
      assert.deepEqual(await runSweepNow("influencer_pairing_sweep"), { ok: true, already: true });
      assert.equal(await prisma.job.count({ where: { kind: "influencer_pairing_sweep" } }), before);
    } finally {
      await prisma.job.delete({ where: { id: open.id } });
    }
  });
});
