import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { prisma } from "./db";
import {
  applyKycOverride,
  clearedSanctionsEntries,
  decideSanctionsReview,
  kycChecksBlockingApproval,
  kycPayoutBlock,
  namesMatch,
  recordGatewayHolderName,
  recordKycDocumentView,
  revokeSanctionsReview,
  screenKycSubmission,
  submitSanctionsReview,
} from "./kyc-compliance";
import { decryptKycFile, encryptKycFile, isEncryptedKycFile } from "./kyc-crypto";
import { identityFieldError, isoDate, parseCountryCodes, purgeDecidedKycDocuments, requirementsForCountry, reviewDocumentKyc } from "./kyc-document";
import {
  birthYearsCompatible,
  nameMatch,
  nameTokens,
  normalizeName,
  parseCsv,
  parseEu,
  parseOfac,
  parseUk,
  parseUn,
  refreshSanctionsSource,
  screenPerson,
  wordsMatch,
} from "./sanctions";

describe("sanctions list parsing", () => {
  it("reads quoted CSV with commas, doubled quotes and any delimiter", () => {
    assert.deepEqual(parseCsv('1,"SMITH, John","a ""quote"""\r\n2,x,y'), [
      ["1", "SMITH, John", 'a "quote"'],
      ["2", "x", "y"],
    ]);
    assert.deepEqual(parseCsv("a;b\nc;d", ";"), [
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("keeps listed people (with aliases, birth dates and countries) and, separately, listed companies", () => {
    const ofac = parseOfac(
      '10,"QUINTAVIUS, Zorblax","individual","SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"DOB 02 Mar 1970; nationality Atlantis."\n11,"ACME LTD",-0- ,"SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ',
      '10,1,"aka","MENDRAKE, Zorb",-0- ',
    );
    assert.deepEqual(ofac.filter((row) => row.kind === "entity").map((row) => row.primaryName), ["ACME LTD"]);
    const ofacPeople = ofac.filter((row) => row.kind !== "entity");
    assert.equal(ofacPeople.length, 1);
    assert.deepEqual(ofac[0]!.names, ["Zorblax QUINTAVIUS", "Zorb MENDRAKE"]);
    assert.deepEqual(ofac[0]!.dobs, ["02 Mar 1970"]);
    assert.deepEqual(ofac[0]!.countries, ["Atlantis"]);

    const uk = parseUk(
      [
        "Report Date: 02-Dec-2026",
        "Last Updated,Unique ID,Name 6,Name 1,Name 2,Name 3,Name 4,Name 5,Name type,Regime Name,Designation Type,D.O.B,Nationality(/ies)",
        "01/01/2026,UK1,QUINTAVIUS,Zorblax,,,,,Primary Name,Test Regime,Individual,02/03/1970,(1) Atlantis",
        "01/01/2026,UK1,MENDRAKE,Zorb,,,,,Alias,Test Regime,Individual,02/03/1970,(1) Atlantis",
        "01/01/2026,UK2,SHIP CO,,,,,,Primary Name,Test Regime,Entity,,",
      ].join("\n"),
    );
    assert.deepEqual(uk.filter((row) => row.kind === "entity").map((row) => row.primaryName), ["SHIP CO"]);
    assert.equal(uk.filter((row) => row.kind !== "entity").length, 1);
    assert.equal(uk[0]!.primaryName, "Zorblax QUINTAVIUS");
    assert.deepEqual(uk[0]!.names, ["Zorblax QUINTAVIUS", "Zorb MENDRAKE"]);
    assert.deepEqual(uk[0]!.countries, ["Atlantis"]);

    const eu = parseEu(
      [
        "fileGenerationDate;Entity_LogicalId;Entity_SubjectType;Entity_Regulation_Programme;NameAlias_WholeName;BirthDate_BirthDate;Citizenship_CountryDescription",
        "01/12/2026;77;P;TST;Zorblax Quintavius;1970-03-02;ATLANTIS",
        "01/12/2026;77;P;TST;Zorb Mendrake;1970-03-02;ATLANTIS",
        "01/12/2026;78;E;TST;Acme Holdings;;",
      ].join("\n"),
    );
    assert.deepEqual(eu.filter((row) => row.kind === "entity").map((row) => row.primaryName), ["Acme Holdings"]);
    assert.equal(eu.filter((row) => row.kind !== "entity").length, 1);
    assert.deepEqual(eu[0]!.names, ["Zorblax Quintavius", "Zorb Mendrake"]);

    const un = parseUn(
      "<CONSOLIDATED_LIST><INDIVIDUALS><INDIVIDUAL><DATAID>1</DATAID><FIRST_NAME>ZORBLAX</FIRST_NAME><SECOND_NAME>QUINTAVIUS</SECOND_NAME><REFERENCE_NUMBER>QDi.999</REFERENCE_NUMBER><UN_LIST_TYPE>Al-Qaida</UN_LIST_TYPE><NATIONALITY><VALUE>Atlantis</VALUE></NATIONALITY><INDIVIDUAL_ALIAS><ALIAS_NAME>Zorb Mendrake</ALIAS_NAME></INDIVIDUAL_ALIAS><INDIVIDUAL_DATE_OF_BIRTH><YEAR>1970</YEAR></INDIVIDUAL_DATE_OF_BIRTH></INDIVIDUAL></INDIVIDUALS><ENTITIES><ENTITY><FIRST_NAME>ACME</FIRST_NAME><REFERENCE_NUMBER>QDe.001</REFERENCE_NUMBER><ENTITY_ALIAS><ALIAS_NAME>Acme Trading</ALIAS_NAME></ENTITY_ALIAS></ENTITY></ENTITIES></CONSOLIDATED_LIST>",
    );
    assert.deepEqual(un.filter((row) => row.kind !== "entity").map((row) => [row.sourceId, row.primaryName, row.names.length, row.dobs[0], row.countries[0]]), [
      ["QDi.999", "ZORBLAX QUINTAVIUS", 2, "1970", "Atlantis"],
    ]);
    assert.deepEqual(un.filter((row) => row.kind === "entity").map((row) => [row.sourceId, row.names]), [["QDe.001", ["ACME", "Acme Trading"]]]);
  });
});

describe("name matching", () => {
  it("normalises accents, case and punctuation, and drops particles", () => {
    assert.equal(normalizeName("  José  O'Neil-Ávila "), "jose o neil avila");
    assert.deepEqual(nameTokens("Abu Bakr al-Baghdadi"), ["bakr", "baghdadi"]);
  });

  it("allows one spelling difference per word but not short-word guesses", () => {
    assert.equal(wordsMatch("eric", "erik"), true);
    assert.equal(wordsMatch("badege", "badegge"), true);
    assert.equal(wordsMatch("ali", "ari"), false);
    assert.equal(wordsMatch("smith", "jones"), false);
  });

  it("needs every word of the shorter name, with at least two in common", () => {
    assert.equal(nameMatch(["zorblax", "quintavius"], ["zorblax", "q", "quintavius"]).possible, true);
    assert.equal(nameMatch(["zorblax", "quintavius"], ["zorblax", "smith"]).possible, false);
    assert.equal(nameMatch(["zorblax"], ["zorblax", "quintavius"]).possible, false);
  });

  it("lets dates of birth rule a match out only when both have a year", () => {
    assert.equal(birthYearsCompatible("1970-05-01", ["02/03/1970"]), true);
    assert.equal(birthYearsCompatible("1971-05-01", ["1970"]), true);
    assert.equal(birthYearsCompatible("1995-05-01", ["1970"]), false);
    assert.equal(birthYearsCompatible("1995-05-01", []), true);
    assert.equal(birthYearsCompatible("", ["1970"]), true);
  });

  it("matches a bank account name to the verified legal name", () => {
    assert.equal(namesMatch("Amina Okafor", "AMINA OKAFOR"), true);
    assert.equal(namesMatch("Amina Grace Okafor", "Amina Okafor"), true);
    assert.equal(namesMatch("Amina Okafor", "Amina Okafur"), true);
    assert.equal(namesMatch("Amina Okafor", "John Okafor"), false);
    assert.equal(namesMatch("Amina Okafor", ""), false);
  });
});

describe("document KYC inputs", () => {
  it("uses a country's own requirements, else the default list", () => {
    const rows = [
      { id: "d1", countryCodes: [] as string[] },
      { id: "ng", countryCodes: ["NG"] },
      { id: "ng-ke", countryCodes: ["KE", "NG"] },
    ];
    assert.deepEqual(requirementsForCountry(rows, "NG").map((row) => row.id), ["ng", "ng-ke"]);
    assert.deepEqual(requirementsForCountry(rows, "GH").map((row) => row.id), ["d1"]);
    assert.deepEqual(requirementsForCountry(rows, null).map((row) => row.id), ["d1", "ng", "ng-ke"]);
    assert.deepEqual(parseCountryCodes("ng, ke ,xx1,NG"), ["KE", "NG"]);
  });

  it("asks for a full legal name and a real date of birth", () => {
    const now = new Date("2026-12-07T00:00:00Z");
    assert.equal(identityFieldError({ legalName: "Amina Okafor", dateOfBirth: "1995-06-01", now }), null);
    assert.match(identityFieldError({ legalName: "Amina", dateOfBirth: "1995-06-01", now }) ?? "", /full legal name/);
    assert.match(identityFieldError({ legalName: "Amina Okafor", dateOfBirth: "1995-02-30", now }) ?? "", /date of birth/);
    assert.match(identityFieldError({ legalName: "Amina Okafor", dateOfBirth: "2020-01-01", now }) ?? "", /Check your date of birth/);
    assert.equal(isoDate("2026-13-01"), null);
  });

  it("encrypts files at rest and reads older plain files as they are", () => {
    const plain = Buffer.from("%PDF-1.4 passport scan");
    const stored = encryptKycFile(plain);
    assert.equal(isEncryptedKycFile(stored), true);
    assert.equal(stored.includes(plain), false);
    assert.deepEqual(decryptKycFile(stored), plain);
    assert.deepEqual(decryptKycFile(plain), plain);
  });
});

describe("KYC checks stop payouts until they pass or admin overrides them", () => {
  it("screens, blocks on a possible match, and clears only with an override", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    // A fixture list replaces the UN copy for this test only.
    await prisma.sanctionsEntry.deleteMany({ where: { source: "un" } });
    const loaded = await refreshSanctionsSource("un", async () =>
      `<INDIVIDUALS><INDIVIDUAL><FIRST_NAME>ZORBLAX</FIRST_NAME><SECOND_NAME>QUINTAVIUS</SECOND_NAME><REFERENCE_NUMBER>T${stamp}</REFERENCE_NUMBER><INDIVIDUAL_DATE_OF_BIRTH><YEAR>1970</YEAR></INDIVIDUAL_DATE_OF_BIRTH></INDIVIDUAL></INDIVIDUALS>`,
    );
    assert.equal(loaded.ok, true, JSON.stringify(loaded));
    assert.equal((await screenPerson({ name: "Zorblax Quintavius", dateOfBirth: "1970-03-02" })).length >= 1, true);
    assert.equal((await screenPerson({ name: "Zorblax Quintavius", dateOfBirth: "1999-03-02" })).length, 0, "a far birth year rules it out");

    const creator = await prisma.creator.create({ data: { slug: `kyc-chk-${stamp}`, displayName: "Check Test" } as never });
    const submission = await prisma.creatorKycSubmission.create({
      data: {
        creatorSlug: creator.slug,
        creatorId: creator.id,
        countryCode: "NG",
        kycModel: "government_id",
        status: "submitted",
        legalName: "Zorblax Quintavius",
        dateOfBirth: "1970-03-02",
        documents: { create: { requirementId: "req", label: "Passport", storagePath: `kyc-chk-${stamp}/p.pdf`, fileName: "p.pdf", expiresAt: new Date(Date.now() + 86_400_000 * 400) } },
      },
      include: { documents: true },
    });
    try {
      const screened = await screenKycSubmission(submission.id);
      assert.equal(screened?.status, "possible_match");
      const fresh = await prisma.creatorKycSubmission.findUniqueOrThrow({ where: { id: submission.id }, include: { documents: true } });
      assert.match((await kycChecksBlockingApproval(fresh)) ?? "", /possible sanctions match/);
      await assert.rejects(reviewDocumentKyc({ submissionId: submission.id, decision: "verified", actor: "a@x" }), /possible sanctions match/);
      await assert.rejects(reviewDocumentKyc({ submissionId: submission.id, decision: "rejected", reason: "" }), /reason/);

      const blocked = await kycPayoutBlock({ creatorSlug: creator.slug, creatorId: creator.id });
      assert.deepEqual(blocked.reasons.map((row) => row.check), ["sanctions"]);

      // Sanctions are not overridable; they go through a review.
      await assert.rejects(
        applyKycOverride({ creatorSlug: creator.slug, check: "sanctions" as never, decision: "clear", reason: "Different person entirely.", actor: "a@x" }),
        /sanctions review/,
      );
      const match = (fresh.sanctionsMatchesJson as { source: string; sourceId: string }[])[0]!;
      const different = [{ ...match, listedName: "ZORBLAX QUINTAVIUS", finding: "different" as const, differs: ["date_of_birth", "photo"], note: "Passport shows born 1970 in a different country; photo does not match." }];
      const summary = "Passport checked against the UN listing; a different person.";
      // Every stored document must be opened first.
      await assert.rejects(submitSanctionsReview({ submissionId: submission.id, actor: "a@x", findings: different, summary }), /Open every document/);
      await recordKycDocumentView(fresh.documents[0]!.id, "a@x");
      await assert.rejects(
        submitSanctionsReview({ submissionId: submission.id, actor: "a@x", findings: [{ ...different[0]!, differs: [] }], summary }),
        /Tick what differs/,
      );
      const review = await submitSanctionsReview({ submissionId: submission.id, actor: "a@x", findings: different, summary });
      assert.equal(review.status, "pending_approval");
      assert.match((await kycPayoutBlock({ creatorSlug: creator.slug })).reasons[0]?.message ?? "", /second admin/);
      await assert.rejects(decideSanctionsReview({ reviewId: review.id, actor: "a@x", decision: "approve" }), /different admin/);
      await decideSanctionsReview({ reviewId: review.id, actor: "b@x", decision: "approve" });
      assert.equal((await kycPayoutBlock({ creatorSlug: creator.slug, creatorId: creator.id })).blocked, false);
      assert.equal((await clearedSanctionsEntries(creator.slug)).has(`${match.source}:${match.sourceId}`), true);
      // The same listing stays cleared when screened again.
      await screenKycSubmission(submission.id);
      assert.equal((await kycPayoutBlock({ creatorSlug: creator.slug })).blocked, false);

      // Revoked: the match is open again; an "unsure" finding confirms it and payouts stay stopped.
      await revokeSanctionsReview({ reviewId: review.id, actor: "b@x", note: "New information from the bank." });
      assert.equal((await kycPayoutBlock({ creatorSlug: creator.slug })).blocked, true);
      const unsure = await submitSanctionsReview({
        submissionId: submission.id,
        actor: "a@x",
        findings: [{ ...different[0]!, finding: "unsure", differs: [], note: "" }],
        summary: "Cannot rule the listing out from the documents.",
      });
      assert.equal(unsure.status, "confirmed_match");
      assert.match((await kycPayoutBlock({ creatorSlug: creator.slug })).reasons[0]?.message ?? "", /confirmed a match/);
      await revokeSanctionsReview({ reviewId: unsure.id, actor: "b@x", note: "Test cleanup of the confirmed match." });
      await decideSanctionsReview({ reviewId: review.id, actor: "b@x", decision: "approve" }).catch(() => undefined);
      await prisma.sanctionsReview.update({ where: { id: review.id }, data: { status: "approved" } });

      // An expired document blocks again, until it is renewed or overridden.
      await prisma.creatorKycDocument.updateMany({ where: { submissionId: submission.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      assert.deepEqual((await kycPayoutBlock({ creatorSlug: creator.slug })).reasons.map((row) => row.check), ["document_expiry"]);
      await prisma.creatorKycDocument.updateMany({ where: { submissionId: submission.id }, data: { expiresAt: new Date(Date.now() + 86_400_000) } });

      // A bank account in someone else's name blocks payouts.
      await prisma.payoutGatewayAccount.create({ data: { creatorId: creator.id, gateway: "airwallex", externalAccountId: `acct_${stamp}`, status: "PENDING" } });
      assert.equal(await recordGatewayHolderName({ creatorId: creator.id, gateway: "airwallex", holderName: "John Doe" }), "mismatch");
      assert.deepEqual((await kycPayoutBlock({ creatorSlug: creator.slug })).reasons.map((row) => row.check), ["name_match"]);
      assert.equal(await recordGatewayHolderName({ creatorId: creator.id, gateway: "airwallex", holderName: "ZORBLAX QUINTAVIUS" }), "match");
      assert.equal((await kycPayoutBlock({ creatorSlug: creator.slug })).blocked, false);

      // A "block" override keeps payouts stopped whatever the check says.
      await applyKycOverride({ creatorSlug: creator.slug, check: "name_match", decision: "block", reason: "Bank confirmed the account belongs to a relative.", actor: "a@x" });
      assert.deepEqual((await kycPayoutBlock({ creatorSlug: creator.slug })).reasons.map((row) => row.check), ["name_match"]);
    } finally {
      await prisma.kycOverride.deleteMany({ where: { creatorSlug: creator.slug } });
      await prisma.sanctionsReview.deleteMany({ where: { creatorSlug: creator.slug } });
      await prisma.creatorKycSubmission.deleteMany({ where: { creatorSlug: creator.slug } });
      await prisma.creator.delete({ where: { id: creator.id } }).catch(() => undefined);
      await prisma.sanctionsEntry.deleteMany({ where: { source: "un", sourceId: `T${stamp}` } });
    }
  });

  it("deletes uploaded files after the retention period and keeps the record", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const dir = path.join(process.cwd(), "data", "kyc", `purge-${stamp}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "doc.pdf"), encryptKycFile(Buffer.from("id")));
    const submission = await prisma.creatorKycSubmission.create({
      data: {
        creatorSlug: `purge-${stamp}`,
        countryCode: "NG",
        kycModel: "government_id",
        status: "verified",
        reviewedAt: new Date(Date.now() - 100 * 86_400_000),
        documents: { create: { requirementId: "req", label: "Passport", storagePath: `purge-${stamp}/doc.pdf`, fileName: "doc.pdf", encrypted: true } },
      },
    });
    try {
      await purgeDecidedKycDocuments({ retentionDays: 90 });
      const document = await prisma.creatorKycDocument.findFirstOrThrow({ where: { submissionId: submission.id } });
      assert.ok(document.purgedAt);
      assert.equal(document.storagePath, "");
      assert.equal(document.label, "Passport");
      await assert.rejects(fs.access(path.join(dir, "doc.pdf")));
    } finally {
      await prisma.creatorKycSubmission.delete({ where: { id: submission.id } }).catch(() => undefined);
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
