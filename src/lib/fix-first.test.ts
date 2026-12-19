import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, describe, it } from "node:test";
import { prisma } from "./db";
import { adminSetCreatorKyc } from "./kyc-document";
import { userPayerCountry } from "./payer-country";
import { stripeOneTimeCheckoutBody } from "./stripe-admin";

const slug = `fix-first-${Date.now()}`;

describe("fix first: country rules, intro fees, manual KYC, revenue shares", () => {
  after(async () => {
    await prisma.creatorKycSubmission.deleteMany({ where: { creatorSlug: slug } });
    await prisma.creator.deleteMany({ where: { slug } });
  });

  it("has no per-country provider list or full-prefunding switch anywhere", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    assert.equal(schema.includes("approvedProviderIds"), false);
    assert.equal(schema.includes("fullPrefundingEnabled"), false);
    assert.equal(schema.includes("model RevenueParty"), false);
    const runtime = readFileSync("src/lib/providers/airwallex-runtime.ts", "utf8");
    assert.equal(runtime.includes("jurisdictionAllowsAirwallexIntent"), false);
  });

  it("opens an intro fee on the paying business's country gateway, Stripe and Kora included", () => {
    const source = readFileSync("src/lib/intro-fee-checkout.ts", "utf8");
    assert.match(source, /workspacePayerCountry\(intro\.businessId\)/);
    assert.match(source, /resolveGatewayFor\(\{ countryCode, flow: "ONE_OFF" \}\)/);
    assert.match(source, /family === "stripe"/);
    assert.match(source, /family === "kora"/);
    const webhook = readFileSync("src/app/api/billing/webhook/route.ts", "utf8");
    assert.match(webhook, /purpose === "intro_fee"/);
    const kora = readFileSync("src/lib/providers/kora-checkout.ts", "utf8");
    assert.match(kora, /case "intro_fee"/);
    const body = stripeOneTimeCheckoutBody({ amountCents: 500, currency: "CAD", name: "x", successUrl: "https://a", cancelUrl: "https://a", metadata: {} });
    assert.equal(body.get("line_items[0][price_data][currency]"), "cad");
  });

  it("refuses a manual KYC decision without a reason, a country, or the checked ID details", async () => {
    await prisma.creator.create({ data: { slug, displayName: "Fix First", locationCountry: null } as never });
    await assert.rejects(adminSetCreatorKyc({ creatorSlug: slug, decision: "verified", actor: "a@x.io", reason: "short" }), /at least 8/);
    await assert.rejects(
      adminSetCreatorKyc({ creatorSlug: slug, decision: "verified", actor: "a@x.io", reason: "Checked passport on a call" }),
      /no country/,
    );
    await prisma.creator.update({ where: { slug }, data: { locationCountry: "Cameroon" } });
    await assert.rejects(
      adminSetCreatorKyc({ creatorSlug: slug, decision: "verified", actor: "a@x.io", reason: "Checked passport on a call", legalName: "", dateOfBirth: "" }),
      /Nothing was changed/,
    );
    const creator = await prisma.creator.findUnique({ where: { slug } });
    assert.notEqual(creator?.identityVerified, "VERIFIED");
    const rejected = await adminSetCreatorKyc({ creatorSlug: slug, decision: "rejected", actor: "a@x.io", reason: "ID photo did not match" });
    assert.equal((await prisma.creator.findUnique({ where: { slug } }))?.identityVerified, "REJECTED");
    const audit = await prisma.auditLog.findFirst({ where: { action: "kyc.manual_rejected", objectId: rejected.id } });
    assert.equal((audit?.after as { reason?: string } | null)?.reason, "ID photo did not match");
  });

  it("removes the manual KYC copy from Influencer accounts", () => {
    assert.equal(readFileSync("src/app/admin/accounts/actions.ts", "utf8").includes("adminSetCreatorKyc"), false);
    assert.equal(readFileSync("src/components/admin-accounts-ui.tsx", "utf8").includes("Update identity"), false);
  });

  it("finds no payer country for an unknown user", async () => {
    assert.equal(await userPayerCountry("no-such-user"), "");
  });
});
