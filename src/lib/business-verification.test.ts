import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "./db";
import {
  businessFundingGate,
  businessVerificationErrors,
  readPeople,
  reviewBusinessVerification,
  submitBusinessVerification,
  type BusinessVerificationInput,
} from "./business-verification";
import { companyMatch, companyTokens } from "./sanctions";

const details = (patch: Partial<BusinessVerificationInput> = {}): BusinessVerificationInput => ({
  legalName: "Brightway Media Ltd",
  tradingName: "",
  registrationNumber: "RC 1234567",
  countryCode: "NG",
  addressLine1: "12 Marina Road",
  city: "Lagos",
  region: "Lagos",
  postalCode: "101001",
  website: "https://brightway.example",
  people: [{ name: "Ada Obi", dateOfBirth: "1985-04-02", role: "director_owner", ownershipPct: 60 }],
  ...patch,
});

const pdf = (name: string) => new File([Buffer.from("%PDF-1.4 test")], name, { type: "application/pdf" });

describe("business verification inputs", () => {
  it("reads people from the form and keeps only named rows", () => {
    const people = readPeople([
      { name: " Ada Obi ", dateOfBirth: "1985-04-02", role: "director_owner", ownershipPct: "60%" },
      { name: "", dateOfBirth: "", role: "director", ownershipPct: "" },
      { name: "Chidi Eze", dateOfBirth: "02/04/1985", role: "nonsense", ownershipPct: "0" },
    ]);
    assert.deepEqual(people, [
      { name: "Ada Obi", dateOfBirth: "1985-04-02", role: "director_owner", ownershipPct: 60 },
      { name: "Chidi Eze", dateOfBirth: "", role: "director", ownershipPct: null },
    ]);
  });

  it("asks for what is missing before submitting", () => {
    const docs = [{ kind: "incorporation" }, { kind: "address" }];
    assert.deepEqual(businessVerificationErrors(details(), docs), []);
    assert.deepEqual(businessVerificationErrors(details(), [{ kind: "incorporation" }]), ["Upload the proof of company address."]);
    const errors = businessVerificationErrors(
      details({ registrationNumber: "", people: [{ name: "Ada", dateOfBirth: "", role: "owner", ownershipPct: 10 }] }),
      docs,
    );
    assert.ok(errors.includes("Enter the company registration number."));
    assert.ok(errors.includes("Enter Ada's full name (first and last)."));
    assert.ok(errors.includes("Enter Ada's date of birth."));
    assert.ok(errors.includes("List owners who hold 25% or more, with their share."));
  });
});

describe("company name screening", () => {
  it("ignores legal forms and needs every distinctive word; one-word names match exactly", () => {
    assert.deepEqual(companyTokens("Acme Trading Co. LLC"), ["acme", "trading"]);
    assert.equal(companyMatch(companyTokens("ACME TRADING LIMITED"), companyTokens("Acme Trading LLC")).possible, true);
    assert.equal(companyMatch(companyTokens("Acme Ltd"), companyTokens("Acme")).possible, true);
    assert.equal(companyMatch(companyTokens("Acme Ltd"), companyTokens("Acmex")).possible, false);
    assert.equal(companyMatch(companyTokens("Brightway Media Ltd"), companyTokens("Acme Trading")).possible, false);
  });
});

describe("business verification before funding", () => {
  it("blocks funding until verified, screens the company and its people, and needs the override to clear a match", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const user = await prisma.user.create({ data: { email: `kyb-${stamp}@example.com`, role: "BUSINESS", planTier: "STARTER" } });
    const workspace = await prisma.businessWorkspace.create({ data: { ownerUserId: user.id, name: "Brightway", industry: "Media" } });
    // A listed company whose name matches the brand, and a list refresh so screening runs.
    const entry = await prisma.sanctionsEntry.create({
      data: { source: `kyb${stamp}`, sourceId: "E1", kind: "entity", primaryName: "BRIGHTWAY MEDIA", dobs: [], countries: [] },
    });
    await prisma.sanctionsName.create({ data: { entryId: entry.id, name: "BRIGHTWAY MEDIA", normalized: "brightway media", tokens: ["brightway", "media"], keys: ["bri", "med"] } });
    await prisma.sanctionsListRefresh.create({ data: { source: `kyb${stamp}`, status: "ok", entryCount: 1, fetchedAt: new Date(), lastOkAt: new Date() } });
    try {
      const before = await businessFundingGate(workspace.id);
      assert.equal(before.ok, false);
      assert.match(!before.ok ? before.error : "", /Verify your business/);

      const missing = await submitBusinessVerification({ workspaceId: workspace.id, actor: user.id, details: details(), files: [{ kind: "incorporation", file: pdf("cert.pdf") }] });
      assert.equal(missing.ok, false);

      const submitted = await submitBusinessVerification({
        workspaceId: workspace.id,
        actor: user.id,
        details: details(),
        files: [
          { kind: "incorporation", file: pdf("cert.pdf") },
          { kind: "address", file: pdf("bill.pdf") },
        ],
      });
      assert.equal(submitted.ok, true, JSON.stringify(submitted));
      if (!submitted.ok) return;
      const row = await prisma.businessVerification.findUniqueOrThrow({ where: { id: submitted.id }, include: { documents: true } });
      assert.equal(row.status, "submitted");
      assert.equal(row.documents.length, 2);
      assert.equal(row.sanctionsStatus, "possible_match");
      const matches = row.sanctionsMatchesJson as { subject: string; kind: string; listedName: string }[];
      assert.deepEqual(matches.map((match) => [match.subject, match.kind, match.listedName]), [["Brightway Media Ltd", "company", "BRIGHTWAY MEDIA"]]);
      // The dashboard's existing verification checks follow along.
      const tasks = await prisma.paymentVerificationTask.findMany({ where: { userId: user.id }, orderBy: { checkKey: "asc" } });
      assert.deepEqual(tasks.map((task) => [task.checkKey, task.status]), [["authority", "in_review"], ["entity", "in_review"]]);
      assert.equal((await businessFundingGate(workspace.id)).ok, false);

      // Verifying over a possible match needs the override permission and a real reason.
      const noRight = await reviewBusinessVerification({ id: row.id, decision: "verify", note: "Looks fine to me overall.", actor: "admin@example.com", canClearSanctions: false });
      assert.equal(noRight.ok, false);
      const short = await reviewBusinessVerification({ id: row.id, decision: "verify", note: "ok", actor: "admin@example.com", canClearSanctions: true });
      assert.equal(short.ok, false);
      const info = await reviewBusinessVerification({ id: row.id, decision: "needs_info", note: "Please upload a clearer certificate.", actor: "admin@example.com", canClearSanctions: false });
      assert.equal(info.ok, true);
      const notice = await prisma.accountNotice.findFirstOrThrow({ where: { userId: user.id, kind: "business_verification" } });
      assert.equal(notice.href, "/business/verification");
      assert.equal(notice.detail, "Please upload a clearer certificate.");

      // Re-submitted with a new certificate: the old file is replaced, not kept.
      const again = await submitBusinessVerification({ workspaceId: workspace.id, actor: user.id, details: details(), files: [{ kind: "incorporation", file: pdf("cert2.pdf") }] });
      assert.equal(again.ok, true, JSON.stringify(again));
      const docs = await prisma.businessVerificationDocument.findMany({ where: { verificationId: row.id } });
      assert.equal(docs.filter((doc) => doc.kind === "incorporation" && !doc.purgedAt).length, 1);

      const verified = await reviewBusinessVerification({
        id: row.id,
        decision: "verify",
        note: "Listed Brightway Media is a different, Iran-registered company; registry check shows this one is Nigerian, founded 2019.",
        actor: "admin@example.com",
        canClearSanctions: true,
      });
      assert.equal(verified.ok, true, JSON.stringify(verified));
      assert.equal((await businessFundingGate(workspace.id)).ok, true);
      const after = await prisma.paymentVerificationTask.findMany({ where: { userId: user.id } });
      assert.ok(after.every((task) => task.status === "verified"));
    } finally {
      const rows = await prisma.businessVerification.findMany({ where: { workspaceId: workspace.id }, include: { documents: true } });
      const { deleteStoredFile } = await import("./kyc-document");
      for (const row of rows) for (const doc of row.documents) await deleteStoredFile(doc.storagePath);
      await prisma.businessVerification.deleteMany({ where: { workspaceId: workspace.id } }).catch(() => undefined);
      await prisma.sanctionsListRefresh.deleteMany({ where: { source: `kyb${stamp}` } }).catch(() => undefined);
      await prisma.sanctionsEntry.deleteMany({ where: { source: `kyb${stamp}` } }).catch(() => undefined);
      await prisma.paymentVerificationTask.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
      await prisma.accountNotice.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
      await prisma.businessWorkspace.delete({ where: { id: workspace.id } }).catch(() => undefined);
      await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
    }
  });
});
