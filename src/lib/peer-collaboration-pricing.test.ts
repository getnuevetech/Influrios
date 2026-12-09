import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  audienceShares,
  effectiveSplit,
  equalShares,
  memberCharges,
  normalizePeerSettings,
  peerCollaborationValue,
  shareAmount,
  validProposedSplit,
} from "./peer-collaboration-pricing";

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe("paired collaboration pricing", () => {
  it("values the collaboration at admin's minimum or the report's low estimate, whichever is higher", () => {
    const settings = normalizePeerSettings({ splitMethod: "audience", minimumValueCents: { USD: 50_000, NGN: 5_000_000 } });
    assert.deepEqual(peerCollaborationValue({ currency: "usd", settings, estimateLowCents: 20_000 }), { valueCents: 50_000, currency: "USD", basis: "minimum" });
    assert.deepEqual(peerCollaborationValue({ currency: "USD", settings, estimateLowCents: 90_000 }), { valueCents: 90_000, currency: "USD", basis: "estimate" });
    assert.equal(peerCollaborationValue({ currency: "NGN", settings }).valueCents, 5_000_000);
  });

  it("shares by audience fairly: bigger pays more, but not in straight proportion, and nobody pays under half an equal share", () => {
    const pair = audienceShares([10_000, 1_000_000]);
    assert.equal(sum(pair), 10_000);
    assert.deepEqual(pair, [2_500, 7_500], "1 : 100 audiences pay 25% : 75%, not 1% : 99%");
    const close = audienceShares([40_000, 90_000]);
    assert.deepEqual(close, [4_000, 6_000], "square-root weights: 200 : 300");
    const trio = audienceShares([5_000, 50_000, 500_000]);
    assert.equal(sum(trio), 10_000);
    assert.ok(trio[0]! >= 1_666 && trio[0]! <= 1_667, "the smallest of three pays about 16.7%");
    assert.ok(trio[2]! > trio[1]! && trio[1]! > trio[0]!);
    assert.deepEqual(audienceShares([0, 0]), [5_000, 5_000], "no audience data: equal");
  });

  it("uses the members' own split only when every member accepted it; otherwise admin's default", () => {
    const audiences = [10_000, 1_000_000];
    assert.deepEqual(effectiveSplit({ audiences, method: "audience", proposed: [5_000, 5_000], acceptedBy: [true, true] }), { bps: [5_000, 5_000], source: "members" });
    assert.deepEqual(effectiveSplit({ audiences, method: "audience", proposed: [5_000, 5_000], acceptedBy: [true, false] }), { bps: [2_500, 7_500], source: "audience" });
    assert.deepEqual(effectiveSplit({ audiences, method: "equal", proposed: null }), { bps: [5_000, 5_000], source: "equal" });
    assert.equal(validProposedSplit([9_600, 400], 2), false, "every member pays at least 5%");
    assert.equal(validProposedSplit([5_000, 4_000], 2), false, "must add up to 100%");
    assert.deepEqual(equalShares(3), [3_334, 3_333, 3_333]);
  });

  it("shares each fee to the cent and charges members only fees, never the collaboration value", () => {
    assert.deepEqual(shareAmount(1_001, [3_334, 3_333, 3_333]), [334, 334, 333]);
    const bps = [2_500, 7_500];
    const fees = [
      { kind: "collaboration_fee" as const, label: "Collaboration fee", totalCents: 5_000, perMemberCents: shareAmount(5_000, bps), ruleId: "r1" },
      { kind: "platform_fee" as const, label: "Platform fee", totalCents: 2_000, perMemberCents: shareAmount(2_000, bps), ruleId: "r2" },
    ];
    assert.deepEqual(memberCharges(fees, 2), [1_750, 5_250]);
    assert.equal(sum(memberCharges(fees, 2)), 7_000);
  });
});
