import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, describe, it } from "node:test";
import { prisma } from "./db";
import { confirmCampaignCreditPayment, confirmPendingCampaignCredit } from "./campaign-pages/purchase";
import { resolveGatewayFor } from "./payment-gateway-resolver";

const stamp = Date.now().toString(36);

describe("every payment goes through the payer's country gateway", () => {
  const userIds: string[] = [];
  after(async () => {
    await prisma.campaignPageCredit.deleteMany({ where: { creatorUserId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("refuses a payment when the payer has no country, instead of using some other gateway", async () => {
    const choice = await resolveGatewayFor({ countryCode: null, flow: "ONE_OFF" });
    assert.equal(choice.ok, false);
    assert.match(choice.ok ? "" : choice.error, /Add your country to your profile/);
    const blank = await resolveGatewayFor({ countryCode: "  ", flow: "SUBSCRIPTION" });
    assert.equal(blank.ok, false);
  });

  it("reads a country name on a profile as its code", async () => {
    const byName = await resolveGatewayFor({ countryCode: "Nigeria", flow: "ONE_OFF" });
    const byCode = await resolveGatewayFor({ countryCode: "NG", flow: "ONE_OFF" });
    assert.deepEqual(byName, byCode);
  });

  it("prices and routes mentorship, peer fees, featured runs and extra pages by the payer's own country", () => {
    const mentorship = readFileSync("src/lib/mentorship.ts", "utf8");
    assert.match(mentorship, /userPayerCountry\(mentee\?\.userId \?\? input\.userId\)/);
    assert.match(mentorship, /countryCode: country \|\| null/);
    const peer = readFileSync("src/lib/peer-collaboration.ts", "utf8");
    assert.match(peer, /userPayerCountry\(input\.userId\)/);
    assert.equal(peer.includes("countryCode: row.jurisdiction"), false, "not the collaboration's country");
    const featured = readFileSync("src/lib/featured-placement/index.ts", "utf8");
    assert.match(featured, /resolveGatewayFor\(\{ countryCode: taxCountry \|\| null, flow: "ONE_OFF" \}\)/);
    const purchase = readFileSync("src/lib/campaign-pages/purchase.ts", "utf8");
    assert.match(purchase, /resolveGatewayFor\(\{ countryCode: country \|\| null, flow: "ONE_OFF" \}\)/);
    assert.match(purchase, /openOrderCheckout\(choice\.code/);
    assert.equal(purchase.includes("paid on Stripe only"), false);
    const providers = readFileSync("src/lib/providers.ts", "utf8");
    assert.match(providers, /purpose: "campaign_credit" as const/);
    const kora = readFileSync("src/lib/providers/kora-checkout.ts", "utf8");
    assert.match(kora, /case "campaign_credit"/);
    const jobs = readFileSync("src/lib/jobs.ts", "utf8");
    assert.match(jobs, /sweepCampaignCreditPayments\(now\)/);
    const webhook = readFileSync("src/app/api/marketplace/webhook/route.ts", "utf8");
    assert.match(webhook, /applyGatewayCampaignCreditEvent\(body\)/);
  });

  it("turns a pending extra page on once, only when the gateway holds the full price", async () => {
    const user = await prisma.user.create({ data: { email: `payer-gw-${stamp}@example.com`, role: "CREATOR" } });
    userIds.push(user.id);
    const ownerKey = `u:${user.id}`;
    const pending = await prisma.campaignPageCredit.create({
      data: { ownerKey, creatorUserId: user.id, status: "pending", gateway: "kora", checkoutSessionId: `inf_camp_${stamp}`, amountCents: 1_000, taxCents: 120, extraCents: 0, feeCents: 30, currency: "usd", purchasedByUserId: user.id },
    });
    const short = await confirmPendingCampaignCredit({ creditId: pending.id, paymentRef: `inf_camp_${stamp}`, amountCents: 1_100, currency: "USD" });
    assert.equal(short.ok, false, "less than the quoted total turns nothing on");
    assert.equal((await prisma.campaignPageCredit.findUniqueOrThrow({ where: { id: pending.id } })).status, "pending");
    const wrongRef = await confirmPendingCampaignCredit({ creditId: pending.id, paymentRef: "inf_camp_other", amountCents: 1_150, currency: "USD" });
    assert.equal(wrongRef.ok, false, "a payment for an older checkout turns nothing on");

    const results = await Promise.all([
      confirmPendingCampaignCredit({ creditId: pending.id, paymentRef: `inf_camp_${stamp}`, amountCents: 1_150, currency: "USD" }),
      confirmPendingCampaignCredit({ creditId: pending.id, paymentRef: `inf_camp_${stamp}`, amountCents: 1_150, currency: "USD" }),
    ]);
    assert.ok(results.every((r) => r.ok));
    assert.equal(results.filter((r) => r.ok && !r.duplicate).length, 1);
    const credit = await prisma.campaignPageCredit.findUniqueOrThrow({ where: { id: pending.id } });
    assert.equal(credit.status, "available");
    assert.equal(credit.gateway, "kora");
    assert.equal(await prisma.auditLog.count({ where: { action: "campaign_page.credit_bought", objectId: pending.id } }), 1);
  });

  it("a Stripe webhook for a pending Stripe checkout turns that credit on instead of adding another", async () => {
    const user = await prisma.user.create({ data: { email: `payer-gw2-${stamp}@example.com`, role: "CREATOR" } });
    userIds.push(user.id);
    const ownerKey = `u:${user.id}`;
    const pending = await prisma.campaignPageCredit.create({
      data: { ownerKey, creatorUserId: user.id, status: "pending", gateway: "stripe", checkoutSessionId: `cs_pending_${stamp}`, amountCents: 500, currency: "usd", purchasedByUserId: user.id },
    });
    const paid = await confirmCampaignCreditPayment({ checkoutSessionId: `cs_pending_${stamp}`, ownerKey, userId: user.id, amountCents: 500, currency: "usd", paid: true });
    assert.ok(paid.ok && paid.creditId === pending.id && !paid.duplicate);
    assert.equal(await prisma.campaignPageCredit.count({ where: { ownerKey } }), 1);
    const again = await confirmCampaignCreditPayment({ checkoutSessionId: `cs_pending_${stamp}`, ownerKey, userId: user.id, amountCents: 500, currency: "usd", paid: true });
    assert.ok(again.ok && again.duplicate);
  });
});
