import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  DEFAULT_CONTRACT_TEMPLATE,
  asciiForPdf,
  applyEnvelopeToParties,
  buildContractChromePdf,
  buildContractValues,
  classifyContractPdfLines,
  contractMessageNotifyEmails,
  contractStageEmailCopy,
  displayServiceLevel,
  fundingAllowedBySignature,
  signatureSendBlocked,
  isLegacyContractBody,
  messageVisible,
  presentAgreementToParty,
  renderContractBody,
  renderContractPdf,
  renderContractTemplate,
  resolveContractBodyForChrome,
  resolveContractPartyForAccount,
  signatureBlock,
  contractContentDigest,
  signedContractReview,
  upgradeLegacyContractBody,
  wrapContractLines,
} from "./contract-document";
import { applyNativeSignatureAnchor, formatNativeAttestation } from "./signing/native";

const parties = [
  { role: "business" as const, name: "North Co", email: "north@example.com", shareBps: 0 },
  { role: "creator" as const, name: "Ada", email: "ada@example.com", creatorSlug: "ada", shareBps: 5000 },
  { role: "creator" as const, name: "Bea", email: "bea@example.com", creatorSlug: "bea", shareBps: 5000 },
];

describe("party agreement view", () => {
  it("replaces the shared fee lines with the viewer's own amounts", () => {
    const body = [
      "Influrios Platform Fee  $25.00",
      "Influencer Compensation Pool  $350.00",
      "Fee Rule  Business platform fee (cents): 2500",
      "Influencer platform fee (cents): 700",
      "Fee Earning Rule. The applicable portion of the platform fee is earned only when released.",
    ].join("\n");
    const shown = presentAgreementToParty(body, {
      platformFee: "$7.00",
      compensation: "$343.00",
      feeNote: "Your platform fee is reserved on this agreement.",
    });
    assert.equal(shown.includes("$25.00"), false);
    assert.equal(shown.includes("2500"), false);
    assert.equal(shown.includes("700"), false);
    assert.match(shown, /Influrios Platform Fee {2}\$7\.00/);
    assert.match(shown, /Influencer Compensation Pool {2}\$343\.00/);
    assert.match(shown, /Fee Earning Rule\./);
  });
});

describe("contract documents", () => {
  it("blocks a second send after the agreement was sent or signed", () => {
    assert.equal(signatureSendBlocked(null), null);
    assert.equal(signatureSendBlocked({ status: "voided" }), null);
    assert.match(signatureSendBlocked({ status: "sent" }) ?? "", /already sent/i);
    assert.match(signatureSendBlocked({ status: "signed" }) ?? "", /already signed/i);
    const admin = readFileSync("src/app/admin/contracts/actions.ts", "utf8");
    // Every agreement, awaiting a signature or not, is listed on Deals.
    const adminList = readFileSync("src/app/admin/deals/page.tsx", "utf8");
    const adminView = readFileSync("src/app/admin/contracts/[id]/page.tsx", "utf8");
    const business = readFileSync("src/app/collaboration/contracts/[id]/page.tsx", "utf8");
    const memberList = readFileSync("src/app/collaboration/contracts/page.tsx", "utf8");
    assert.match(admin, /hasPermission\(session, "contracts\.delete"\)/);
    assert.equal(business.includes("actionDeleteContractDocument"), false);
    assert.match(adminList, /\/admin\/deals\/\$\{document\.id\}/);
    assert.equal(adminList.includes("href={`/collaboration/contracts/${document.id}`}"), false);
    assert.match(adminView, /contracts\.view/);
    assert.equal(adminView.includes("actionSign"), false);
    assert.match(memberList, /open=\$\{contract\.id\}/);
    assert.match(memberList, /Open deliverables|Deliverables/);
  });

  it("fills the template with every party and keeps an unknown variable visible", () => {
    const values = buildContractValues({
      title: "Spring launch",
      scope: "Three films",
      commercial: "Net 15",
      jurisdiction: "US",
      serviceLevel: "contracted",
      currency: "USD",
      grossLabel: "$1,000.00",
      platformFeeLabel: "$100.00",
      creatorCompensationLabel: "$900.00",
      businessName: "North Co",
      businessEmail: "north@example.com",
      parties,
      milestones: [
        {
          title: "Delivery",
          shareLabel: "100%",
          grossLabel: "$1,000.00",
          feeLabel: "$100.00",
          creatorShares: "ada $450.00, bea $450.00",
        },
      ],
      feeDisclosure: "Fee rule v3",
      generatedAt: "2026-10-07T00:00:00.000Z",
    });
    const body = renderContractBody(DEFAULT_CONTRACT_TEMPLATE + "\n{{not_a_variable}}", {
      title: "Spring launch",
      scope: "Three films",
      commercial: "Net 15",
      jurisdiction: "US",
      serviceLevel: "contracted",
      currency: "USD",
      grossLabel: "$1,000.00",
      platformFeeLabel: "$100.00",
      creatorCompensationLabel: "$900.00",
      businessName: "North Co",
      businessEmail: "north@example.com",
      parties,
      milestones: [
        {
          title: "Delivery",
          shareLabel: "100%",
          grossLabel: "$1,000.00",
          feeLabel: "$100.00",
          creatorShares: "ada $450.00, bea $450.00",
        },
      ],
      feeDisclosure: "Fee rule v3",
      generatedAt: "2026-10-07T00:00:00.000Z",
    });
    assert.match(body, /Ada/);
    assert.match(body, /Bea/);
    assert.match(body, /north@example.com/);
    assert.match(body, /ada \$450\.00/);
    assert.match(body, /\/sig1\//);
    assert.match(body, /\/sig3\//);
    assert.match(body, /\{\{not_a_variable\}\}/);
    assert.equal(renderContractTemplate("Hello {{title}}", values), "Hello Spring launch");
    assert.match(signatureBlock(parties), /\/sig2\//);
  });

  it("writes a PDF that contains the agreement text and a signature anchor", () => {
    const pdf = renderContractPdf("Spring launch\n/sig1/");
    const text = pdf.toString("utf8");
    assert.match(text, /^%PDF-1.4/);
    assert.match(text, /Spring launch/);
    assert.match(text, /\/sig1\//);
    assert.match(text, /%%EOF/);
    assert.match(text, /Helvetica-Bold/);
  });

  it("keeps newlines when mapping Unicode so PDF text is not a wall of question marks", () => {
    const sample = "COLLABORATION AGREEMENT\n\n1. Parties\nBusiness · North — Ada\n";
    assert.equal(asciiForPdf(sample).includes("\n"), true);
    assert.equal(asciiForPdf(sample).includes("?"), false);
    assert.match(asciiForPdf(sample), /Business - North - Ada/);
    const wrapped = wrapContractLines(sample);
    assert.ok(wrapped.includes("COLLABORATION AGREEMENT"));
    assert.ok(wrapped.includes("1. Parties"));
    assert.ok(wrapped.some((line) => line === ""));
    const classified = classifyContractPdfLines(sample);
    assert.equal(classified[0]?.style, "title");
    assert.ok(classified.some((line) => line.style === "heading" && line.text.startsWith("1. Parties")));
    const pdf = renderContractPdf(sample);
    const raw = pdf.toString("latin1");
    assert.match(raw, /Collaboration Agreement/);
    assert.match(raw, /1\. PARTIES/);
    assert.equal(/\?\?/.test(raw.replace(/%PDF[\s\S]*?obj/g, "")), false);
  });

  it("allows funding only after every party is signed", () => {
    assert.equal(fundingAllowedBySignature("sent").ok, false);
    assert.equal(fundingAllowedBySignature("draft").ok, false);
    assert.equal(fundingAllowedBySignature("signed").ok, true);
    const blocked = fundingAllowedBySignature("sent");
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.match(blocked.error, /every party/);
    assert.equal(applyEnvelopeToParties([{ status: "pending" }, { status: "pending" }], "completed").documentStatus, "signed");
    assert.equal(applyEnvelopeToParties([{ status: "pending" }], "declined").documentStatus, "declined");
    assert.equal(applyEnvelopeToParties([{ status: "pending" }], "sent").documentStatus, "sent");
  });

  it("describes in-app signing in the default template and stamps native attestations", () => {
    assert.match(DEFAULT_CONTRACT_TEMPLATE, /19\. Electronic Signature/);
    assert.match(DEFAULT_CONTRACT_TEMPLATE, /writing an original signature on screen/);
    assert.match(DEFAULT_CONTRACT_TEMPLATE, /page-endorsement initials/);
    assert.match(DEFAULT_CONTRACT_TEMPLATE, /Commercial Summary/);
    const stamped = applyNativeSignatureAnchor(
      "Agreement\nBusiness  North  north@example.com  Pending Signature\n[[SIG_INK:1]]\n/sig1/\n",
      1,
      formatNativeAttestation({
        role: "business",
        typedName: "North Co",
        email: "north@example.com",
        signedAt: new Date("2026-10-18T12:00:00.000Z"),
      }),
    );
    assert.match(stamped, /Signed in Influrios/);
    assert.match(stamped, /Page endorsement initials/);
    assert.equal(stamped.includes("[[SIG:"), false);
    assert.match(stamped, /\[\[SIG_INK:1\]\]/);
    assert.equal(stamped.includes("/sig1/"), false);
    assert.match(stamped, /Signed\s*\n\s*\[\[SIG_INK:1\]\]/);
    assert.equal(/Pending Signature/.test(stamped), false);
  });

  it("draws signature ink and page endorsement markers into the PDF stream", () => {
    const body = "COLLABORATION AGREEMENT\n\n1. Parties\n[[SIG_INK:1]]\nSigned in Influrios - business: North Co\n";
    const drawn = JSON.stringify({
      version: 1,
      width: 400,
      height: 120,
      strokes: [
        [
          { x: 20, y: 70 },
          { x: 40, y: 40 },
          { x: 80, y: 75 },
          { x: 120, y: 45 },
          { x: 160, y: 70 },
          { x: 200, y: 50 },
          { x: 240, y: 65 },
          { x: 280, y: 55 },
        ],
      ],
    });
    const pdf = renderContractPdf(body, {
      agreementId: "doc_test",
      signatures: [
        {
          partyIndex: 1,
          typedName: "North Co",
          role: "business",
          email: "north@example.com",
          signedAt: "2026-10-18T12:00:00.000Z",
          signatureInkJson: drawn,
        },
      ],
      pageEndorsements: true,
    });
    const raw = pdf.toString("latin1");
    assert.match(raw, /Page endorsement/);
    assert.match(raw, /\(Influrios\)/);
    assert.match(raw, /Collaboration Agreement/);
    assert.match(raw, /Page endorsement \/ initials/);
    assert.ok(/[\d.]+ [\d.]+ [\d.]+ [\d.]+ [\d.]+ [\d.]+ c/.test(raw));
  });

  it("maps service level enums to display labels", () => {
    assert.equal(displayServiceLevel("managed_campaign"), "Managed campaign");
    assert.equal(displayServiceLevel("contracted"), "Contracted collaboration");
  });

  it("upgrades legacy contract bodies into the approved chrome template", async () => {
    const legacy = `COLLABORATION AGREEMENT

Generated: 2026-10-07T00:00:00.000Z

1. Parties
This agreement is made for the campaign "Spring launch".

Business: North Co (north@example.com)

1. Creator: Ada
   Email: ada@example.com
   Share: 100.00%

2. Campaign
Scope: Three films
Commercial terms: Net 15
Jurisdiction: US
Service level: managed_campaign

3. Money
Currency: USD
Gross contract value: $1,000.00
Platform fee: $100.00
Creator compensation: $900.00

4. Milestones
1. Delivery
   Share: 100%
   Gross: $1,000.00
   Platform fee: $100.00
   Creator payout: ada $900.00

5. Creator shares
- Ada (ada@example.com): 100.00%

7. Signatures
1. Business: North Co
   Email: north@example.com
   Signature:
   /sig1/

2. Creator: Ada
   Email: ada@example.com
   Signature:
   Signed in Influrios - creator: Ada <ada@example.com> at 2026-10-18T12:00:00.000Z
`;
    assert.equal(isLegacyContractBody(legacy), true);
    const frozen = upgradeLegacyContractBody({
      id: "doc_legacy_1",
      title: "Spring launch",
      status: "sent",
      renderedBody: legacy,
      signingChannel: "native",
      createdAt: "2026-10-07T00:00:00.000Z",
      parties: [
        {
          role: "business",
          name: "North Co",
          email: "north@example.com",
          status: "signed",
          attestation: "North Co",
          signedAt: "2026-10-18T12:00:00.000Z",
        },
        {
          role: "creator",
          name: "Ada",
          email: "ada@example.com",
          creatorSlug: "ada",
          shareBps: 10000,
          status: "pending",
          attestation: "",
        },
      ],
    });
    assert.equal(frozen, legacy);
    const upgraded = upgradeLegacyContractBody({
      id: "doc_legacy_1",
      title: "Spring launch",
      status: "sent",
      renderedBody: legacy,
      signingChannel: "native",
      createdAt: "2026-10-07T00:00:00.000Z",
      parties: [
        {
          role: "business",
          name: "North Co",
          email: "north@example.com",
          status: "pending",
          attestation: "",
          signedAt: null,
        },
        {
          role: "creator",
          name: "Ada",
          email: "ada@example.com",
          creatorSlug: "ada",
          shareBps: 10000,
          status: "pending",
          attestation: "",
        },
      ],
    });
    assert.match(upgraded, /Commercial Summary/);
    assert.match(upgraded, /19\. Electronic Signature/);
    assert.match(upgraded, /\[\[SIG_INK:1\]\]/);
    assert.match(upgraded, /\[\[SIG_INK:2\]\]/);
    assert.match(upgraded, /Managed campaign/);
    assert.match(upgraded, /\$1,000\.00/);
    assert.match(upgraded, /\/sig1\//);
    assert.match(upgraded, /\/sig2\//);
    const resolved = resolveContractBodyForChrome({
      id: "doc_legacy_1",
      title: "Spring launch",
      status: "sent",
      renderedBody: upgraded,
      parties: [],
    });
    assert.equal(resolved.upgraded, false);
    assert.equal(isLegacyContractBody(upgraded), false);

    const chromePdf = await buildContractChromePdf({
      id: "doc_legacy_1",
      title: "Spring launch",
      status: "sent",
      renderedBody: legacy,
      signingChannel: "native",
      createdAt: "2026-10-07T00:00:00.000Z",
      parties: [
        {
          role: "business",
          name: "North Co",
          email: "north@example.com",
          status: "pending",
          attestation: "",
          signedAt: null,
        },
        {
          role: "creator",
          name: "Ada",
          email: "ada@example.com",
          creatorSlug: "ada",
          shareBps: 10000,
          status: "pending",
          attestation: "",
        },
      ],
    });
    const signedPdf = await buildContractChromePdf({
      id: "doc_legacy_1",
      title: "Spring launch",
      status: "signed",
      renderedBody: legacy,
      parties: [
        { role: "business", name: "North Co", email: "north@example.com", status: "signed" },
        { role: "creator", name: "Ada", email: "ada@example.com", status: "signed" },
      ],
    });
    assert.equal(signedPdf.upgraded, false);
    assert.equal(signedPdf.body, legacy);
    assert.equal(chromePdf.upgraded, true);
    assert.match(chromePdf.body, /Commercial Summary/);
    const raw = chromePdf.pdf.toString("latin1");
    assert.match(raw, /^%PDF-/);
    assert.ok(chromePdf.pdf.length > 800, "PDF bytes should be non-trivial");
    // Fallback pdf-lib embeds readable strings; Chrome print may compress text streams.
    if (raw.includes("%PDF-1.4") && raw.includes("(Influrios)")) {
      assert.match(raw, /Collaboration Agreement/);
      assert.match(raw, /1\. PARTIES/);
      assert.match(raw, /3\. COMPENSATION/);
      assert.match(raw, /EXECUTION/);
      assert.match(raw, /Agreement preview/);
    }
  });

  it("shows each message only to the chosen readers", () => {
    const base = {
      recipientPartyId: "party_b",
      senderUserId: "user_a",
      senderAdminId: null,
    };
    const partyA = { kind: "party" as const, userId: "user_a", partyId: "party_a" };
    const partyB = { kind: "party" as const, userId: "user_b", partyId: "party_b" };
    const superAdmin = { kind: "admin" as const, userId: "admin_1", roleId: "role_super", permissions: [] as string[] };
    const granted = { kind: "admin" as const, userId: "admin_2", roleId: "role_ops", permissions: ["contracts.message"] };
    const manager = { kind: "admin" as const, userId: "admin_3", roleId: "role_ops", permissions: ["contracts.manage"] };
    const locked = { kind: "admin" as const, userId: "admin_4", roleId: "role_content", permissions: ["contracts.view"] };

    const partyC = { kind: "party" as const, userId: "user_c", partyId: "party_c" };
    assert.equal(messageVisible({ ...base, audience: "party", viewer: partyB }), true);
    assert.equal(messageVisible({ ...base, audience: "party", senderUserId: "user_b", viewer: partyC }), false);
    assert.equal(messageVisible({ ...base, audience: "party", viewer: partyA }), true);
    assert.equal(messageVisible({ ...base, audience: "all_parties", senderUserId: "user_c", viewer: partyB }), true);
    assert.equal(messageVisible({ ...base, audience: "admin", senderUserId: "user_c", viewer: partyB }), false);
    assert.equal(messageVisible({ ...base, audience: "admin", senderUserId: "user_c", viewer: superAdmin }), true);
    assert.equal(messageVisible({ ...base, audience: "admin", senderUserId: "user_c", viewer: granted }), true);
    assert.equal(messageVisible({ ...base, audience: "admin", senderUserId: "user_c", viewer: locked }), false);
    assert.equal(messageVisible({ ...base, audience: "contract_manager", senderUserId: "user_c", viewer: manager }), true);
    assert.equal(messageVisible({ ...base, audience: "all_parties", senderUserId: "user_c", viewer: manager }), true);
    assert.equal(messageVisible({ ...base, audience: "admin", senderUserId: "user_c", viewer: manager }), false);
  });

  it("matches a party by email when userId is missing or stale", () => {
    const parties = [
      { id: "p1", userId: null as string | null, email: "Ada@Example.com" },
      { id: "p2", userId: "user_biz", email: "biz@example.com" },
    ];
    assert.equal(resolveContractPartyForAccount(parties, { id: "new_user", email: "ada@example.com" })?.id, "p1");
    assert.equal(resolveContractPartyForAccount(parties, { id: "user_biz", email: "other@example.com" })?.id, "p2");
    assert.equal(resolveContractPartyForAccount(parties, { id: "x", email: "missing@example.com" }), undefined);
    assert.equal(
      resolveContractPartyForAccount(
        [{ id: "p3", userId: "owner", email: "ada@example.com", creatorSlug: "ada" }],
        { id: "intruder", email: "ada@example.com" },
        "ada",
      ),
      undefined,
    );
    assert.equal(
      resolveContractPartyForAccount(
        [{ id: "p4", userId: null, email: "other@example.com", creatorSlug: "ada" }],
        { id: "intruder", email: "intruder@example.com" },
        "ada",
      ),
      undefined,
    );
  });

  it("routes notify emails to all parties or one recipient, skipping the sender", () => {
    const parties = [
      { id: "biz", email: "biz@example.com", userId: "u_biz" },
      { id: "ada", email: "ada@example.com", userId: "u_ada" },
      { id: "bea", email: "bea@example.com", userId: null },
    ];
    assert.deepEqual(
      contractMessageNotifyEmails({
        audience: "all_parties",
        parties,
        senderUserId: "u_biz",
        senderEmail: "biz@example.com",
      }),
      ["ada@example.com", "bea@example.com"],
    );
    assert.deepEqual(
      contractMessageNotifyEmails({
        audience: "party",
        parties,
        recipientPartyId: "ada",
        senderUserId: "u_biz",
        senderEmail: "biz@example.com",
      }),
      ["ada@example.com"],
    );
    assert.deepEqual(
      contractMessageNotifyEmails({
        audience: "admin",
        parties,
        senderUserId: "u_biz",
      }),
      [],
    );
  });

  it("writes clear email copy for each contract stage", () => {
    const sent = contractStageEmailCopy({
      stage: "sent",
      title: "Spring launch",
      link: "https://app.example/collaboration/contracts/c1",
      signingChannel: "native",
    });
    assert.match(sent.subject, /Action needed/);
    assert.match(sent.text, /Sign here|sign with your legal name/i);
    const done = contractStageEmailCopy({
      stage: "completed",
      title: "Spring launch",
      link: "https://app.example/collaboration/contracts/c1",
    });
    assert.match(done.subject, /Fully signed/);
    assert.match(done.text, /Funding can start/);
    const remind = contractStageEmailCopy({
      stage: "signature_reminder",
      title: "Spring launch",
      link: "https://app.example/c1",
      actorName: "North Co",
    });
    assert.match(remind.text, /Your signature is still needed/);
  });
});

describe("executed agreement digest", () => {
  it("flags a signed agreement with no digest and leaves a matching digest alone", () => {
    const body = "Stored agreement text";
    const missing = signedContractReview({
      status: "signed",
      parties: [{ status: "signed" }],
      contentDigest: "",
      pdfByteLength: 12,
      renderedBody: body,
      signingChannel: "native",
    });
    assert.equal(missing.review, true);
    assert.deepEqual(missing.reasons, ["digest_missing"]);
    const digest = contractContentDigest(body);
    const current = signedContractReview({
      status: "signed",
      parties: [{ status: "signed" }],
      contentDigest: digest,
      pdfByteLength: 12,
      renderedBody: body,
      signingChannel: "docusign",
    });
    assert.equal(current.review, false);
    const drifted = signedContractReview({
      status: "signed",
      parties: [{ status: "signed" }],
      contentDigest: digest,
      pdfByteLength: 12,
      renderedBody: body + " rewritten",
      signingChannel: "native",
    });
    assert.deepEqual(drifted.reasons, ["digest_mismatch"]);
  });
});
