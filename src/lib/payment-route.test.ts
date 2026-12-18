import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  decidePaymentRoute,
  freezeRouteAccounts,
  holdingAccountForCollection,
  payoutAccountForCollection,
  newCheckoutAllowed,
  readRouteAccounts,
  readRouteSnapshot,
  sharedRouteChannelOptions,
} from "./payment-route";
import { deliverableFileRule } from "./deliverable-file-rules";
import { deliverableLinkPreview, normalizeDeliverableLink, submissionIsComplete } from "./deliverable-link";
import { validateDeliverableFiles } from "./deliverable-files";
import {
  creatorMaySubmitWork,
  milestonePayoutLabel,
  milestoneWorkLabel,
  visibleSubmissions,
} from "./milestone-delivery";

describe("payment route decision", () => {
  it("uses one provider registry and does not add the marketplace catalog as a second identity", () => {
    const options = sharedRouteChannelOptions({
      registry: [{ code: "stripe", name: "Stripe" }],
      payment: [{ code: "stripe", name: "Stripe Collaboration" }],
      marketplace: [
        { code: "demo", name: "Demo hold (swappable)" },
        { code: "stripe", name: "Stripe" },
      ],
      selected: ["airwallex"],
    });
    assert.deepEqual(options.map((row) => row.code), ["airwallex", "stripe"]);
    assert.equal(options.find((row) => row.code === "stripe")?.name, "Stripe");
    assert.equal(options.some((row) => row.code === "demo"), false);
    const panel = readFileSync("src/app/admin/payment-settings/country-routes-panel.tsx", "utf8");
    // One gateway per country: no separate collection, holding and payout selects.
    assert.equal(panel.includes("holdingProviderCode"), false);
    assert.equal(panel.includes("payoutGatewayCode"), false);
    assert.equal(panel.includes("marketplaceProviders"), false);
  });

  it("keeps collection and holding distinct and flags two answers for the same job", () => {
    const split = decidePaymentRoute({
      countryCode: "ng",
      corridorActive: true,
      corridorCurrency: "NGN",
      corridorCollectionProvider: "flutterwave",
      jurisdictionCurrency: "NGN",
      jurisdictionMinorDigits: 2,
      jurisdictionHoldingProvider: "primary",
      jurisdictionProtectedPayments: true,
      gatewayProvider: "flutterwave",
      gatewayActive: true,
    });
    assert.equal(split.collectionProvider, "flutterwave");
    assert.equal(split.holdingProvider, "primary");
    assert.equal(split.conflicts.length, 0);
    assert.equal(split.ready, true);

    const splitRails = decidePaymentRoute({
      countryCode: "CM",
      corridorActive: true,
      corridorCurrency: "XAF",
      corridorCollectionProvider: "flutterwave",
      jurisdictionCurrency: "XAF",
      jurisdictionHoldingProvider: "primary",
      jurisdictionProtectedPayments: true,
      gatewayProvider: "stripe",
      gatewayActive: true,
    });
    assert.equal(splitRails.conflicts.length, 0);
    assert.equal(splitRails.collectionProvider, "flutterwave");
    assert.equal(splitRails.payoutRouteProvider, "stripe");
    assert.equal(splitRails.ready, true);

    const conflict = decidePaymentRoute({
      countryCode: "NG",
      corridorCurrency: "NGN",
      jurisdictionCurrency: "USD",
      corridorCollectionProvider: "airwallex",
      jurisdictionHoldingProvider: "primary",
      jurisdictionProtectedPayments: true,
      gatewayProvider: "stripe",
      gatewayActive: true,
      corridorActive: true,
    });
    assert.equal(conflict.conflicts.length, 1);
    assert.match(conflict.conflicts[0], /NGN/);
    const separateJobs = decidePaymentRoute({
      countryCode: "NG",
      corridorActive: true,
      corridorCurrency: "NGN",
      corridorCollectionProvider: "flutterwave",
      jurisdictionCurrency: "NGN",
      jurisdictionMinorDigits: 2,
      jurisdictionHoldingProvider: "primary",
      jurisdictionProtectedPayments: true,
      gatewayProvider: "stripe",
      gatewayActive: true,
    });
    assert.equal(separateJobs.conflicts.length, 0);
    assert.equal(separateJobs.collectionProvider, "flutterwave");
    assert.equal(separateJobs.payoutRouteProvider, "stripe");
    assert.equal(conflict.ready, false);
    const again = readRouteSnapshot(conflict);
    assert.equal(again?.version, conflict.version);
  });

  it("stores the decision on a new prefund and checks out with that collection provider", () => {
    const ledger = readFileSync("src/lib/marketplace-ledger.ts", "utf8");
    const checkout = readFileSync("src/app/payments/actions.ts", "utf8");
    assert.match(ledger, /decidePaymentRoute/);
    assert.match(ledger, /routeSnapshotJson: routeSnapshot/);
    assert.match(ledger, /routeDecision.conflicts.length > 0/);
    assert.match(checkout, /storedRoute\?\.collectionProvider \|\| funding.collectionProviderCode/);
    assert.match(checkout, /newCheckoutAllowed/);
    assert.match(ledger, /freezeRouteAccounts/);
    // Reference-only payment country groups were removed; only Country routes choose a gateway.
    assert.equal(existsSync("src/lib/payment-country-groups.ts"), false);
    // Airwallex collects into the main Influrios account (Holding) and pays the influencer's saved,
    // name-checked bank account at release.
    const airwallexMoney = readFileSync("src/lib/providers/airwallex-money.ts", "utf8");
    assert.match(airwallexMoney, /holdingAccountId: main\.accountId/);
    assert.match(airwallexMoney, /beneficiaryId: link\.beneficiaryId/);
    const storedPayout = payoutAccountForCollection({
      frozenPayoutAccountId: "acct-at-checkout",
      livePayoutAccountId: "acct-changed-later",
    });
    assert.equal(storedPayout.accountId, "acct-at-checkout");
    assert.equal(storedPayout.shouldStore, false);
    const firstPayout = payoutAccountForCollection({ frozenPayoutAccountId: "", livePayoutAccountId: "acct-live" });
    assert.equal(firstPayout.shouldStore, true);
    const frozen = freezeRouteAccounts({
      requiresHoldingAccount: true,
      holdingAccountId: "hold-at-sign",
      operationsAccountId: "ops-at-sign",
    });
    assert.equal(frozen.ok, true);
    if (!frozen.ok) return;
    const snapshot = { version: "v", countryCode: "NG", accounts: frozen.accounts };
    assert.equal(readRouteAccounts(snapshot)?.holdingAccountId, "hold-at-sign");
    const collection = holdingAccountForCollection({
      frozenHoldingAccountId: "hold-at-sign",
      liveHoldingAccountId: "hold-changed-later",
    });
    assert.equal(collection.ok && collection.holdingAccountId, "hold-at-sign");
    const missing = freezeRouteAccounts({ requiresHoldingAccount: true, holdingAccountId: " ", operationsAccountId: "" });
    assert.equal(missing.ok, false);
    assert.equal(newCheckoutAllowed({ corridorActive: false, fundingStatus: "awaiting_provider" }).ok, false);
    assert.equal(newCheckoutAllowed({ corridorActive: true, fundingStatus: "held" }).ok, false);
    assert.equal(newCheckoutAllowed({ corridorActive: false, fundingStatus: "held" }).ok, false);
    assert.equal(newCheckoutAllowed({ corridorActive: true, fundingStatus: "awaiting_provider" }).ok, true);
  });
});

describe("milestone delivery", () => {
  it("lets each assigned influencer submit and hides another influencer's versions", () => {
    const shares = [
      { label: "ada", shareBps: 6000 },
      { label: "ben", shareBps: 4000 },
    ];
    assert.equal(creatorMaySubmitWork({ actorSlug: "ben", creatorSlug: "ada", shareSnapshotJson: shares }), true);
    assert.equal(creatorMaySubmitWork({ actorSlug: "cleo", creatorSlug: "ada", shareSnapshotJson: shares }), false);
    const rows = [
      { creatorSlug: "ada", version: 1 },
      { creatorSlug: "ben", version: 1 },
    ];
    assert.equal(visibleSubmissions(rows, "creator", "ben").length, 1);
    assert.equal(visibleSubmissions(rows, "business", null).length, 2);
    assert.equal(submissionIsComplete({ note: "", linkUrl: "" }).ok, false);
    assert.equal(submissionIsComplete({ note: "Cut is ready", linkUrl: "http://example.com" }).ok, false);
    assert.equal(submissionIsComplete({ note: "", linkUrl: "https://example.com/cut" }).ok, true);
    assert.equal(submissionIsComplete({ note: "", linkUrl: "example.com/cut" }).ok, true);
    assert.equal(submissionIsComplete({ note: "", linkUrl: "", fileCount: 1 }).ok, true);
    assert.equal(submissionIsComplete({ note: "short", linkUrl: "", fileCount: 0 }).ok, false);
    const bare = normalizeDeliverableLink("drive.google.com/file/d/abc");
    assert.equal(bare.ok, true);
    if (bare.ok) assert.equal(bare.url, "https://drive.google.com/file/d/abc");
    assert.equal(normalizeDeliverableLink("javascript:alert(1)").ok, false);
    assert.equal(normalizeDeliverableLink("http://example.com").ok, false);
    assert.match(deliverableLinkPreview("www.behance.net/gallery/1")?.text ?? "", /Will save as https:\/\/www\.behance\.net\/gallery\/1/);
    assert.equal(milestoneWorkLabel("approved"), "Done");
    assert.equal(milestoneWorkLabel("released"), "Done");
    assert.equal(milestoneWorkLabel("pending"), "Open");
    assert.equal(milestoneWorkLabel("submitted"), "In review");
    assert.equal(milestonePayoutLabel("returned"), "Returned");
    assert.equal(milestonePayoutLabel("payout_failed"), "Payout failed");
    assert.equal(milestonePayoutLabel("release_requested"), "Pending confirmation");
  });

  it("keeps submit off the business and requires a version", () => {
    const actions = readFileSync("src/app/payments/actions.ts", "utf8");
    const page = readFileSync("src/app/payments/page.tsx", "utf8");
    assert.match(actions, /Only the assigned influencer can submit work/);
    assert.match(actions, /submitMilestoneWork/);
    assert.equal(page.includes('type="file"'), false);
    assert.match(page, /\/collaboration\/work\/\$\{deal\.id\}/);
    const work = readFileSync("src/app/collaboration/work/[fundingId]/page.tsx", "utf8");
    const panel = readFileSync("src/app/collaboration/work/[fundingId]/workspace-panel.tsx", "utf8");
    const fields = readFileSync("src/components/workspace-milestones.tsx", "utf8");
    assert.match(work, /assertFundingAccess/);
    assert.match(panel, /!business && funding.status === "held"/);
    assert.match(panel, /Version \$\{decision\.action\.version\}/);
    assert.match(readFileSync("src/components/deliverable-submit-form.tsx", "utf8"), /append\("files"/);
    assert.match(panel, /actionAddDeliverableFiles/);
    assert.match(panel, /WorkspaceMessages/);
    assert.match(panel, /id="milestones"/);
    assert.match(actions, /requireWorkroomAccount/);
    const submitSlice = actions.slice(
      actions.indexOf("export async function actionSubmitMilestone"),
      actions.indexOf("export async function actionRequestRevision"),
    );
    assert.match(submitSlice, /workroomResult/);
    assert.equal(submitSlice.includes("fail("), false);
    assert.match(readFileSync("src/app/collaboration/work/[fundingId]/messages-panel.tsx", "utf8"), /id="messages"/);
    assert.equal(deliverableFileRule("image/png", "shot.png")?.kind, "media");
    assert.equal(deliverableFileRule("application/pdf", "brief.pdf")?.kind, "document");
    assert.equal(deliverableFileRule("application/zip", "pack.zip")?.kind, "file");
    assert.equal(deliverableFileRule("application/x-zip-compressed", "pack.zip")?.kind, "file");
    assert.equal(deliverableFileRule("text/html", "page.html"), null);
    assert.equal(deliverableFileRule("", "cut.mp4")?.kind, "media");
    assert.equal(deliverableFileRule("application/octet-stream", "brief.pdf")?.kind, "document");
    // Specific MIME/extension conflicts must not fall through to extension.
    assert.equal(deliverableFileRule("text/html", "brief.pdf"), null);
    assert.equal(deliverableFileRule("image/gif", "shot.png")?.ext, "gif");
    assert.equal(deliverableFileRule("video/unknown", "cut.mp4"), null);
    const tooBig = new File([new Uint8Array(8 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" });
    assert.equal(validateDeliverableFiles([tooBig]).ok, false);
    const pdf = new File([new Uint8Array([1, 2, 3])], "brief.pdf", { type: "application/pdf" });
    assert.equal(validateDeliverableFiles([pdf]).ok, true);
    const submitForm = readFileSync("src/components/deliverable-submit-form.tsx", "utf8");
    const addForm = readFileSync("src/components/deliverable-add-files-form.tsx", "utf8");
    const fileField = readFileSync("src/components/deliverable-file-field.tsx", "utf8");
    assert.match(submitForm, /startTransition/);
    assert.match(addForm, /startTransition/);
    assert.equal(submitForm.includes("@/lib/milestone-delivery"), false);
    assert.equal(submitForm.includes("@/lib/deliverable-files"), false);
    assert.equal(fileField.includes("@/lib/deliverable-files"), false);
    assert.match(fileField, /@\/lib\/deliverable-file-rules/);
    assert.match(submitForm, /@\/lib\/deliverable-link/);
    assert.match(fileField, /Add up to \$\{DELIVERABLE_FILE_LIMIT\} files/);
    assert.equal(fileField.includes("w-2/3"), false);
  });
});

describe("holding gateway", () => {
  it("is the gateway family for Stripe, Airwallex and Kora, else null", async () => {
    const { holdingGatewayCode } = await import("./payment-provider-adapter");
    assert.equal(holdingGatewayCode("stripe"), "stripe");
    assert.equal(holdingGatewayCode("Stripe_collab"), "stripe");
    assert.equal(holdingGatewayCode("airwallex"), "airwallex");
    assert.equal(holdingGatewayCode("kora"), "kora");
    assert.equal(holdingGatewayCode("primary"), null);
    assert.equal(holdingGatewayCode(null), null);
  });
});
