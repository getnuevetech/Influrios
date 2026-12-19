import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(path, "utf8");

describe("admin deal pages", () => {
  it("lists every agreement on Deals, with a status filter and signature progress", () => {
    const deals = read("src/app/admin/deals/page.tsx");
    assert.match(deals, /name="status"/);
    assert.match(deals, /contractPartyProgress/);
    assert.match(deals, /href=\{`\/admin\/deals\/\$\{document\.id\}`\}/);
  });

  it("keeps the templates and signing on Contracts; agreements awaiting a signature are a Deals filter", () => {
    const contracts = read("src/app/admin/contracts/page.tsx");
    assert.match(contracts, /actionSaveContractTemplate/);
    assert.match(contracts, /<SigningPanel/);
    assert.equal(contracts.includes("Awaiting signatures</h3>"), false);
    const deals = read("src/app/admin/deals/page.tsx");
    assert.match(deals, /const AWAITING = \["draft", "sent"\]/);
    assert.match(deals, /<AgreementCleanupForms/);
    assert.match(deals, /<ProposalsList/);
  });

  it("keeps Document signing to the two channels, legacy requests read only", () => {
    const signing = read("src/app/admin/signing/signing-panel.tsx");
    assert.equal(signing.includes("Live contract agreements"), false);
    assert.equal(signing.includes("ContractDocumentsPreview"), false);
    assert.equal(signing.includes("Add a signing API"), false);
    assert.equal(signing.includes("actionAdvanceSignatureRequest"), false);
    assert.match(signing, /requests\.length > 0 \?/);
    assert.equal(read("src/lib/providers.ts").includes("queueSignatureRequest"), false);
    assert.match(read("src/app/admin/signing/page.tsx"), /tab: "signing"/);
  });

  it("puts proposals on Deals and their rules on Plans & features", () => {
    assert.equal(read("src/app/admin/layout.tsx").includes('href: "/admin/collaborations"'), false);
    assert.equal(read("src/app/admin/layout.tsx").includes('href: "/admin/signing"'), false);
    assert.match(read("src/app/admin/collaborations/page.tsx"), /view: "proposals"/);
    assert.match(read("src/app/admin/plans/page.tsx"), /<ProposalRulesForm/);
  });
});
