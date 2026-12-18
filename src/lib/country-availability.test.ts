import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkWaitlistInput } from "./country-waitlist";
import { countryForIp, countryFromRequest, notAvailableHref, signupOpen } from "./visitor-country";
import { WORDING_SPECS, checkWordingInput, wordingDefaults } from "./wording/catalog";
import { renderWording } from "./wording/render";

const headers = (values: Record<string, string>) => ({ get: (name: string) => values[name.toLowerCase()] ?? null });

describe("visitor country", () => {
  it("uses a CDN country header before the IP address", () => {
    assert.deepEqual(countryFromRequest(headers({ "cf-ipcountry": "br", "x-real-ip": "8.8.8.8" })), { code: "BR", source: "header" });
  });

  it("treats Cloudflare's unknown and Tor codes as unknown", () => {
    process.env.GEOIP_COUNTRY_DB = "/nonexistent/geoip.mmdb";
    assert.deepEqual(countryFromRequest(headers({ "cf-ipcountry": "XX" })), { code: null, source: null });
    assert.deepEqual(countryFromRequest(headers({ "cf-ipcountry": "T1" })), { code: null, source: null });
  });

  it("answers unknown, never a guess, when the database file is missing", () => {
    process.env.GEOIP_COUNTRY_DB = "/nonexistent/geoip.mmdb";
    assert.equal(countryForIp("8.8.8.8"), null);
    assert.equal(countryForIp("unknown"), null);
    assert.equal(countryForIp(""), null);
  });

  it("closes sign up only in a Not available country", () => {
    assert.equal(signupOpen({ status: "off" }), false);
    assert.equal(signupOpen({ status: "soon" }), true);
    assert.equal(signupOpen({ status: "live" }), true);
    assert.equal(signupOpen({ status: null }), true);
  });

  it("keeps only same-site return paths on the waitlist link", () => {
    assert.equal(notAvailableHref("/signup?role=business", "BR"), "/not-available?next=%2Fsignup%3Frole%3Dbusiness&country=BR");
    assert.equal(notAvailableHref("//evil.example", null), "/not-available");
    assert.equal(notAvailableHref("https://evil.example"), "/not-available");
  });
});

describe("waitlist entries", () => {
  it("cleans and checks what a visitor typed", () => {
    const ok = checkWaitlistInput({ name: "  Ana   Souza ", email: " ANA@Example.com ", countryCode: "br", audience: "business", source: "/signup" });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.value.name, "Ana Souza");
      assert.equal(ok.value.email, "ana@example.com");
      assert.equal(ok.value.countryCode, "BR");
      assert.equal(ok.value.audience, "business");
      assert.equal(ok.value.source, "/signup");
    }
  });

  it("refuses a missing name, a bad email or an unknown country", () => {
    assert.equal(checkWaitlistInput({ name: "", email: "a@b.co", countryCode: "BR" }).ok, false);
    assert.equal(checkWaitlistInput({ name: "A", email: "not-an-email", countryCode: "BR" }).ok, false);
    assert.equal(checkWaitlistInput({ name: "A", email: "a@b.co", countryCode: "ZZ" }).ok, false);
  });

  it("drops an unknown audience and an off-site source", () => {
    const row = checkWaitlistInput({ name: "A", email: "a@b.co", countryCode: "BR", audience: "admin", source: "//x.example" });
    assert.equal(row.ok, true);
    if (row.ok) {
      assert.equal(row.value.audience, "");
      assert.equal(row.value.source, "");
    }
  });
});

describe("country availability wording", () => {
  it("fills the visitor's country and name", () => {
    const d = wordingDefaults();
    assert.equal(renderWording(d["availability.title"], { country: "Brazil" }), "We're not in Brazil yet");
    assert.equal(renderWording(d["availability.thanks"], { name: "Ana", country: "Brazil" }), "Thanks, Ana. We'll email you when Influrios launches in Brazil.");
    assert.match(renderWording(d["availability.paymentsSoon"], { country: "Nigeria" }), /^Payments open in Nigeria soon\./);
  });

  it("is edited as its own area and refuses placeholders it can't fill", () => {
    assert.equal(WORDING_SPECS["availability.banner"].area, "availability");
    const bad = checkWordingInput("availability", { "availability.button": "Notify me in {country}" });
    assert.equal(bad.ok, false);
    const good = checkWordingInput("availability", { "availability.title": "Not in {country} yet" });
    assert.equal(good.ok, true);
  });
});

describe("waitlist store", () => {
  it("keeps one entry per email and country, and exports formula-safe CSV", async () => {
    const { prisma } = await import("./db");
    const { joinWaitlist, waitlistCsv, waitlistByCountry } = await import("./country-waitlist");
    const email = `waitlist-${Date.now()}@example.com`;
    await joinWaitlist({ name: "=HYPERLINK(1)", email, countryCode: "AQ", audience: "influencer" });
    await joinWaitlist({ name: "=HYPERLINK(1)", email: email.toUpperCase(), countryCode: "AQ" });
    try {
      assert.equal(await prisma.countryWaitlistEntry.count({ where: { email } }), 1);
      const csv = await waitlistCsv({ country: "AQ" });
      assert.match(csv, /^name,email,country_code/);
      assert.match(csv, /'=HYPERLINK\(1\)/);
      const counts = await waitlistByCountry();
      assert.ok((counts.find((row) => row.code === "AQ")?.notNotified ?? 0) >= 1);
    } finally {
      await prisma.countryWaitlistEntry.deleteMany({ where: { email } });
    }
  });
});
