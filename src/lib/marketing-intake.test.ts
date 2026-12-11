import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { checkChallenge, challengeMessage, hashCode, hashEmail, looksLikeEmail, sendAllowed, MAX_ATTEMPTS } from "./marketing/codes";
import {
  accountAction,
  accountClockFor,
  addDays,
  cardNameBase,
  cardNameCandidates,
  daysLeft,
  dueReminder,
  isValidCardName,
  REMINDER_SERIES,
  reminderAllowed,
} from "./marketing/lifecycle";
import { MARKETING_EMAILS, offerLine, renderMarketingEmail } from "./marketing/emails";
import { parseIntakeSettings, parseOfferCode, INTAKE_SETTINGS_DEFAULTS } from "./marketing/settings";
import { readUnsubscribeToken, unsubscribeToken } from "./marketing/unsubscribe";
import { PLAN_ENTITLEMENTS } from "./entitlements";

const SECRET = "test-secret-for-marketing";
const START = new Date("2027-01-01T00:00:00Z");

function clock(stage: "temporary" | "disabled" = "temporary", disabledAt: Date | null = null) {
  return { stage, disabledAt, ...accountClockFor(START, { temporaryDays: 90, recoveryDays: 30 }) };
}

describe("marketing card names", () => {
  it("builds the name from the handle", () => {
    assert.equal(cardNameBase("@Amara.Glow_"), "amara-glow");
    assert.equal(cardNameBase("x"), "");
    assert.deepEqual(cardNameCandidates("amara", 3), ["amara", "amara-2", "amara-3"]);
  });
  it("only gives names the short-link resolver accepts", () => {
    for (const name of cardNameCandidates("a-very-long-handle-name-that-keeps-going-on", 12)) {
      assert.ok(isValidCardName(name), name);
      assert.ok(name.length <= 30);
    }
    assert.equal(isValidCardName("bad--name"), false);
    assert.equal(isValidCardName("-bad"), false);
  });
});

describe("temporary account clock", () => {
  it("fixes end and delete dates at the start", () => {
    const c = clock();
    assert.equal(c.endsAt.toISOString(), addDays(START, 90).toISOString());
    assert.equal(c.deleteAfter.toISOString(), addDays(START, 120).toISOString());
  });
  it("disables at the end date and deletes after recovery", () => {
    const c = clock();
    assert.equal(accountAction(c, addDays(START, 89)), "none");
    assert.equal(accountAction(c, addDays(START, 90)), "disable");
    assert.equal(accountAction({ ...c, stage: "disabled" }, addDays(START, 100)), "none");
    assert.equal(accountAction({ ...c, stage: "disabled" }, addDays(START, 120)), "delete");
    assert.equal(daysLeft(c.endsAt, addDays(START, 80)), 10);
  });
});

describe("reminder series", () => {
  it("has ten emails' worth of steps in day order for a 90-day window", () => {
    const c = clock();
    const days = REMINDER_SERIES.filter((s) => s.stage === "temporary").map((s) => Math.round((s.dueAt(c)!.getTime() - START.getTime()) / 86_400_000));
    assert.deepEqual(days, [0, 3, 10, 30, 60, 76, 88]);
  });
  it("sends the saved notice on day 0", () => {
    const result = dueReminder(clock(), { sentKeys: new Set(), lastSentAt: null, now: START });
    assert.equal(result.send?.key, "saved");
  });
  it("sends only the latest due email and skips earlier ones", () => {
    const result = dueReminder(clock(), { sentKeys: new Set(["saved"]), lastSentAt: null, now: addDays(START, 11) });
    assert.equal(result.send?.key, "benefits");
    assert.deepEqual(result.skip.map((s) => s.key), ["share"]);
  });
  it("sends at most one email a day", () => {
    const result = dueReminder(clock(), { sentKeys: new Set(["saved"]), lastSentAt: addDays(START, 2.9), now: addDays(START, 3) });
    assert.equal(result.send, null);
  });
  it("switches to recovery notices once the Card is offline", () => {
    const c = clock("disabled", addDays(START, 90));
    const sent = new Set(REMINDER_SERIES.filter((s) => s.stage === "temporary").map((s) => s.key));
    assert.equal(dueReminder(c, { sentKeys: sent, lastSentAt: null, now: addDays(START, 90) }).send?.key, "offline");
    assert.equal(dueReminder(c, { sentKeys: new Set([...sent, "offline"]), lastSentAt: null, now: addDays(START, 117) }).send?.key, "last_chance");
  });
  it("never sends a step that fell before the account started", () => {
    const short = { stage: "temporary", disabledAt: null, ...accountClockFor(START, { temporaryDays: 30, recoveryDays: 7 }) };
    const result = dueReminder(short, { sentKeys: new Set(["saved", "share", "benefits"]), lastSentAt: null, now: addDays(START, 20) });
    assert.notEqual(result.send?.key, "left_60");
  });
  it("lets people opt out of signup reminders but not service notices", () => {
    const nudge = REMINDER_SERIES.find((s) => s.key === "benefits")!;
    const expiry = REMINDER_SERIES.find((s) => s.key === "left_14")!;
    assert.equal(reminderAllowed(nudge, { optedOut: true, paused: false }), false);
    assert.equal(reminderAllowed(expiry, { optedOut: true, paused: false }), true);
    assert.equal(reminderAllowed(expiry, { optedOut: false, paused: true }), false);
  });
});

describe("marketing codes", () => {
  const now = new Date("2027-01-01T00:05:00Z");
  const row = (over: Partial<Parameters<typeof checkChallenge>[0] & object> = {}) => ({
    purpose: "card_save",
    subjectId: "draft1",
    codeHash: hashCode({ purpose: "card_save", subjectId: "draft1", code: "123456" }, SECRET),
    attempts: 0,
    guestKeyHash: "g1",
    expiresAt: new Date("2027-01-01T00:15:00Z"),
    usedAt: null,
    ...over,
  });
  const input = { purpose: "card_save" as const, subjectId: "draft1", code: "123456", guestKeyHash: "g1", now };
  it("accepts the right code once, in the same browser, before it expires", () => {
    assert.deepEqual(checkChallenge(row(), input, SECRET), { ok: true });
    assert.deepEqual(checkChallenge(row({ usedAt: now }), input, SECRET), { ok: false, reason: "used" });
    assert.deepEqual(checkChallenge(row({ expiresAt: now }), input, SECRET), { ok: false, reason: "expired" });
    assert.deepEqual(checkChallenge(row({ attempts: MAX_ATTEMPTS }), input, SECRET), { ok: false, reason: "attempts" });
    assert.deepEqual(checkChallenge(row(), { ...input, guestKeyHash: "g2" }, SECRET), { ok: false, reason: "browser" });
    assert.deepEqual(checkChallenge(row(), { ...input, code: "654321" }, SECRET), { ok: false, reason: "wrong" });
    assert.deepEqual(checkChallenge(row(), { ...input, code: "12" }, SECRET), { ok: false, reason: "format" });
    assert.deepEqual(checkChallenge(row(), { ...input, subjectId: "other" }, SECRET), { ok: false, reason: "missing" });
  });
  it("says the same thing for wrong, used and unknown codes", () => {
    assert.equal(challengeMessage("wrong"), challengeMessage("used"));
    assert.equal(challengeMessage("wrong"), challengeMessage("missing"));
  });
  it("limits sends and normalizes emails", () => {
    assert.equal(sendAllowed({ subjectSends: 2, emailSends: 4 }), true);
    assert.equal(sendAllowed({ subjectSends: 3, emailSends: 0 }), false);
    assert.equal(hashEmail(" A@Example.com "), hashEmail("a@example.com"));
    assert.equal(looksLikeEmail("nope"), false);
  });
});

describe("marketing emails", () => {
  const vars = {
    first_name: "Amara",
    card_url: "https://influrios.com/card-preview?name=amara",
    card_link: "https://inflr.me/amara",
    finish_url: "https://influrios.com/get-your-card?step=return",
    end_date: "2027-04-01",
    delete_date: "2027-05-01",
    offer_code: "WELCOME10",
    unsubscribe_url: "https://influrios.com/get-your-card?step=unsubscribe&t=x",
    support_url: "https://influrios.com/support",
    verification_code: "123456",
  };
  it("renders every email and every series step has a template", () => {
    for (const template of MARKETING_EMAILS) {
      const out = renderMarketingEmail(template.key, vars, ["influrios.com"]);
      assert.ok(out.subject && out.html && out.text, template.key);
    }
    for (const step of REMINDER_SERIES) assert.ok(MARKETING_EMAILS.some((t) => t.key === step.key), step.key);
  });
  it("puts the unsubscribe line on signup reminders only", () => {
    assert.match(renderMarketingEmail("benefits", vars, ["influrios.com"]).text, /Unsubscribe/);
    assert.doesNotMatch(renderMarketingEmail("left_14", vars, ["influrios.com"]).text, /Unsubscribe/);
  });
  it("shows the offer code only when one is set", () => {
    assert.match(renderMarketingEmail("benefits", vars, ["influrios.com"]).text, /WELCOME10/);
    assert.doesNotMatch(renderMarketingEmail("benefits", { ...vars, offer_code: "" }, ["influrios.com"]).text, /Use code/);
    assert.equal(offerLine(" "), "");
  });
  it("uses the short Finish signup button", () => {
    assert.match(renderMarketingEmail("saved", vars, ["influrios.com"]).html, /Finish signup/);
  });
});

describe("marketing settings", () => {
  it("refuses values out of range and accepts the defaults", () => {
    const ok = parseIntakeSettings(INTAKE_SETTINGS_DEFAULTS);
    assert.equal(ok.ok, true);
    const bad = parseIntakeSettings({ ...INTAKE_SETTINGS_DEFAULTS, temporaryDays: 5 });
    assert.equal(bad.ok, false);
    assert.deepEqual(parseOfferCode(" welcome10 "), { ok: true, code: "WELCOME10" });
    assert.equal(parseOfferCode("bad code!").ok, false);
  });
  it("signs unsubscribe links", () => {
    const hash = hashEmail("a@example.com");
    const token = unsubscribeToken(hash, SECRET);
    assert.equal(readUnsubscribeToken(token, SECRET), hash);
    assert.equal(readUnsubscribeToken(`${hash}.forged`, SECRET), null);
  });
});

describe("marketing is add-only", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  const block = schema.slice(schema.indexOf("// Marketing intakes"));
  it("keeps marketing tables apart from member tables", () => {
    for (const main of ["User", "Creator", "ShortLink ", "OnboardingSession", "InfluenceCard"]) {
      assert.doesNotMatch(block, new RegExp(`\\s${main.trim()}(\\?|\\s|\\[)`), main);
    }
  });
  it("leaves the Starter plan defaults unchanged", () => {
    assert.equal(PLAN_ENTITLEMENTS.STARTER.standardQr, false);
    assert.equal(PLAN_ENTITLEMENTS.STARTER.shortlink, false);
  });
  it("checks main short links before the marketing fallback", () => {
    const source = readFileSync("src/lib/short-link.ts", "utf8");
    const main = source.indexOf("const direct = await prisma.shortLink.findUnique({ where: { slug } })");
    const provisioned = source.indexOf("const provisioned = await provisionByPublicSlug(slug)");
    const fallback = source.indexOf("marketingShortLinkTarget(slug");
    assert.ok(main > 0 && provisioned > main && fallback > provisioned);
  });
  it("runs the marketing sweep with the other sweeps", () => {
    assert.match(readFileSync("src/lib/sweep-clock.ts", "utf8"), /"marketing_sweep"/);
    assert.match(readFileSync("src/lib/jobs.ts", "utf8"), /kind === "marketing_sweep"/);
  });
  it("uses single-segment page addresses", () => {
    for (const path of ["src/app/get-your-card/page.tsx", "src/app/card-preview/page.tsx"]) {
      assert.ok(readFileSync(path, "utf8").length > 0, path);
    }
  });
});
