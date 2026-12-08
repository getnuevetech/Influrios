import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "./db";
import { setPlatformAccountsForTests } from "./platform-accounts";
import { clearAirwallexMainAccountCache, clearAirwallexTokenCache, parseAirwallexBillingEvent, recurringPriceBody, subscriptionCheckoutBody } from "./providers/airwallex";
import { applyAirwallexSubscriptionEvent } from "./providers/airwallex-subscriptions";
import { addInterval, renewalTaxCents, runPayLinkRenewals, setPayLinkRenewal, startPayLinkSubscription } from "./subscription-charges";
import { subscriptionStatusForEvent, webhookDisposition } from "./webhook-idempotency";

const DAY = 24 * 60 * 60 * 1000;

describe("subscription periods and prices", () => {
  it("moves a period on by a calendar month or year", () => {
    assert.equal(addInterval(new Date("2026-01-31T10:00:00Z"), "month").toISOString(), "2026-02-28T10:00:00.000Z");
    assert.equal(addInterval(new Date("2028-01-31T10:00:00Z"), "month").toISOString(), "2028-02-29T10:00:00.000Z");
    assert.equal(addInterval(new Date("2026-12-07T10:00:00Z"), "month").toISOString(), "2027-01-07T10:00:00.000Z");
    assert.equal(addInterval(new Date("2028-02-29T10:00:00Z"), "year").toISOString(), "2029-02-28T10:00:00.000Z");
  });

  it("renews at the full price with the same tax rate after a first-period code", () => {
    assert.equal(renewalTaxCents({ chargedCents: 950, taxCents: 95, baseCents: 1900 }), 190);
    assert.equal(renewalTaxCents({ chargedCents: 1900, taxCents: 0, baseCents: 1900 }), 0);
  });

  it("treats gateway-neutral subscription events like the Stripe ones", () => {
    assert.equal(webhookDisposition({ duplicate: false, eventType: "subscription.lapsed" }), "apply");
    assert.equal(subscriptionStatusForEvent("subscription.renewed"), "active");
    assert.equal(subscriptionStatusForEvent("subscription.unpaid"), "past_due");
    assert.equal(subscriptionStatusForEvent("subscription.lapsed"), "canceled");
  });

  it("builds Airwallex subscription requests with a saved price and no card on Influrios", () => {
    const price = recurringPriceBody({ requestId: "p1", productId: "prd_1", currency: "USD", amountMinor: 1900, interval: "year", planCode: "creator_plus" });
    assert.deepEqual(price.recurring, { period: 1, period_unit: "YEAR" });
    assert.equal(price.flat_amount, 19);
    const checkout = subscriptionCheckoutBody({
      accountId: "acct_main",
      requestId: "c1",
      billingCustomerId: "bcus_1",
      priceId: "pri_1",
      taxPercent: 7.5,
      successUrl: "https://influrios.com/a",
      backUrl: "https://influrios.com/b",
      metadata: { userId: "u1", sku: "creator_plus" },
    });
    assert.equal(checkout.mode, "SUBSCRIPTION");
    assert.equal(checkout.account_id, "acct_main", "Airwallex requires the receiving account");
    assert.equal(checkout.subscription_data.default_tax_percent, 7.5);
    assert.equal(checkout.line_items[0]!.price_id, "pri_1");
    const paid = parseAirwallexBillingEvent(JSON.stringify({ id: "evt_1", name: "invoice.payment.paid", data: { object: { id: "inv_1", subscription_id: "sub_1", currency: "USD", total_amount: 20.43, total_tax_amount: 1.43, payment_status: "PAID" } } }));
    assert.equal(paid?.kind, "invoice_paid");
    if (paid?.kind === "invoice_paid") {
      assert.equal(paid.invoice.totalCents, 2043);
      assert.equal(paid.invoice.taxCents, 143);
    }
  });
});

describe("pay-link subscriptions on Airwallex", () => {
  it("starts on payment, splits Collection and Tax, sends the renewal link, renews, and ends when a period goes unpaid", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const saved = { ...process.env };
    process.env.AIRWALLEX_CLIENT_ID = "client_test";
    process.env.AIRWALLEX_API_KEY = "key_test";
    clearAirwallexTokenCache();
    clearAirwallexMainAccountCache();
    setPlatformAccountsForTests({ "airwallex:SUBSCRIPTION": "acct_collect", "airwallex:TAX": "acct_tax" });
    let sessions = 0;
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ path, body });
      const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status });
      if (path.endsWith("/authentication/login")) return json({ token: "tok" });
      if (path === "/api/v1/account") return json({ id: "acct_main" });
      if (path.endsWith("/checkout_sessions/create")) {
        sessions += 1;
        return json({ id: `cs_${stamp}_${sessions}`, url: `https://checkout.airwallex.com/s/${sessions}` }, 201);
      }
      if (path.endsWith("/connected_account_transfers/create")) return json({ id: `cat_${String(body.request_id)}`, status: "PENDING" }, 201);
      return json({ message: `unexpected ${path}` }, 404);
    }) as typeof fetch;
    const user = await prisma.user.create({ data: { email: `paylink-${stamp}@example.com`, role: "CREATOR", planTier: "STARTER" } });
    try {
      // 1. First period: a page for the price plus tax; nothing changes until it is paid.
      const started = await startPayLinkSubscription({
        gateway: "airwallex",
        userId: user.id,
        email: user.email,
        sku: "creator_plus",
        interval: "month",
        baseCents: 1900,
        amountCents: 1900,
        taxCents: 133,
        currency: "USD",
      });
      assert.equal(started.ok, true, JSON.stringify(started));
      if (!started.ok) return;
      const page = calls.find((call) => call.path.endsWith("/checkout_sessions/create"))!.body;
      assert.equal((page.line_items as { price: { flat_amount: number } }[])[0]!.price.flat_amount, 20.33);
      assert.equal((page.metadata as Record<string, string>).subscriptionChargeId, started.chargeId);
      assert.equal(page.account_id, "acct_main");
      assert.equal("customer_data" in page, false, "pay link: no customer, no saved card");
      assert.equal("payment_consent" in page || "payment_consent_data" in page, false, "no card is saved");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "STARTER");

      const pay = (chargeId: string, amount: number, id: string) =>
        JSON.stringify({ id, name: "payment_intent.succeeded", data: { object: { id: `int_${id}`, amount, currency: "USD", merchant_order_id: `sub_${chargeId}` } } });
      const wrong = await applyAirwallexSubscriptionEvent(pay(started.chargeId, 19, `evt_wrong_${stamp}`));
      assert.equal(wrong.handled && wrong.result, "mismatch");
      const paid = await applyAirwallexSubscriptionEvent(pay(started.chargeId, 20.33, `evt_first_${stamp}`));
      assert.equal(paid.handled && paid.result, "started", JSON.stringify(paid));
      const state = await prisma.subscriptionState.findFirstOrThrow({ where: { userId: user.id } });
      assert.equal(state.provider, "airwallex");
      assert.equal(state.billingMode, "pay_link");
      assert.equal(state.status, "active");
      assert.equal(state.amountCents, 1900);
      assert.equal(state.taxCents, 133);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "PLUS");

      // 2. The money: amount before tax to Collection, tax to Tax, with the tax details on the movement.
      const movements = await prisma.moneyMovement.findMany({ where: { subscriptionRef: `charge_${started.chargeId}` }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(movements.map((row) => [row.toRole, row.amountCents]), [["SUBSCRIPTION", 1900], ["TAX", 133]]);
      assert.equal((movements[1]!.detailsJson as { taxCents: number }).taxCents, 133);
      // A repeated event moves nothing again.
      await applyAirwallexSubscriptionEvent(pay(started.chargeId, 20.33, `evt_first_${stamp}`));
      assert.equal(await prisma.moneyMovement.count({ where: { subscriptionRef: `charge_${started.chargeId}` } }), 2);

      // 3. A week before the period ends: the renewal charge opens and the subscriber gets the link.
      const end = state.currentPeriodEnd!;
      assert.equal((await runPayLinkRenewals(new Date(end.getTime() - 10 * DAY))).opened, 0);
      await runPayLinkRenewals(new Date(end.getTime() - 6 * DAY));
      const renewal = await prisma.subscriptionCharge.findFirstOrThrow({ where: { subscriptionId: state.id, kind: "renewal" } });
      assert.equal(renewal.amountCents + renewal.taxCents, 2033);
      assert.equal(renewal.periodStart.toISOString(), end.toISOString());
      const notice = await prisma.accountNotice.findFirstOrThrow({ where: { userId: user.id, kind: "subscription_renewal" } });
      assert.equal(notice.href, `/billing/pay/${renewal.id}`);
      // Running again does not open a second charge.
      await runPayLinkRenewals(new Date(end.getTime() - 5 * DAY));
      assert.equal(await prisma.subscriptionCharge.count({ where: { subscriptionId: state.id, kind: "renewal" } }), 1);

      // 4. Paying the renewal moves the period on.
      const renewed = await applyAirwallexSubscriptionEvent(pay(renewal.id, 20.33, `evt_renew_${stamp}`));
      assert.equal(renewed.handled && renewed.result, "renewed", JSON.stringify(renewed));
      const next = await prisma.subscriptionState.findUniqueOrThrow({ where: { id: state.id } });
      assert.equal(next.currentPeriodEnd!.toISOString(), addInterval(end, "month").toISOString());

      // 5. Turning renewal off and on again keeps the next link usable.
      await runPayLinkRenewals(new Date(next.currentPeriodEnd!.getTime() - 6 * DAY));
      await setPayLinkRenewal({ subscriptionId: state.id, renew: false });
      await setPayLinkRenewal({ subscriptionId: state.id, renew: true });
      const third = await prisma.subscriptionCharge.findFirstOrThrow({ where: { subscriptionId: state.id, kind: "renewal", periodStart: next.currentPeriodEnd! } });
      assert.equal(third.status, "open");

      // 6. Unpaid: payment due at the period end, then the plan ends after the grace days.
      await runPayLinkRenewals(new Date(next.currentPeriodEnd!.getTime() + 1 * DAY));
      assert.equal((await prisma.subscriptionState.findUniqueOrThrow({ where: { id: state.id } })).status, "past_due");
      await runPayLinkRenewals(new Date(next.currentPeriodEnd!.getTime() + 4 * DAY));
      assert.equal((await prisma.subscriptionState.findUniqueOrThrow({ where: { id: state.id } })).status, "canceled");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "STARTER");
      assert.equal((await prisma.subscriptionCharge.findUniqueOrThrow({ where: { id: third.id } })).status, "expired");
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
});

describe("Airwallex subscriptions (gateway mode)", () => {
  it("starts from the completed checkout, splits each paid invoice, and ends when Airwallex cancels", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const saved = { ...process.env };
    process.env.AIRWALLEX_CLIENT_ID = "client_test";
    process.env.AIRWALLEX_API_KEY = "key_test";
    clearAirwallexTokenCache();
    setPlatformAccountsForTests({ "airwallex:SUBSCRIPTION": "acct_collect", "airwallex:TAX": "acct_tax" });
    const user = await prisma.user.create({ data: { email: `awsub-${stamp}@example.com`, role: "CREATOR", planTier: "STARTER" } });
    const subId = `sub_aw_${stamp}`;
    let status = "ACTIVE";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status });
      if (path.endsWith("/authentication/login")) return json({ token: "tok" });
      if (path.endsWith(`/billing/subscriptions/${subId}`)) {
        return json({ id: subId, status, current_period_starts_at: "2026-12-07T00:00:00Z", current_period_ends_at: "2027-01-07T00:00:00Z", cancel_at_period_end: false, metadata: {} });
      }
      if (path.endsWith(`/billing/invoices/inv_${stamp}`)) {
        return json({ id: `inv_${stamp}`, subscription_id: subId, currency: "USD", total_amount: 20.33, total_tax_amount: 1.33, payment_status: "PAID" });
      }
      if (path.endsWith("/connected_account_transfers/create")) return json({ id: `cat_${String(body.request_id)}`, status: "PENDING" }, 201);
      return json({ message: `unexpected ${path}` }, 404);
    }) as typeof fetch;
    try {
      const completed = await applyAirwallexSubscriptionEvent(
        JSON.stringify({
          id: `evt_done_${stamp}`,
          name: "checkout_session.completed",
          data: { object: { id: `cs_${stamp}`, subscription_id: subId, metadata: { userId: user.id, sku: "creator_plus", interval: "month" } } },
        }),
      );
      assert.equal(completed.handled && completed.result, "subscription.active", JSON.stringify(completed));
      const state = await prisma.subscriptionState.findUniqueOrThrow({ where: { provider_externalId: { provider: "airwallex", externalId: subId } } });
      assert.equal(state.billingMode, "gateway");
      assert.equal(state.currentPeriodEnd?.toISOString(), "2027-01-07T00:00:00.000Z");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "PLUS");

      const invoice = await applyAirwallexSubscriptionEvent(
        JSON.stringify({ id: `evt_inv_${stamp}`, name: "invoice.payment.paid", data: { object: { id: `inv_${stamp}`, subscription_id: subId } } }),
      );
      assert.equal(invoice.handled && invoice.result, "split");
      const movements = await prisma.moneyMovement.findMany({ where: { subscriptionRef: `inv_inv_${stamp}` }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(movements.map((row) => [row.toRole, row.amountCents]), [["SUBSCRIPTION", 1900], ["TAX", 133]]);

      status = "CANCELLED";
      await applyAirwallexSubscriptionEvent(
        JSON.stringify({ id: `evt_cancel_${stamp}`, name: "subscription.cancelled", data: { object: { id: subId, status: "CANCELLED", metadata: {} } } }),
      );
      assert.equal((await prisma.subscriptionState.findUniqueOrThrow({ where: { id: state.id } })).status, "canceled");
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).planTier, "STARTER");
    } finally {
      globalThis.fetch = realFetch;
      setPlatformAccountsForTests(null);
      for (const key of ["AIRWALLEX_CLIENT_ID", "AIRWALLEX_API_KEY"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      clearAirwallexTokenCache();
      await prisma.moneyMovement.deleteMany({ where: { subscriptionRef: `inv_inv_${stamp}` } }).catch(() => undefined);
      await prisma.subscriptionState.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
      await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
    }
  });
});
