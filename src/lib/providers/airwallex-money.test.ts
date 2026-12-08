import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "../db";
import { setPlatformAccountsForTests } from "../platform-accounts";
import { checkoutSessionBody, clearAirwallexMainAccountCache, clearAirwallexTokenCache, parseAirwallexMovementEvent } from "./airwallex";
import { applyAirwallexMovementEvent, applyAirwallexPayment, openAirwallexDeposit, releaseMilestoneOnAirwallex } from "./airwallex-money";

describe("Airwallex contract money building blocks", () => {
  it("pays into the main Influrios account with a one-off price tied to the deal", () => {
    const body = checkoutSessionBody({
      holdingAccountId: "acct_main",
      requestId: "deposit_f1_1",
      fundingId: "f1",
      amountMinor: 100_500,
      currency: "USD",
      title: "Spring launch",
      successUrl: "https://influrios.com/payments?returned=1",
      backUrl: "https://influrios.com/payments",
    });
    assert.equal(body.account_id, "acct_main", "Airwallex requires the receiving account");
    assert.equal("customer_data" in body, false, "no customer, so Airwallex never offers to save the card");
    assert.equal(body.line_items[0]!.price.flat_amount, 1005);
    assert.equal(body.metadata.fundingId, "f1");
    assert.equal(body.payment_intent_data.merchant_order_id, "f1");
  });

  it("reads payout and wallet transfer status events", () => {
    const event = (name: string) => JSON.stringify({ id: `evt_${name}`, name, data: { object: { id: "obj_1", request_id: "pay_m1", failure_reason: "closed" } } });
    assert.equal(parseAirwallexMovementEvent(event("payout.transfer.paid"))?.outcome, "settled");
    assert.equal(parseAirwallexMovementEvent(event("payout.transfer.failed"))?.outcome, "failed");
    assert.equal(parseAirwallexMovementEvent(event("payout.transfer.processing"))?.outcome, "in_progress");
    assert.equal(parseAirwallexMovementEvent(event("connected_account_transfer.settled"))?.kind, "wallet_transfer");
    assert.equal(parseAirwallexMovementEvent(event("connected_account_transfer.suspended"))?.outcome, "failed");
    assert.equal(parseAirwallexMovementEvent(event("payment_intent.succeeded")), null);
  });
});

describe("contract money on Airwallex", () => {
  it("collects into Holding, moves tax to Tax, waits for available money, pays the influencer and fees, and posts a returned payout", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const saved = { ...process.env };
    process.env.AIRWALLEX_CLIENT_ID = "client_test";
    process.env.AIRWALLEX_API_KEY = "key_test";
    clearAirwallexTokenCache();
    clearAirwallexMainAccountCache();
    setPlatformAccountsForTests({ "airwallex:TAX": "acct_taxWallet", "airwallex:OPERATIONS": "acct_opsWallet" });
    let available = "0";
    let attemptStatus = "CAPTURE_REQUESTED";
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
        return json({ id: `cs_${stamp}_${sessions}`, url: `https://checkout.airwallex.com/s/${sessions}`, status: "ACTIVE" }, 201);
      }
      if (path.includes("/checkout_sessions/")) return json({ id: path.split("/").pop(), url: "https://checkout.airwallex.com/s/1", status: "ACTIVE" });
      if (path.includes("/pa/payment_intents/")) return json({ id: path.split("/").pop(), status: "SUCCEEDED", latest_payment_attempt: { status: attemptStatus } });
      if (path.endsWith("/balances/current")) return json([{ currency: "USD", available_amount: available, total_amount: available }]);
      if (path.endsWith("/connected_account_transfers/create")) return json({ id: `cat_${String(body.request_id)}`, status: "PENDING" }, 201);
      if (path.endsWith("/transfers/create")) return json({ id: `po_${String(body.request_id)}`, status: "PROCESSING" }, 201);
      return json({ message: `unexpected ${path}` }, 404);
    }) as typeof fetch;

    const creator = await prisma.creator.create({ data: { slug: `awm-${stamp}`, displayName: "Money Test" } as never });
    await prisma.payoutGatewayAccount.create({
      data: { creatorId: creator.id, gateway: "airwallex", externalAccountId: `acct_led_${stamp}`, accountType: "ledger", status: "VERIFIED", beneficiaryId: `ben_${stamp}` },
    });
    const signedQuote = {
      agreementVersion: 1,
      currency: "USD",
      businessPaysCents: 100_500,
      influencerReceivesCents: 80_000,
      businessPlatformFeeCents: 10_000,
      influencerPlatformFeeCents: 10_000,
      businessTaxCents: 500,
      influencerTaxCents: 0,
      taxLines: [{ type: "business_fee_tax", ruleVersion: "us-5", basisCents: 10_000, amountCents: 500, currency: "USD", liableParty: "business", disposition: "collect" }],
      milestoneAllocations: [
        { grossCents: 40_000, businessCollaborationFeeCents: 4_000, influencerFeeCents: 4_000, influencerNetCents: 32_000 },
        { grossCents: 60_000, businessCollaborationFeeCents: 6_000, influencerFeeCents: 6_000, influencerNetCents: 48_000 },
      ],
    };
    const funding = await prisma.collaborationFunding.create({
      data: {
        jurisdictionCode: "US",
        businessName: "Money Test Co",
        creatorSlug: creator.slug,
        title: "Airwallex flow",
        // A signed deal's total is what the business pays, tax included.
        grossCents: 100_500,
        feeCents: 20_000,
        feeSnapshotJson: { financialPlan: { signedQuote } },
        serviceLevel: "contracted",
        providerCode: "airwallex",
        status: "awaiting_provider",
        milestones: {
          create: [
            { title: "Draft", amountCents: 32_000, sortOrder: 0, status: "release_scheduled", reviewWindowHours: 72 },
            { title: "Live", amountCents: 48_000, sortOrder: 1, status: "pending", reviewWindowHours: 72 },
          ],
        },
      },
      include: { milestones: { orderBy: { sortOrder: "asc" } } },
    });
    try {
      // 1. The business gets a hosted page for the signed amount plus their tax; an open page is reused.
      const opened = await openAirwallexDeposit({ fundingId: funding.id, amountCents: 100_500 });
      assert.equal(opened.ok, true, JSON.stringify(opened));
      const again = await openAirwallexDeposit({ fundingId: funding.id, amountCents: 100_500 });
      assert.equal(again.ok && again.reference, opened.ok && opened.reference);
      assert.equal(sessions, 1);
      const sessionBody = calls.find((call) => call.path.endsWith("/checkout_sessions/create"))!.body;
      assert.equal(sessionBody.account_id, "acct_main");
      assert.equal((sessionBody.line_items as { price: { flat_amount: number } }[])[0]!.price.flat_amount, 1005);

      // 2. A payment for the wrong amount moves nothing.
      const payment = (amount: number, id: string) =>
        JSON.stringify({ id, name: "payment_intent.succeeded", data: { object: { id: `int_${stamp}`, amount, currency: "USD", merchant_order_id: funding.id } } });
      const wrong = await applyAirwallexPayment(payment(900, `evt_wrong_${stamp}`));
      assert.equal(wrong.handled && wrong.result, "mismatch");

      // 3. The right payment holds the deal and moves the business tax to the Tax wallet.
      const paid = await applyAirwallexPayment(payment(1005, `evt_paid_${stamp}`));
      assert.equal(paid.handled && paid.result, "held", JSON.stringify(paid));
      const held = await prisma.collaborationFunding.findUniqueOrThrow({ where: { id: funding.id } });
      assert.equal(held.status, "held");
      assert.equal(held.providerPaymentId, `int_${stamp}`);
      const deposit = await prisma.fundingDeposit.findFirstOrThrow({ where: { fundingId: funding.id } });
      assert.equal(deposit.status, "confirmed");
      const taxCall = calls.find((call) => call.path.endsWith("/connected_account_transfers/create"))!;
      assert.equal(taxCall.body.destination, "acct_taxWallet");
      assert.equal(taxCall.body.amount, "5.00");
      const taxEntry = await prisma.ledgerEntry.findFirst({ where: { fundingId: funding.id, kind: "tax_transferred" } });
      assert.equal(taxEntry?.amountCents, 500);
      assert.equal(taxEntry?.accountPurpose, "TAX");
      // A repeated payment event posts nothing new.
      await applyAirwallexPayment(payment(1005, `evt_paid_${stamp}`));
      assert.equal(await prisma.ledgerEntry.count({ where: { fundingId: funding.id, kind: "tax_transferred" } }), 1);

      // 4. Nothing is sent while Airwallex still holds the payment back.
      const first = funding.milestones[0]!;
      const waiting = await releaseMilestoneOnAirwallex({ fundingId: funding.id, milestoneId: first.id, amountCents: 32_000 });
      assert.equal(waiting.ok, false);
      assert.equal(!waiting.ok && "waiting" in waiting && waiting.waiting, true);
      // Other deals' money in the wallet is not enough: this deal's own payment must have settled.
      available = "1000.00";
      const notSettled = await releaseMilestoneOnAirwallex({ fundingId: funding.id, milestoneId: first.id, amountCents: 32_000 });
      assert.equal(!notSettled.ok && "waiting" in notSettled && notSettled.waiting, true, JSON.stringify(notSettled));
      assert.match(!notSettled.ok ? notSettled.error : "", /settle the business payment/);
      assert.equal(calls.some((call) => call.path.endsWith("/transfers/create") && !call.path.includes("connected")), false);

      // 5. Once settled and available: the influencer is paid from Holding to their saved bank account, fees go to Operations.
      attemptStatus = "SETTLED";
      const released = await releaseMilestoneOnAirwallex({ fundingId: funding.id, milestoneId: first.id, amountCents: 32_000 });
      assert.equal(released.ok, true, JSON.stringify(released));
      const payout = calls.find((call) => call.path.endsWith("/api/v1/transfers/create"))!;
      assert.equal(payout.body.beneficiary_id, `ben_${stamp}`);
      assert.equal(payout.body.transfer_amount, "320.00");
      // Sent, not paid yet, and no fee moves before the payout is paid.
      assert.equal((await prisma.fundingMilestone.findUniqueOrThrow({ where: { id: first.id } })).status, "release_scheduled");

      // 6. Airwallex reports the payout paid: the milestone is released.
      const status = (name: string, id: string, objectId: string, requestId: string) =>
        JSON.stringify({ id, name, data: { object: { id: objectId, request_id: requestId, failure_reason: "Account closed" } } });
      const settled = await applyAirwallexMovementEvent(status("payout.transfer.paid", `evt_po_${stamp}`, `po_pay_${first.id}`, `pay_${first.id}`.slice(0, 50)));
      assert.equal(settled.handled && settled.result, "settled", JSON.stringify(settled));
      assert.equal((await prisma.fundingMilestone.findUniqueOrThrow({ where: { id: first.id } })).status, "released");
      const releases = await prisma.ledgerEntry.findMany({ where: { fundingId: funding.id, kind: "release" } });
      assert.equal(releases.reduce((sum, row) => sum + row.amountCents, 0), 32_000);

      // 7. The milestone's fees now move to Operations, and settle.
      const feeCall = calls.filter((call) => call.path.endsWith("/connected_account_transfers/create")).find((call) => call.body.destination === "acct_opsWallet");
      assert.ok(feeCall, "fees move to Operations");
      assert.equal(feeCall.body.amount, "80.00");
      const feeId = `cat_${String(feeCall.body.request_id)}`;
      const fee = await applyAirwallexMovementEvent(status("connected_account_transfer.settled", `evt_fee_${stamp}`, feeId, String(feeCall.body.request_id)));
      assert.equal(fee.handled && fee.result, "settled");
      const feeRow = await prisma.moneyMovement.findFirstOrThrow({ where: { fundingId: funding.id, kind: "fee_transfer" } });
      assert.equal(feeRow.status, "settled");
      const feeSettled = await prisma.ledgerEntry.findMany({ where: { fundingId: funding.id, kind: "fee_settled" } });
      assert.equal(feeSettled.reduce((sum, row) => sum + row.amountCents, 0), 8_000);

      // 8. The bank later returns the payout: it is posted back and the movement is marked reversed.
      const returned = await applyAirwallexMovementEvent(status("payout.transfer.failed", `evt_back_${stamp}`, `po_pay_${first.id}`, ""));
      assert.equal(returned.handled && returned.result, "returned");
      const payoutRow = await prisma.moneyMovement.findFirstOrThrow({ where: { fundingId: funding.id, kind: "influencer_payout" } });
      assert.equal(payoutRow.status, "reversed");
      assert.equal(payoutRow.failureReason, "Account closed");
    } finally {
      globalThis.fetch = realFetch;
      setPlatformAccountsForTests(null);
      for (const key of ["AIRWALLEX_CLIENT_ID", "AIRWALLEX_API_KEY"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      clearAirwallexTokenCache();
      await prisma.moneyMovement.deleteMany({ where: { fundingId: funding.id } }).catch(() => undefined);
      await prisma.collaborationFunding.delete({ where: { id: funding.id } }).catch(() => undefined);
      await prisma.creator.delete({ where: { id: creator.id } }).catch(() => undefined);
    }
  });
});
