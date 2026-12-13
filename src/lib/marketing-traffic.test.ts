import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  cleanDomains,
  cleanLinkCode,
  dayRange,
  decodeTouch,
  DEFAULT_CHANNELS,
  detectTouch,
  encodeTouch,
  looksLikeBot,
  percent,
  randomLinkCode,
  shortPath,
  trackedPath,
  trafficRows,
} from "./marketing/traffic";
import { parseChannel } from "./marketing/traffic-store";

describe("Marketing traffic: channel detection", () => {
  it("uses the tracked link's utm_source first", () => {
    assert.deepEqual(detectTouch({ utmSource: "Instagram", utmCampaign: "Dec Launch", referrer: "https://facebook.com/" }, DEFAULT_CHANNELS), {
      source: "instagram",
      medium: "social",
      campaign: "dec-launch",
    });
    assert.equal(detectTouch({ utmSource: "newsletter", utmMedium: "email" }, DEFAULT_CHANNELS).source, "newsletter");
  });
  it("counts a plain shared link by its referring site", () => {
    assert.equal(detectTouch({ referrer: "https://l.instagram.com/?u=x" }, DEFAULT_CHANNELS).source, "instagram");
    assert.equal(detectTouch({ referrer: "https://lm.facebook.com/l.php" }, DEFAULT_CHANNELS).source, "facebook");
    assert.equal(detectTouch({ referrer: "https://t.co/abc" }, DEFAULT_CHANNELS).source, "x");
    assert.deepEqual(detectTouch({ referrer: "https://www.google.com/" }, DEFAULT_CHANNELS), { source: "google.com", medium: "referral", campaign: "" });
  });
  it("treats our own pages and no referrer as direct", () => {
    assert.equal(detectTouch({ referrer: "https://influrios.com/get-your-card", ownHosts: ["influrios.com"] }, DEFAULT_CHANNELS).source, "");
    assert.equal(detectTouch({}, DEFAULT_CHANNELS).source, "");
  });
  it("does not match a lookalike domain", () => {
    assert.equal(detectTouch({ referrer: "https://notinstagram.com/" }, DEFAULT_CHANNELS).source, "notinstagram.com");
  });
});

describe("Marketing traffic: first-touch cookie", () => {
  it("round-trips and rejects junk", () => {
    const value = encodeTouch({ source: "tiktok", medium: "social", campaign: "dec", page: "card" });
    assert.deepEqual(decodeTouch(value), { source: "tiktok", medium: "social", campaign: "dec", page: "card" });
    assert.equal(decodeTouch("not-base64-json"), null);
    assert.equal(decodeTouch(encodeTouch({ source: "", medium: "", campaign: "", page: "card" })), null);
  });
});

describe("Marketing traffic: tracked links", () => {
  it("builds the same page with UTM tags and a /go short link", () => {
    assert.equal(
      trackedPath({ page: "business", source: "instagram", medium: "social", campaign: "dec-launch" }),
      "/campaign-brief?utm_source=instagram&utm_medium=social&utm_campaign=dec-launch",
    );
    assert.equal(trackedPath({ page: "card", source: "qr", medium: "", campaign: "" }), "/get-your-card?utm_source=qr");
    assert.equal(shortPath("brief-ig"), "/go/brief-ig");
  });
  it("accepts only clean short codes", () => {
    assert.equal(cleanLinkCode("Brief IG"), "brief-ig");
    assert.equal(cleanLinkCode("a"), "");
    assert.equal(cleanLinkCode("../x"), "");
    assert.match(randomLinkCode(), /^[a-z2-9]{6}$/);
  });
  it("cleans channel input", () => {
    assert.deepEqual(cleanDomains("https://www.YouTube.com/watch, youtu.be bad"), ["youtube.com", "youtu.be"]);
    const ok = parseChannel({ key: "You Tube", label: "YouTube", medium: "social", domains: "youtube.com" });
    assert.ok(ok.ok && ok.value.key === "you-tube");
    assert.equal(parseChannel({ key: "", label: "x", medium: "", domains: "" }).ok, false);
  });
  it("keeps short links off inflr.me", () => {
    const route = readFileSync("src/app/go/[code]/route.ts", "utf8");
    assert.match(route, /openShortLink/);
    assert.equal(existsSync("src/app/api/short/resolve/route.ts"), true);
    assert.doesNotMatch(readFileSync("src/app/api/short/resolve/route.ts", "utf8"), /marketingTrackedLink|traffic-store/);
  });
});

describe("Marketing traffic: dashboard", () => {
  it("builds page × channel rows from funnel events", () => {
    const rows = trafficRows([
      { funnel: "business", eventType: "visit", source: "instagram", campaign: "dec", count: 40 },
      { funnel: "business", eventType: "visit", source: "facebook", campaign: "", count: 10 },
      { funnel: "business", eventType: "code_sent", source: "instagram", campaign: "dec", count: 6 },
      { funnel: "business", eventType: "brief_saved", source: "instagram", campaign: "dec", count: 4 },
      { funnel: "business", eventType: "saved", source: "instagram", campaign: "dec", count: 99 },
      { funnel: "business", eventType: "completed", source: "instagram", campaign: "dec", count: 2 },
      { funnel: "card", eventType: "saved", source: "", campaign: "", count: 3 },
      { funnel: "other", eventType: "visit", source: "x", campaign: "", count: 5 },
    ]);
    assert.deepEqual(rows, [
      { page: "card", source: "", campaign: "", visits: 0, codes: 0, saved: 3, signups: 0 },
      { page: "business", source: "instagram", campaign: "", visits: 40, codes: 6, saved: 4, signups: 2 },
      { page: "business", source: "facebook", campaign: "", visits: 10, codes: 0, saved: 0, signups: 0 },
    ]);
    assert.equal(trafficRows([{ funnel: "global", eventType: "visit", source: "x", campaign: "a", count: 1 }], { byCampaign: true })[0].campaign, "a");
    assert.equal(percent(2, 40), "5%");
    assert.equal(percent(1, 0), "–");
  });
  it("reads a UTC day range, defaulting to 30 days", () => {
    const range = dayRange("", "", new Date("2026-12-13T05:00:00Z"));
    assert.equal(range.from, "2026-11-14");
    assert.equal(range.to, "2026-12-13");
    assert.equal(range.endExclusive.toISOString(), "2026-12-14T00:00:00.000Z");
    assert.equal(dayRange("2026-12-10", "2026-12-01").from, "2026-12-01");
  });
  it("skips link previews", () => {
    assert.equal(looksLikeBot("facebookexternalhit/1.1"), true);
    assert.equal(looksLikeBot("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Instagram 300"), false);
  });
});

describe("Marketing traffic: attribution wiring", () => {
  it("saves the first channel on every new draft and on signups", () => {
    for (const file of ["store", "ideas-store", "brief-store", "concept-store"]) {
      assert.match(readFileSync(`src/lib/marketing/${file}.ts`, "utf8"), /\.\.\.\(await attributionFor\(input\)\)/, file);
    }
    const store = readFileSync("src/lib/marketing/store.ts", "utf8");
    assert.equal((store.match(/"completed", \{ dedupeKey: `completed:\$\{account\.id\}`, source: account\.source/g) ?? []).length, 2);
  });
  it("counts visits on all four landing pages", () => {
    for (const [dir, key] of [["get-your-card", "card"], ["collab-ideas", "influencer"], ["campaign-brief", "business"], ["global-collab", "global"]]) {
      assert.match(readFileSync(`src/app/${dir}/layout.tsx`, "utf8"), new RegExp(`<TrafficBeacon page="${key}" />`));
    }
  });
});

describe("Marketing traffic: delete", () => {
  it("asks to type delete and keeps channels that still have live links", () => {
    const actions = readFileSync("src/app/admin/marketing/links/actions.ts", "utf8");
    assert.match(actions, /export async function actionDeleteTrackedLink[\s\S]*confirmed\(formData\)/);
    assert.match(actions, /export async function actionDeleteChannel[\s\S]*confirmed\(formData\)/);
    const store = readFileSync("src/lib/marketing/traffic-store.ts", "utf8");
    assert.match(store, /marketingTrackedLink\.count\(\{ where: \{ channelKey: key, archived: false \} \}\)/);
    assert.match(store, /action: "marketing_channel_deleted"/);
  });
});

describe("Marketing traffic: short link redirect", () => {
  it("redirects to the public site origin, never the container address", () => {
    const route = readFileSync("src/app/go/[code]/route.ts", "utf8");
    assert.match(route, /resolveAppOrigin\(/);
    assert.doesNotMatch(route, /request\.nextUrl\.origin\)/);
  });
});
