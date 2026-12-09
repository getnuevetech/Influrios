import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { chatEndpointFor } from "./ai-runtime";
import { hidesMarketingChrome } from "./chrome-routes";
import {
  normalizePairingSettings,
  pairSlugs,
  proposeHref,
  selectPairs,
  statusAfterResponse,
} from "./influencer-pairing";

const m = (a: string, b: string, score: number) => ({ a: { slug: a }, b: { slug: b }, score });

describe("influencer pairing", () => {
  it("stores one row per pair in sorted order", () => {
    assert.deepEqual(pairSlugs("zoe", "amy"), ["amy", "zoe"]);
    assert.deepEqual(pairSlugs("amy", "zoe"), ["amy", "zoe"]);
  });

  it("keeps the best pairs, respects the cap and skips known pairs", () => {
    const picked = selectPairs([m("a", "b", 90), m("a", "c", 88), m("a", "d", 86), m("b", "c", 75), m("c", "d", 95)], {
      minScore: 80,
      maxPerInfluencer: 2,
      openCounts: new Map([["d", 1]]),
      known: new Set(["a:b"]),
    });
    // c:d (95) first; a:b is known; a:c (88) fills c's second slot; a:d would push d to 3; b:c is under the score.
    assert.deepEqual(
      picked.map((p) => `${p.a.slug}:${p.b.slug}`),
      ["c:d", "a:c"],
    );
  });

  it("connects only when both are interested and closes on either not now", () => {
    assert.equal(statusAfterResponse("interested", null), "notified");
    assert.equal(statusAfterResponse("interested", "interested"), "connected");
    assert.equal(statusAfterResponse(null, "not_now"), "declined");
    assert.equal(statusAfterResponse("interested", "not_now"), "declined");
  });

  it("points each influencer to a proposal from their own side", () => {
    assert.equal(proposeHref("amy", "zoe", "zoe"), "/collaboration/propose?a=zoe&b=amy&from=zoe");
    assert.equal(proposeHref("amy", "zoe", "amy"), "/collaboration/propose?a=amy&b=zoe&from=amy");
  });

  it("clamps settings and keeps admin review on by default", () => {
    const d = normalizePairingSettings(null);
    assert.equal(d.enabled, true);
    assert.equal(d.autoNotify, false);
    const s = normalizePairingSettings({ minScore: 10, maxPerInfluencer: 99, autoNotify: true });
    assert.equal(s.minScore, 40);
    assert.equal(d.allowTrios, true);
    assert.equal(s.maxPerInfluencer, 10);
    assert.equal(s.autoNotify, true);
  });

  it("registers the daily sweep, admin page and member nav", () => {
    assert.match(readFileSync("src/lib/sweep-clock.ts", "utf8"), /"influencer_pairing_sweep"/);
    assert.match(readFileSync("src/lib/jobs.ts", "utf8"), /runPairingSweep/);
    assert.match(readFileSync("src/app/admin/layout.tsx", "utf8"), /href: "\/admin\/pairings"/);
    assert.match(readFileSync("src/components/account-shell.tsx", "utf8"), /href: "\/collaboration\/pairings"/);    // Member pages draw their own frame; the public site header must not stack on top.
    assert.equal(hidesMarketingChrome("/collaboration/pairings"), true);
    assert.equal(hidesMarketingChrome("/collaboration/inbox"), true);
  });
});

describe("AI provider endpoint", () => {
  it("accepts the host, the /v1 example or the full endpoint", () => {
    assert.equal(chatEndpointFor("https://api.openai.com"), "https://api.openai.com/v1/chat/completions");
    assert.equal(chatEndpointFor("https://api.openai.com/v1"), "https://api.openai.com/v1/chat/completions");
    assert.equal(chatEndpointFor("https://api.openai.com/v1/"), "https://api.openai.com/v1/chat/completions");
    assert.equal(chatEndpointFor("https://api.anthropic.com/v1"), "https://api.anthropic.com/v1/messages");
    assert.equal(
      chatEndpointFor("https://api.openai.com/v1/chat/completions"),
      "https://api.openai.com/v1/chat/completions",
    );
    assert.equal(chatEndpointFor("https://evil.example.com/v1"), null);
    assert.equal(chatEndpointFor("not a url"), null);
  });

  it("collaboration ops asks for the password only when the threshold changes", () => {
    const src = readFileSync("src/app/admin/collaboration-ops/actions.ts", "utf8");
    assert.match(src, /dualApprovalThresholdCents !== current\.dualApprovalThresholdCents/);
  });
});
