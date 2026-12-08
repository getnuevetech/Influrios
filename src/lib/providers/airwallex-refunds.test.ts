import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "../db";
import { setPlatformAccountsForTests } from "../platform-accounts";
import { explainReconciliationItem } from "../gateway-reconciliation";
import { airwallexToken, clearAirwallexMainAccountCache, clearAirwallexTokenCache, getAirwallexLegalEntityId, humanizeAirwallexHttpError, isAirwallexAccountId, loginAirwallex, parseAirwallexRefundEvent, type AirwallexBalanceEntry } from "./airwallex";
import { splitAirwallexSubscriptionPayment } from "./airwallex-subscriptions";
import { applyAirwallexRefundEvent, refundDealOnAirwallex } from "./airwallex-money";
import { classifyBalanceEntry, feesByCurrency, reconcileAirwallexDay } from "./airwallex-reconciliation";

const entry = (patch: Partial<AirwallexBalanceEntry>): AirwallexBalanceEntry => ({
  id: "bh_1",
  amountCents: 0,
  feeCents: 0,
  balanceCents: 0,
  currency: "USD",
  source: "",
  sourceType: "",
  transactionType: "",
  description: "",
  postedAt: new Date("2026-12-05T10:00:00Z"),
  ...patch,
});

function useAirwallex(handler: (path: string, body: Record<string, unknown>, headers: Record<string, string>, method: string) => Response | null) {
  const saved = { ...process.env };
  process.env.AIRWALLEX_CLIENT_ID = "client_test";
  process.env.AIRWALLEX_API_KEY = "key_test";
  clearAirwallexTokenCache();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const parsed = new URL(String(url));
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (parsed.pathname.endsWith("/authentication/login")) {
      // Logging in as another account in the organisation gives that account's own token.
      const loginAs = ((init?.headers ?? {}) as Record<string, string>)["x-login-as"];
      return new Response(JSON.stringify({ token: loginAs ? `tok:${loginAs}` : "tok" }), { status: 200 });
    }
    return handler(parsed.pathname + parsed.search, body, headers, init?.method ?? "GET") ?? new Response(JSON.stringify({ message: "unexpected" }), { status: 404 });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = realFetch;
    for (const key of ["AIRWALLEX_CLIENT_ID", "AIRWALLEX_API_KEY"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    clearAirwallexTokenCache();
  };
}

describe("Airwallex refund and reconciliation building blocks", () => {
  it("reads refund events; accepted and settled both mean done", () => {
    const event = (name: string) =>
      parseAirwallexRefundEvent(JSON.stringify({ id: `evt_${name}`, name, data: { object: { id: "rf_1", request_id: "refund_f_1", amount: 12.5, currency: "USD", metadata: { fundingId: "f" }, failure_details: { message: "Card closed" } } } }));
    assert.equal(event("refund.accepted")?.outcome, "done");
    assert.equal(event("refund.settled")?.outcome, "done");
    assert.equal(event("refund.received")?.outcome, "in_progress");
    assert.equal(event("refund.failed")?.reason, "Card closed");
    assert.equal(event("refund.accepted")?.amountCents, 1250);
    assert.equal(parseAirwallexRefundEvent(JSON.stringify({ id: "e", name: "payment_intent.succeeded", data: { object: {} } })), null);
  });

  it("matches balance changes to records, fees and reserves; leaves the rest to explain", () => {
    const known = new Map([["int_1", "deal payment f1"]]);
    assert.equal(classifyBalanceEntry(entry({ source: "int_1", sourceType: "PAYMENT" }), known), "deal payment f1");
    assert.equal(classifyBalanceEntry(entry({ source: "fee_9", sourceType: "FEE" }), known), "Airwallex fee");
    assert.equal(classifyBalanceEntry(entry({ transactionType: "PAYMENT_RESERVE_HOLD" }), known), "Airwallex payment reserve");
    assert.equal(classifyBalanceEntry(entry({ source: "po_x", sourceType: "PAYOUT" }), known), null);
    assert.deepEqual(feesByCurrency([entry({ feeCents: 30 }), entry({ sourceType: "FEE", amountCents: -50 }), entry({ currency: "EUR", feeCents: 5 })]), { USD: 80, EUR: 5 });
  });
});

describe("Influrios legal entity", () => {
  it("is read from the main Airwallex account, so admin does not have to enter it", async () => {
    const restore = useAirwallex((path) =>
      path === "/api/v1/account" ? new Response(JSON.stringify({ id: "acct_main", account_details: { legal_entity_id: "le_influrios", legal_entity_type: "BUSINESS" } }), { status: 200 }) : null,
    );
    try {
      const login = await airwallexToken({ baseUrl: "https://api.sandbox.airwallex.com", clientId: "client_test", apiKey: "key_test" });
      assert.equal(login.ok, true);
      if (!login.ok) return;
      const read = await getAirwallexLegalEntityId({ baseUrl: "https://api.sandbox.airwallex.com", token: login.token });
      assert.deepEqual(read, { ok: true, legalEntityId: "le_influrios" });
    } finally {
      restore();
    }
  });
});

describe("Airwallex account setup", () => {
  it("names the missing API key permissions instead of a bare refusal", () => {
    const message = humanizeAirwallexHttpError(403, JSON.stringify({ code: "insufficient_permissions", message: "Insufficient permissions" }));
    assert.match(message, /missing a permission/);
    assert.match(message, /balances \(read\)/);
  });

  it("names the fields Airwallex says are wrong", () => {
    const message = humanizeAirwallexHttpError(
      400,
      JSON.stringify({ code: "validation_failed", message: "The request failed our schema validation.", details: { errors: [{ source: "beneficiary.bank_details.bank_account_category", code: "required" }] } }),
    );
    assert.match(message, /fields: beneficiary\.bank_details\.bank_account_category/);
  });

  it("recognises Airwallex account ids and explains a malformed one", async () => {
    assert.equal(isAirwallexAccountId("acct_Ez8rpItcMMmRr0CBPPCC8w"), true);
    assert.equal(isAirwallexAccountId("acct_fJSE94I0O8C-lB3AgFH88w"), true);
    assert.equal(isAirwallexAccountId("3f2c9a1e-1111-2222-3333-444455556666"), false);
    assert.equal(isAirwallexAccountId("Influrios Collection"), false);
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ code: "invalid_argument", message: "The 'x-login-as' header value is in an invalid account ID format." }), { status: 400 })) as typeof fetch;
    const login = await loginAirwallex({ baseUrl: "https://api-demo.airwallex.com", clientId: "c", apiKey: "k", loginAs: "bad-id", fetchImpl, sleep: async () => undefined });
    assert.equal(login.ok, false);
    assert.match(login.ok ? "" : login.error, /"bad-id" is not an Airwallex account id/);
  });

  it("logs in as the saved main account, so a key linked to several accounts gets account access", async () => {
    clearAirwallexTokenCache();
    const seen: Record<string, string>[] = [];
    const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return new Response(JSON.stringify({ token: "tok", expires_at: new Date(Date.now() + 3600_000).toISOString() }), { status: 201 });
    }) as typeof fetch;
    const login = await airwallexToken({ baseUrl: "https://api-demo.airwallex.com", clientId: "c", apiKey: "k-main", loginAs: "acct_main", fetchImpl });
    assert.equal(login.ok, true);
    assert.equal(seen[0]!["x-login-as"], "acct_main");
    clearAirwallexTokenCache();
  });

  it("keeps subscription money in place when Collection is the main account, and still moves the tax", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    clearAirwallexMainAccountCache();
    setPlatformAccountsForTests({ "airwallex:SUBSCRIPTION": "acct_main", "airwallex:TAX": "acct_taxWallet" });
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    const restore = useAirwallex((path, body) => {
      calls.push({ path, body });
      if (path === "/api/v1/account") return new Response(JSON.stringify({ id: "acct_main" }), { status: 200 });
      if (path.endsWith("/connected_account_transfers/create")) return new Response(JSON.stringify({ id: `tr_${String(body.request_id)}`, status: "NEW" }), { status: 201 });
      return null;
    });
    try {
      const split = await splitAirwallexSubscriptionPayment({ ref: `charge_same_${stamp}`, netCents: 1900, taxCents: 133, currency: "USD", details: { taxType: "subscription_tax" } });
      assert.equal(split.ok, true, JSON.stringify(split));
      const sent = calls.filter((call) => call.path.endsWith("/connected_account_transfers/create"));
      assert.deepEqual(sent.map((call) => call.body.destination), ["acct_taxWallet"], "only the tax leaves the main account");
      const rows = await prisma.moneyMovement.findMany({ where: { subscriptionRef: `charge_same_${stamp}` }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(rows.map((row) => [row.toRole, row.status]), [["SUBSCRIPTION", "settled"], ["TAX", "sent"]]);
      assert.match(rows[0]!.externalRef, /^same-account:/);
    } finally {
      restore();
      setPlatformAccountsForTests(null);
      clearAirwallexMainAccountCache();
      await prisma.moneyMovement.deleteMany({ where: { subscriptionRef: `charge_same_${stamp}` } }).catch(() => undefined);
    }
  });
});

describe("refunds on Airwallex", () => {
  it("refunds the business, posts it when Airwallex accepts, and moves the tax share back to Holding", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    setPlatformAccountsForTests({ "airwallex:TAX": "acct_taxWallet" });
    const calls: { path: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
    const restore = useAirwallex((path, body, headers) => {
      calls.push({ path, body, headers });
      if (path.endsWith("/pa/refunds/create")) return new Response(JSON.stringify({ id: `rf_${stamp}`, status: "RECEIVED" }), { status: 201 });
      if (path === "/api/v1/account") return new Response(JSON.stringify({ id: "acct_main" }), { status: 200 });
      if (path.endsWith("/connected_account_transfers/create")) return new Response(JSON.stringify({ id: `cat_${String(body.request_id)}`, status: "PENDING" }), { status: 201 });
      return null;
    });
    const funding = await prisma.collaborationFunding.create({
      data: {
        jurisdictionCode: "US",
        businessName: "Refund Co",
        creatorSlug: `rf-${stamp}`,
        title: "Refund flow",
        grossCents: 100_500,
        feeCents: 20_000,
        // Signed deals refund through cancellation or a dispute decision, which the ledger checks; this
        // test covers the gateway side, so the deal carries no signed quote.
        feeSnapshotJson: {},
        serviceLevel: "contracted",
        providerCode: "airwallex",
        providerPaymentId: `int_${stamp}`,
        status: "awaiting_provider",
        milestones: { create: [{ title: "Draft", amountCents: 32_000, sortOrder: 0, status: "pending", reviewWindowHours: 72 }] },
      },
    });
    try {
      const { applyMarketplaceEvent } = await import("../marketplace-ledger");
      const held = await applyMarketplaceEvent({ provider: "airwallex", eventId: `held_${stamp}`, eventType: "funding.held", fundingId: funding.id, amountCents: 100_500, currency: "USD" });
      assert.equal(held.applied, true, JSON.stringify(held));
      // The deal's 500 of tax was moved to the Tax account when it was paid.
      await prisma.moneyMovement.create({
        data: { gateway: "airwallex", kind: "tax_transfer", fromRole: "COLLABORATION", toRole: "TAX", toAccountId: "acct_taxWallet", fundingId: funding.id, amountCents: 500, currency: "USD", status: "settled", externalRef: `cat_tax_${stamp}`, idempotencyKey: `airwallex:tax_${stamp}` },
      });

      assert.equal((await refundDealOnAirwallex({ fundingId: funding.id, amountCents: 200_000 })).ok, false, "never more than is held");
      const sent = await refundDealOnAirwallex({ fundingId: funding.id, amountCents: 50_250 });
      assert.equal(sent.ok, true, JSON.stringify(sent));
      const create = calls.find((call) => call.path.endsWith("/pa/refunds/create"))!;
      assert.equal(create.body.payment_intent_id, `int_${stamp}`);
      assert.equal(create.body.amount, 502.5);
      assert.equal((create.body.metadata as Record<string, string>).fundingId, funding.id);
      // Nothing moves in the ledger until Airwallex accepts the refund.
      assert.equal(await prisma.ledgerEntry.count({ where: { fundingId: funding.id, kind: "refund" } }), 0);

      const accepted = (name: string, id: string) =>
        JSON.stringify({ id, name, data: { object: { id: `rf_${stamp}`, request_id: String(create.body.request_id), amount: 502.5, currency: "USD", payment_intent_id: `int_${stamp}` } } });
      const done = await applyAirwallexRefundEvent(accepted("refund.accepted", `evt_acc_${stamp}`));
      assert.equal(done.handled && done.result, "refunded", JSON.stringify(done));
      // settled arrives later: no second refund, no second tax move.
      await applyAirwallexRefundEvent(accepted("refund.settled", `evt_set_${stamp}`));
      const refunds = await prisma.ledgerEntry.findMany({ where: { fundingId: funding.id, kind: "refund" } });
      assert.equal(refunds.reduce((sum, row) => sum + row.amountCents, 0), 50_250);

      // Half the deal was refunded, so half the tax (250) goes back from Tax to the main wallet.
      const back = calls.filter((call) => call.path.endsWith("/connected_account_transfers/create"));
      assert.equal(back.length, 1);
      // Logged in as the Tax account (another account in the organisation), not acting on its behalf.
      assert.equal(back[0]!.headers.authorization, "Bearer tok:acct_taxWallet");
      assert.equal(back[0]!.headers["x-on-behalf-of"], undefined);
      assert.equal(back[0]!.body.destination, "acct_main");
      assert.equal(back[0]!.body.amount, "2.50");
      const reversal = await prisma.ledgerEntry.findFirstOrThrow({ where: { fundingId: funding.id, kind: "tax_reversed" } });
      assert.equal(reversal.amountCents, 250);

      // A refund Airwallex rejects is flagged, not posted.
      const second = await refundDealOnAirwallex({ fundingId: funding.id, amountCents: 1_000 });
      assert.equal(second.ok, true);
      const secondCreate = calls.filter((call) => call.path.endsWith("/pa/refunds/create"))[1]!;
      const failed = await applyAirwallexRefundEvent(
        JSON.stringify({ id: `evt_fail_${stamp}`, name: "refund.failed", data: { object: { id: "rf_other", request_id: String(secondCreate.body.request_id), amount: 10, currency: "USD", failure_details: { message: "Card closed" } } } }),
      );
      assert.equal(failed.handled && failed.result, "failed");
      const failedRow = await prisma.moneyMovement.findUniqueOrThrow({ where: { idempotencyKey: `airwallex:${String(secondCreate.body.request_id)}` } });
      assert.equal(failedRow.status, "failed");
    } finally {
      restore();
      setPlatformAccountsForTests(null);
      await prisma.moneyMovement.deleteMany({ where: { fundingId: funding.id } }).catch(() => undefined);
      await prisma.collaborationFunding.delete({ where: { id: funding.id } }).catch(() => undefined);
    }
  });
});

describe("a refund the ledger refuses", () => {
  it("is flagged for admin and moves no tax back", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    setPlatformAccountsForTests({ "airwallex:TAX": "acct_taxWallet" });
    const calls: string[] = [];
    const restore = useAirwallex((path) => {
      calls.push(path);
      if (path === "/api/v1/account") return new Response(JSON.stringify({ id: "acct_main" }), { status: 200 });
      if (path.endsWith("/connected_account_transfers/create")) return new Response(JSON.stringify({ id: `cat_${stamp}`, status: "PENDING" }), { status: 201 });
      return null;
    });
    const funding = await prisma.collaborationFunding.create({
      data: { jurisdictionCode: "US", businessName: "Refused Co", creatorSlug: `rr-${stamp}`, title: "Refused refund", grossCents: 1_000, feeCents: 0, feeSnapshotJson: {}, serviceLevel: "contracted", providerCode: "airwallex", providerPaymentId: `int_rr_${stamp}`, status: "awaiting_provider" },
    });
    try {
      const { applyMarketplaceEvent } = await import("../marketplace-ledger");
      await applyMarketplaceEvent({ provider: "airwallex", eventId: `held_rr_${stamp}`, eventType: "funding.held", fundingId: funding.id, amountCents: 1_000, currency: "USD" });
      await prisma.moneyMovement.create({
        data: { gateway: "airwallex", kind: "tax_transfer", fromRole: "COLLABORATION", toRole: "TAX", toAccountId: "acct_taxWallet", fundingId: funding.id, amountCents: 50, currency: "USD", status: "settled", externalRef: `cat_tax_rr_${stamp}`, idempotencyKey: `airwallex:tax_rr_${stamp}` },
      });
      // A refund larger than what is held: the ledger refuses it.
      const refund = await prisma.moneyMovement.create({
        data: { gateway: "airwallex", kind: "refund", fromRole: "COLLABORATION", toRole: "BUSINESS", toAccountId: "", fundingId: funding.id, amountCents: 5_000, currency: "USD", status: "sent", externalRef: `rf_rr_${stamp}`, idempotencyKey: `airwallex:rr_${stamp}` },
      });
      const result = await applyAirwallexRefundEvent(
        JSON.stringify({ id: `evt_rr_${stamp}`, name: "refund.accepted", data: { object: { id: `rf_rr_${stamp}`, request_id: `rr_${stamp}`, amount: 50, currency: "USD", payment_intent_id: `int_rr_${stamp}` } } }),
      );
      assert.equal(result.handled && result.result, "rejected", JSON.stringify(result));
      assert.equal((await prisma.moneyMovement.findUniqueOrThrow({ where: { id: refund.id } })).status, "sent", "not marked settled");
      assert.equal(calls.filter((path) => path.endsWith("/connected_account_transfers/create")).length, 0, "no tax moved back");
      assert.equal(await prisma.auditLog.count({ where: { objectId: funding.id, action: "airwallex.refund_unposted" } }), 1);
    } finally {
      restore();
      setPlatformAccountsForTests(null);
      await prisma.auditLog.deleteMany({ where: { objectId: funding.id } }).catch(() => undefined);
      await prisma.ledgerEntry.deleteMany({ where: { fundingId: funding.id } }).catch(() => undefined);
      await prisma.moneyMovement.deleteMany({ where: { fundingId: funding.id } }).catch(() => undefined);
      await prisma.collaborationFunding.delete({ where: { id: funding.id } }).catch(() => undefined);
    }
  });
});

describe("daily Airwallex reconciliation", () => {
  it("lists unknown balance changes and missing transfers, and clears once explained", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const day = new Date("2020-01-15T00:00:00Z");
    setPlatformAccountsForTests({ "airwallex:TAX": "acct_taxWallet" });
    await prisma.platformGatewayAccount.deleteMany({ where: { gateway: "airwallex" } }).catch(() => undefined);
    await prisma.gatewayReconciliation.deleteMany({ where: { gateway: "airwallex", day } });
    const known = await prisma.moneyMovement.create({
      data: { gateway: "airwallex", kind: "fee_transfer", fromRole: "COLLABORATION", toRole: "OPERATIONS", toAccountId: "acct_ops", amountCents: 800, currency: "USD", status: "settled", externalRef: `cat_fee_${stamp}`, idempotencyKey: `airwallex:fee_${stamp}`, createdAt: new Date("2020-01-15T09:00:00Z") },
    });
    const missing = await prisma.moneyMovement.create({
      data: { gateway: "airwallex", kind: "tax_transfer", fromRole: "COLLABORATION", toRole: "TAX", toAccountId: "acct_tax", amountCents: 500, currency: "USD", status: "sent", externalRef: `cat_lost_${stamp}`, idempotencyKey: `airwallex:lost_${stamp}`, createdAt: new Date("2020-01-15T10:00:00Z") },
    });
    const restore = useAirwallex((path) => {
      if (path.startsWith("/api/v1/balances/history")) {
        return new Response(
          JSON.stringify({
            has_more: false,
            items: [
              { id: "bh_1", amount: -8, currency: "USD", source: `cat_fee_${stamp}`, source_type: "TRANSFER", transaction_type: "TRANSFER_OUT", posted_at: "2020-01-15T09:05:00Z" },
              { id: "bh_2", amount: -0.3, currency: "USD", source: "fee_1", source_type: "FEE", transaction_type: "FEE", posted_at: "2020-01-15T09:06:00Z" },
              { id: "bh_3", amount: -150, currency: "USD", source: "po_unknown", source_type: "PAYOUT", transaction_type: "PAYOUT", description: "Manual payout", posted_at: "2020-01-15T12:00:00Z" },
            ],
          }),
          { status: 200 },
        );
      }
      return null;
    });
    try {
      const result = await reconcileAirwallexDay(day);
      assert.equal(result.ok, true, JSON.stringify(result));
      const check = await prisma.gatewayReconciliation.findUniqueOrThrow({ where: { gateway_day_wallet: { gateway: "airwallex", day, wallet: "MAIN" } }, include: { items: true } });
      assert.equal(check.entries, 3);
      assert.equal(check.matched, 2);
      assert.equal(check.status, "review");
      assert.deepEqual(check.items.map((item) => [item.kind, item.reference]).sort(), [
        ["missing_movement", `cat_lost_${stamp}`],
        ["unmatched_entry", "po_unknown"],
      ]);
      assert.deepEqual(check.feesJson, { USD: 30 });

      const unmatched = check.items.find((item) => item.kind === "unmatched_entry")!;
      assert.equal((await explainReconciliationItem({ itemId: unmatched.id, note: "short", actor: "admin@example.com" })).ok, false);
      await explainReconciliationItem({ itemId: unmatched.id, note: "Owner withdrawal approved by finance", actor: "admin@example.com" });
      // Running the day again keeps the explanation.
      await reconcileAirwallexDay(day);
      const again = await prisma.gatewayReconciliation.findUniqueOrThrow({ where: { gateway_day_wallet: { gateway: "airwallex", day, wallet: "MAIN" } }, include: { items: true } });
      assert.equal(again.items.find((item) => item.reference === "po_unknown")?.note, "Owner withdrawal approved by finance");
      const lost = again.items.find((item) => item.kind === "missing_movement")!;
      await explainReconciliationItem({ itemId: lost.id, note: "Airwallex support confirmed it posted on the 18th", actor: "admin@example.com" });
      assert.equal((await prisma.gatewayReconciliation.findUniqueOrThrow({ where: { id: again.id } })).status, "matched");
    } finally {
      restore();
      setPlatformAccountsForTests(null);
      await prisma.gatewayReconciliation.deleteMany({ where: { gateway: "airwallex", day } }).catch(() => undefined);
      await prisma.moneyMovement.deleteMany({ where: { id: { in: [known.id, missing.id] } } }).catch(() => undefined);
    }
  });
});
