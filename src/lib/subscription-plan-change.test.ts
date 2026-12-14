import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "./db";
import { setPlatformAccountsForTests } from "./platform-accounts";
import { clearAirwallexMainAccountCache, clearAirwallexTokenCache } from "./providers/airwallex";
import { applyAirwallexSubscriptionEvent, confirmAirwallexCharge, confirmAirwallexChargesFor } from "./providers/airwallex-subscriptions";
import {
  pendingPayLinkPlan,
  payLinkChangeQuote,
  runPayLinkRenewals,
  sameRateTaxCents,
  schedulePayLinkChange,
  startPayLinkChange,
  startPayLinkSubscription,
} from "./subscription-charges";
import { taxMethodNeedsLocation } from "./tax-settings";
import { tierUpdateFields } from "./billing-interval";
import { presentPlanCharge } from "./admin-subscription-view";
import { receiptFacts } from "./plan-receipts";
import { recurringOfferFor } from "./billing";
import { ensureOwnedBusinessWorkspace } from "./business";

const DAY = 24 * 60 * 60 * 1000;

describe("plan changes on a pay-link subscription", () => {
  it("credits the unused part of the paid period against an upgrade", () => {
    const start = new Date("2026-12-01T00:00:00Z");
    const end = new Date("2026-12-31T00:00:00Z");
    const quote = payLinkChangeQuote({ paidCents: 2500, periodStart: start, periodEnd: end, targetCents: 2900, now: new Date("2026-12-16T00:00:00Z") });
    assert.deepEqual(quote, { kind: "now", creditCents: 1250, dueCents: 1650 });
    // Past the period end nothing is left to credit.
    assert.equal(payLinkChangeQuote({ paidCents: 2500, periodStart: start, periodEnd: end, targetCents: 2900, now: new Date("2027-01-02T00:00:00Z") }).creditCents, 0);
  });

  it("waits for the renewal when the credit covers the new plan (a downgrade)", () => {
    const quote = payLinkChangeQuote({
      paidCents: 2900,
      periodStart: new Date("2026-12-01T00:00:00Z"),
      periodEnd: new Date("2026-12-31T00:00:00Z"),
      targetCents: 99,
      now: new Date("2026-12-02T00:00:00Z"),
    });
    assert.equal(quote.kind, "at_renewal");
    assert.equal(quote.dueCents, 0);
  });

  it("keeps the tax rate on a new price and reads a scheduled plan", () => {
    assert.equal(sameRateTaxCents({ currentAmountCents: 2500, currentTaxCents: 125, nextAmountCents: 2900 }), 145);
    assert.equal(sameRateTaxCents({ currentAmountCents: 2500, currentTaxCents: 0, nextAmountCents: 2900 }), 0);
    assert.deepEqual(pendingPayLinkPlan({ pendingPriceId: "plan:creator_plus", pendingInterval: "month" }), { sku: "creator_plus", interval: "month" });
    assert.equal(pendingPayLinkPlan({ pendingPriceId: "price_123", pendingInterval: "year" }), null, "a Stripe schedule is not a pay-link change");
  });

  it("names the new plan on a Stripe price change so the webhook follows it", () => {
    assert.equal(tierUpdateFields({ itemId: "si_1", priceId: "price_1", quantity: 1, sku: "creator_pro" })["metadata[sku]"], "creator_pro");
    assert.equal("metadata[sku]" in tierUpdateFields({ itemId: "si_1", priceId: "price_1", quantity: 1 }), false);
  });

  it("fills the receipt with the real reference, amount and period", () => {
    const facts = receiptFacts({ reference: "int_123", totalCents: 2625, currency: "usd", periodStart: new Date("2026-12-14T00:00:00Z"), periodEnd: new Date("2027-01-14T00:00:00Z") });
    assert.deepEqual(facts, { invoice_number: "int_123", invoice_paid: "$26.25", billing_period: "Dec 14, 2026 to Jan 14, 2027" });
  });

  it("lists an Airwallex plan payment for admin with its gateway and amount", () => {
    const row = presentPlanCharge({
      id: "chg1", gateway: "airwallex", kind: "change", status: "open", sku: "creator_pro", amountCents: 1650, taxCents: 83, currency: "USD",
      checkoutRef: "cs_1", paymentId: "", createdAt: new Date("2026-12-14T10:00:00Z"), paidAt: null,
      accountName: "Ag", email: "a@example.com", planName: "Influencer Pro", environment: "Sandbox", confirmable: true,
    });
    assert.equal(row.gateway, "Airwallex");
    assert.equal(row.amountLabel, "$17.33");
    assert.equal(row.kindLabel, "Plan change");
    assert.equal(row.displayStatus, "open");
    assert.equal(row.canConfirm, true);
  });

  it("asks for a postal code only where tax is worked out from the location", () => {
    assert.equal(taxMethodNeedsLocation("percentage"), false);
    assert.equal(taxMethodNeedsLocation("automatic"), true);
    assert.equal(taxMethodNeedsLocation("location"), true);
    assert.equal(taxMethodNeedsLocation(undefined), false);
  });

  it("confirms a paid page without the webhook, upgrades on the same gateway, and downgrades at renewal", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const saved = { ...process.env };
    process.env.AIRWALLEX_CLIENT_ID = "client_test";
    process.env.AIRWALLEX_API_KEY = "key_test";
    clearAirwallexTokenCache();
    clearAirwallexMainAccountCache();
    setPlatformAccountsForTests({ "airwallex:SUBSCRIPTION": "acct_collect", "airwallex:TAX": "acct_tax" });
    let sessions = 0;
    // Each payment page's intent: its amount, and whether the payer has paid (authorised first, then captured).
    const intents = new Map<string, { amount: number; status: string }>();
    const captures: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status });
      if (path.endsWith("/authentication/login")) return json({ token: "tok" });
      if (path === "/api/v1/account") return json({ id: "acct_main" });
      if (path.endsWith("/checkout_sessions/create")) {
        sessions += 1;
        const id = `cs_${stamp}_${sessions}`;
        const amount = (body.line_items as { price: { flat_amount: number } }[])[0]!.price.flat_amount;
        intents.set(`int_${id}`, { amount, status: "REQUIRES_PAYMENT_METHOD" });
        return json({ id, url: `https://checkout.airwallex.com/s/${sessions}` }, 201);
      }
      const session = path.match(/\/checkout_sessions\/(cs_[^/]+)$/);
      if (session) return json({ id: session[1], status: "ACTIVE", url: "https://checkout.airwallex.com/s/x", payment_intent_id: `int_${session[1]}` });
      const capture = path.match(/\/payment_intents\/([^/]+)\/capture$/);
      if (capture) {
        captures.push(capture[1]!);
        intents.get(capture[1]!)!.status = "SUCCEEDED";
        return json({ id: capture[1], status: "SUCCEEDED" });
      }
      const intent = path.match(/\/payment_intents\/([^/]+)$/);
      if (intent) {
        const row = intents.get(intent[1]!);
        return row ? json({ id: intent[1], status: row.status, amount: row.amount, currency: "USD" }) : json({ message: "not found" }, 404);
      }
      if (path.endsWith("/connected_account_transfers/create")) return json({ id: `cat_${String(body.request_id)}`, status: "PENDING" }, 201);
      return json({ message: `unexpected ${path}` }, 404);
    }) as typeof fetch;
    const user = await prisma.user.create({ data: { email: `planchange-${stamp}@example.com`, role: "CREATOR", planTier: "STARTER" } });
    const payPage = async (chargeId: string) => {
      const charge = await prisma.subscriptionCharge.findUniqueOrThrow({ where: { id: chargeId } });
      intents.get(`int_${charge.checkoutRef}`)!.status = "REQUIRES_CAPTURE";
    };
    try {
      // 1. Plus on Airwallex. The payer pays, the webhook never comes: returning to Billing confirms it.
      const first = await startPayLinkSubscription({
        gateway: "airwallex",
        userId: user.id,
        email: user.email,
        sku: "creator_plus",
        interval: "month",
        baseCents: 2500,
        amountCents: 2500,
        taxCents: 125,
        currency: "USD",
      });
      assert.equal(first.ok, true, JSON.stringify(first));
      if (!first.ok) return;
      assert.deepEqual(await confirmAirwallexChargesFor(user.id), ["requires_payment_method"], "not paid yet: nothing changes");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "STARTER");
      await payPage(first.chargeId);
      assert.deepEqual(await confirmAirwallexChargesFor(user.id), ["started"]);
      assert.equal(captures.length, 1, "an authorised payment is captured");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "PLUS");
      const paidFirst = await prisma.subscriptionCharge.findUniqueOrThrow({ where: { id: first.chargeId } });
      assert.equal(paidFirst.status, "paid");
      // The webhook arriving late changes nothing and moves no money twice.
      const late = await applyAirwallexSubscriptionEvent(
        JSON.stringify({ id: `evt_late_${stamp}`, name: "payment_intent.succeeded", data: { object: { id: paidFirst.paymentId, amount: 26.25, currency: "USD", merchant_order_id: `sub_${first.chargeId}` } } }),
      );
      assert.equal(late.handled && late.result, "duplicate");
      assert.equal(await prisma.moneyMovement.count({ where: { subscriptionRef: `charge_${first.chargeId}` } }), 2);
      // One receipt for the payment, however many confirmations arrived.
      assert.equal(await prisma.auditLog.count({ where: { action: "plan_receipt_sent", objectId: `receipt:${paidFirst.paymentId}` } }), 1);
      assert.equal((await confirmAirwallexCharge(first.chargeId)).result, "paid");

      // 2. Upgrade to Pro on the same gateway: a change page for the price less the credit.
      const state = await prisma.subscriptionState.findFirstOrThrow({ where: { userId: user.id } });
      const change = await startPayLinkChange({ subscriptionId: state.id, email: user.email, sku: "creator_pro", interval: "month", baseCents: 2900, amountCents: 1650, taxCents: 83 });
      assert.equal(change.ok, true, JSON.stringify(change));
      if (!change.ok) return;
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "PLUS", "nothing changes before payment");
      await payPage(change.chargeId);
      assert.equal((await confirmAirwallexCharge(change.chargeId)).result, "changed");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "PRO");
      const upgraded = await prisma.subscriptionState.findUniqueOrThrow({ where: { id: state.id } });
      assert.equal(upgraded.sku, "creator_pro");
      assert.equal(upgraded.amountCents, 2900);
      assert.equal(upgraded.taxCents, 146, "renewals charge the full Pro price at the same tax rate");
      assert.equal(await prisma.subscriptionState.count({ where: { userId: user.id } }), 1, "still one subscription");

      // 3. Downgrade back to Plus: scheduled for the renewal; the renewal link charges Plus and switches the plan.
      const scheduled = await schedulePayLinkChange({ subscriptionId: state.id, sku: "creator_plus", interval: "month" });
      assert.equal(scheduled.ok, true);
      const end = upgraded.currentPeriodEnd!;
      await runPayLinkRenewals(new Date(end.getTime() - 6 * DAY));
      const renewal = await prisma.subscriptionCharge.findFirstOrThrow({ where: { subscriptionId: state.id, kind: "renewal" } });
      assert.equal(renewal.sku, "creator_plus");
      assert.equal(renewal.amountCents, 1900, "the Plus price from the catalog");
      assert.equal(renewal.taxCents, 96, "at the rate the subscriber pays");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "PRO", "Pro stays until the paid period ends");
      const renewed = await applyAirwallexSubscriptionEvent(
        JSON.stringify({ id: `evt_renew_${stamp}`, name: "payment_intent.succeeded", data: { object: { id: `int_r_${stamp}`, amount: (renewal.amountCents + renewal.taxCents) / 100, currency: "USD", merchant_order_id: `sub_${renewal.id}` } } }),
      );
      assert.equal(renewed.handled && renewed.result, "renewed", JSON.stringify(renewed));
      const after = await prisma.subscriptionState.findUniqueOrThrow({ where: { id: state.id } });
      assert.equal(after.sku, "creator_plus");
      assert.equal(after.pendingPriceId, "");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "PLUS");
    } finally {
      globalThis.fetch = realFetch;
      setPlatformAccountsForTests(null);
      for (const key of ["AIRWALLEX_CLIENT_ID", "AIRWALLEX_API_KEY"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      clearAirwallexTokenCache();
      const charges = await prisma.subscriptionCharge.findMany({ where: { userId: user.id }, select: { id: true } });
      await prisma.moneyMovement.deleteMany({ where: { subscriptionRef: { in: charges.map((row) => `charge_${row.id}`) } } }).catch(() => undefined);
      await prisma.subscriptionCharge.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
      await prisma.subscriptionState.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
      await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
    }
  });
  it("runs a business plan the same way, including a new admin plan with no Stripe price", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const saved = { ...process.env };
    process.env.AIRWALLEX_CLIENT_ID = "client_test";
    process.env.AIRWALLEX_API_KEY = "key_test";
    delete process.env.STRIPE_SECRET_KEY;
    clearAirwallexTokenCache();
    clearAirwallexMainAccountCache();
    setPlatformAccountsForTests({ "airwallex:SUBSCRIPTION": "acct_collect", "airwallex:TAX": "acct_tax" });
    let sessions = 0;
    const paid = new Set<string>();
    const amounts = new Map<string, number>();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status });
      if (path.endsWith("/authentication/login")) return json({ token: "tok" });
      if (path === "/api/v1/account") return json({ id: "acct_main" });
      if (path.endsWith("/checkout_sessions/create")) {
        sessions += 1;
        const id = `csb_${stamp}_${sessions}`;
        amounts.set(id, (body.line_items as { price: { flat_amount: number } }[])[0]!.price.flat_amount);
        return json({ id, url: `https://checkout.airwallex.com/s/${id}` }, 201);
      }
      const session = path.match(/\/checkout_sessions\/(csb_[^/]+)$/);
      if (session) return json({ id: session[1], status: "ACTIVE", url: "https://checkout.airwallex.com/s/x", payment_intent_id: `int_${session[1]}` });
      const intent = path.match(/\/payment_intents\/int_(csb_[^/]+)$/);
      if (intent) return json({ id: `int_${intent[1]}`, status: paid.has(intent[1]!) ? "SUCCEEDED" : "REQUIRES_PAYMENT_METHOD", amount: amounts.get(intent[1]!), currency: "USD" });
      if (path.endsWith("/connected_account_transfers/create")) return json({ id: `cat_${String(body.request_id)}`, status: "PENDING" }, 201);
      return json({ message: `unexpected ${path}` }, 404);
    }) as typeof fetch;
    const code = `BIZ_NEW_${stamp.toUpperCase()}`.slice(0, 32);
    const user = await prisma.user.create({ data: { email: `bizplan-${stamp}@example.com`, role: "BUSINESS", planTier: "STARTER" } });
    try {
      const workspace = await ensureOwnedBusinessWorkspace(user.id);
      // A plan an admin creates later: priced, no Stripe price at all.
      await prisma.entitlementPlan.create({ data: { code, name: "Business New", audience: "business", amountCents: 9900, limitsJson: {}, featuresJson: {} } });
      const offer = await recurringOfferFor(code, "month");
      assert.equal(offer.ok && offer.offer.amountCents, 9900, "priced without Stripe");

      const first = await startPayLinkSubscription({ gateway: "airwallex", userId: user.id, email: user.email, sku: "business_pro", interval: "month", baseCents: 4900, amountCents: 4900, taxCents: 0, currency: "USD" });
      assert.equal(first.ok, true, JSON.stringify(first));
      if (!first.ok) return;
      paid.add((await prisma.subscriptionCharge.findUniqueOrThrow({ where: { id: first.chargeId } })).checkoutRef);
      assert.deepEqual(await confirmAirwallexChargesFor(user.id), ["started"]);
      assert.equal((await prisma.businessWorkspace.findUniqueOrThrow({ where: { id: workspace.businessId } })).plan, "BUSINESS_PRO");

      const state = await prisma.subscriptionState.findFirstOrThrow({ where: { userId: user.id } });
      const change = await startPayLinkChange({ subscriptionId: state.id, email: user.email, sku: code, interval: "month", baseCents: 9900, amountCents: 5000, taxCents: 0 });
      assert.equal(change.ok, true, JSON.stringify(change));
      if (!change.ok) return;
      paid.add((await prisma.subscriptionCharge.findUniqueOrThrow({ where: { id: change.chargeId } })).checkoutRef);
      assert.equal((await confirmAirwallexCharge(change.chargeId)).result, "changed");
      assert.equal((await prisma.businessWorkspace.findUniqueOrThrow({ where: { id: workspace.businessId } })).plan, code, "the new admin plan is live on the workspace");
      assert.equal((await prisma.subscriptionState.findUniqueOrThrow({ where: { id: state.id } })).sku, code);
    } finally {
      globalThis.fetch = realFetch;
      setPlatformAccountsForTests(null);
      for (const key of ["AIRWALLEX_CLIENT_ID", "AIRWALLEX_API_KEY", "STRIPE_SECRET_KEY"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      clearAirwallexTokenCache();
      const charges = await prisma.subscriptionCharge.findMany({ where: { userId: user.id }, select: { id: true } });
      await prisma.moneyMovement.deleteMany({ where: { subscriptionRef: { in: charges.map((row) => `charge_${row.id}`) } } }).catch(() => undefined);
      await prisma.subscriptionCharge.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
      await prisma.subscriptionState.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
      await prisma.businessWorkspace.deleteMany({ where: { ownerUserId: user.id } }).catch(() => undefined);
      await prisma.businessProfile.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
      await prisma.entitlementPlan.deleteMany({ where: { code } }).catch(() => undefined);
      await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
    }
  });
});
