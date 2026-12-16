import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "../db";
import { payoutAccountsReady } from "../influencer-payout-ready";
import { GATEWAY_ACCOUNT_SELECT } from "../payout-gateway-accounts";
import {
  bankFormErrors,
  bankFormFields,
  clearAirwallexTokenCache,
  connectedAccountBody,
  gatewayStatusFromAirwallex,
  influencerBeneficiary,
  ledgerAccountBody,
  nameCheckFromVerification,
} from "./airwallex";
import { acceptAirwallexTerms, airwallexOnboardingState, saveAirwallexBankAccount, splitLegalName } from "./airwallex-onboarding";

const schema = {
  fields: [
    { enabled: true, path: "beneficiary.entity_type", required: true, field: { key: "entity_type", type: "RADIO", options: [{ label: "Personal", value: "PERSONAL" }] } },
    { enabled: true, path: "beneficiary.bank_details.account_name", required: true, field: { key: "account_name", label: "Account name", type: "INPUT" } },
    {
      enabled: true,
      path: "beneficiary.bank_details.account_number",
      required: true,
      field: { key: "account_number", label: "Account number", type: "INPUT", placeholder: "0123456789" },
      rule: { type: "string", pattern: "[0-9]{10}" },
    },
    {
      enabled: true,
      path: "beneficiary.bank_details.local_clearing_system",
      required: true,
      field: { key: "local_clearing_system", label: "Clearing system", type: "SELECT", options: [{ label: "NIP", value: "NIP" }] },
    },
    { enabled: true, path: "beneficiary.address.city", required: false, field: { key: "city", label: "City", type: "INPUT" } },
    { enabled: false, path: "beneficiary.hidden", required: true, field: { key: "hidden", type: "INPUT" } },
  ],
};

describe("Airwallex onboarding building blocks", () => {
  it("opens a ledger account with the person's own Global Recipient acceptance", () => {
    const body = ledgerAccountBody({
      identifier: "cr_1",
      email: "a@example.com",
      firstName: "Amina Grace",
      lastName: "Okafor",
      dateOfBirth: "1995-06-01",
      countryCode: "NG",
      industryCategoryCode: "ICCV3_0001",
      profileUrl: "https://influrios.com/creators/amina",
      terms: { agreedAt: "2026-12-07T10:00:00.000Z", ipAddress: "203.0.113.9", userAgent: "Mozilla/5.0" },
    });
    assert.equal(body.request_id, "ledger_cr_1");
    assert.equal(body.customer_agreements.terms_and_conditions.service_agreement_type, "RECIPIENT");
    assert.equal(body.customer_agreements.terms_and_conditions.device_data.ip_address, "203.0.113.9");
    assert.equal(body.account_details.business_details.business_structure, "NON_REGISTERED_SOLE_PROPRIETOR");
    assert.equal(body.account_details.business_person_details[0]!.last_name, "Okafor");
    assert.deepEqual(splitLegalName("  Amina   Grace Okafor "), { firstName: "Amina Grace", lastName: "Okafor" });
    assert.equal(splitLegalName("Amina"), null);
  });

  it("opens a full account with the account_details Airwallex requires for its hosted check", () => {
    const body = connectedAccountBody({
      email: "a@example.com",
      requestId: "connect_cr_1",
      name: "  Ag   Olor ",
      countryCode: "us",
      terms: { agreedAt: "2026-12-16T10:00:00.000Z", ipAddress: "203.0.113.9", userAgent: "Mozilla/5.0" },
    });
    assert.equal(body.account_details.legal_entity_type, "BUSINESS");
    assert.equal(body.account_details.business_details.business_name, "Ag Olor");
    assert.equal(body.account_details.business_details.registration_address.country_code, "US");
    assert.equal(body.customer_agreements.terms_and_conditions.service_agreement_type, "FULL");
    assert.equal(body.primary_contact.email, "a@example.com");
  });

  it("builds the bank form from Airwallex's rules and leaves the fixed fields to Influrios", () => {
    const fields = bankFormFields(schema);
    assert.deepEqual(fields.map((field) => field.path), [
      "beneficiary.bank_details.account_number",
      "beneficiary.bank_details.local_clearing_system",
      "beneficiary.address.city",
    ]);
    assert.equal(fields[1]!.kind, "select");
    assert.deepEqual(bankFormErrors(fields, {}), ["Enter Account number.", "Enter Clearing system."]);
    assert.deepEqual(bankFormErrors(fields, { "beneficiary.bank_details.account_number": "12", "beneficiary.bank_details.local_clearing_system": "X" }), [
      "Check Account number.",
      "Choose Clearing system.",
    ]);
    const values = { "beneficiary.bank_details.account_number": "0123456789", "beneficiary.bank_details.local_clearing_system": "NIP" };
    assert.deepEqual(bankFormErrors(fields, values), []);
    const { beneficiary } = influencerBeneficiary({
      fields,
      values,
      legalName: "Amina Okafor",
      firstName: "Amina",
      lastName: "Okafor",
      countryCode: "NG",
      currency: "NGN",
      ledgerAccountId: "acct_l1",
    });
    const bank = beneficiary.bank_details as Record<string, string>;
    assert.equal(bank.account_name, "Amina Okafor", "always the verified name: Airwallex pays ledger accounts same-name only");
    assert.equal(bank.account_number, "0123456789");
    assert.equal(bank.bank_country_code, "NG");
    assert.equal(bank.account_currency, "NGN");
    assert.equal((beneficiary.additional_info as Record<string, string>).recipient_account_id, "acct_l1");
    assert.equal(beneficiary.entity_type, "PERSONAL");
  });

  it("reads Airwallex's account and name checks", () => {
    assert.equal(nameCheckFromVerification({ code: "VERIFIED", nameMatch: "FULL_MATCH", resolvedName: "" }), "match");
    assert.equal(nameCheckFromVerification({ code: "VERIFIED", nameMatch: "PARTIAL_MATCH", resolvedName: "" }), "mismatch");
    assert.equal(nameCheckFromVerification({ code: "VERIFIED", nameMatch: "", resolvedName: "" }), "cannot_verify");
    assert.equal(nameCheckFromVerification({ code: "CANNOT_VERIFY", nameMatch: "", resolvedName: "" }), "cannot_verify");
    assert.equal(nameCheckFromVerification({ code: "INVALID", nameMatch: "", resolvedName: "" }), "invalid");
    assert.equal(gatewayStatusFromAirwallex("ACTIVE"), "VERIFIED");
    assert.equal(gatewayStatusFromAirwallex("ACTION_REQUIRED"), "PENDING");
    assert.equal(gatewayStatusFromAirwallex("SUSPENDED"), "RESTRICTED");
  });

  it("an Airwallex account without a saved bank account cannot be paid", () => {
    assert.equal(payoutAccountsReady([{ gateway: "airwallex", externalAccountId: "acct_l1", status: "VERIFIED", beneficiaryId: "" }]), false);
    assert.equal(payoutAccountsReady([{ gateway: "airwallex", externalAccountId: "acct_l1", status: "VERIFIED", beneficiaryId: "ben_1" }]), true);
  });
});

describe("influencer payout setup on Airwallex", () => {
  it("goes from identity to terms to bank account to done, with the person's own consent and a name check", async (t) => {
    if (!process.env.DATABASE_URL) return t.skip("no database");
    const stamp = Date.now().toString(36);
    const saved = { ...process.env };
    process.env.AIRWALLEX_CLIENT_ID = "client_test";
    process.env.AIRWALLEX_API_KEY = "key_test";
    process.env.AIRWALLEX_INDUSTRY_CATEGORY_CODE = "ICCV3_0001";
    clearAirwallexTokenCache();
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ path, body });
      if (path.endsWith("/authentication/login")) return new Response(JSON.stringify({ token: "tok" }), { status: 200 });
      if (path.endsWith("/accounts/create")) return new Response(JSON.stringify({ id: `acct_${stamp}`, status: "ACTIVE" }), { status: 201 });
      if (path.includes("/accounts/")) return new Response(JSON.stringify({ id: `acct_${stamp}`, status: "ACTIVE" }), { status: 200 });
      if (path.endsWith("/beneficiary_form_schemas/generate")) return new Response(JSON.stringify(schema), { status: 200 });
      if (path.endsWith("/beneficiaries/verify_account")) {
        return new Response(JSON.stringify({ code: "VERIFIED", details: { account_name_match_result: "FULL_MATCH", resolved_account_name: "AMINA OKAFOR" } }), { status: 200 });
      }
      if (path.endsWith("/beneficiaries/create")) return new Response(JSON.stringify({ beneficiary_id: `ben_${stamp}` }), { status: 201 });
      return new Response(JSON.stringify({ message: `unexpected ${path}` }), { status: 404 });
    }) as typeof fetch;
    const creator = await prisma.creator.create({ data: { slug: `awx-${stamp}`, displayName: "Awx Test", locationCountry: "Nigeria" } as never });
    try {
      // No verified document KYC yet: the ledger account waits for it.
      assert.equal((await airwallexOnboardingState(creator.id)).step, "identity");
      await prisma.creatorKycSubmission.create({
        data: { creatorSlug: creator.slug, creatorId: creator.id, countryCode: "NG", kycModel: "government_id", status: "verified", legalName: "Amina Okafor", dateOfBirth: "1995-06-01" },
      });
      const terms = await airwallexOnboardingState(creator.id);
      assert.equal(terms.step, "terms");
      assert.equal(terms.mode, "ledger");
      assert.match(terms.termsUrl, /recipient-agreement/);

      const accepted = await acceptAirwallexTerms({
        creatorId: creator.id,
        email: "amina@example.com",
        terms: { agreedAt: "2026-12-07T10:00:00.000Z", ipAddress: "203.0.113.9", userAgent: "Mozilla/5.0" },
      });
      assert.equal(accepted.ok, true, JSON.stringify(accepted));
      const create = calls.find((call) => call.path.endsWith("/accounts/create"))!;
      const agreements = create.body.customer_agreements as { terms_and_conditions: { service_agreement_type: string; device_data: { ip_address: string } } };
      assert.equal(agreements.terms_and_conditions.service_agreement_type, "RECIPIENT");
      assert.equal(agreements.terms_and_conditions.device_data.ip_address, "203.0.113.9");
      const link = await prisma.payoutGatewayAccount.findUniqueOrThrow({ where: { creatorId_gateway: { creatorId: creator.id, gateway: "airwallex" } } });
      assert.equal(link.accountType, "ledger");
      assert.equal(link.status, "VERIFIED");
      assert.equal((link.termsJson as { agreement: string }).agreement, "RECIPIENT");
      assert.equal((await airwallexOnboardingState(creator.id)).step, "bank");

      const bad = await saveAirwallexBankAccount({ creatorId: creator.id, values: { "beneficiary.bank_details.account_number": "12" } });
      assert.equal(bad.ok, false);
      const good = await saveAirwallexBankAccount({
        creatorId: creator.id,
        values: { "beneficiary.bank_details.account_number": "0123456789", "beneficiary.bank_details.local_clearing_system": "NIP" },
      });
      assert.equal(good.ok && good.nameCheck, "match", JSON.stringify(good));
      const beneficiaryCall = calls.find((call) => call.path.endsWith("/beneficiaries/create"))!;
      const bank = (beneficiaryCall.body.beneficiary as { bank_details: Record<string, string>; additional_info: Record<string, string> });
      assert.equal(bank.bank_details.account_name, "Amina Okafor");
      assert.equal(bank.additional_info.recipient_account_id, `acct_${stamp}`);
      const done = await airwallexOnboardingState(creator.id);
      assert.equal(done.step, "done");
      assert.equal(done.nameCheck, "match");
      const rows = await prisma.payoutGatewayAccount.findMany({ where: { creatorId: creator.id }, select: GATEWAY_ACCOUNT_SELECT });
      assert.equal(payoutAccountsReady(rows), true);
    } finally {
      globalThis.fetch = realFetch;
      for (const key of ["AIRWALLEX_CLIENT_ID", "AIRWALLEX_API_KEY", "AIRWALLEX_INDUSTRY_CATEGORY_CODE"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      clearAirwallexTokenCache();
      await prisma.creatorKycSubmission.deleteMany({ where: { creatorSlug: creator.slug } });
      await prisma.creator.delete({ where: { id: creator.id } }).catch(() => undefined);
    }
  });
});
