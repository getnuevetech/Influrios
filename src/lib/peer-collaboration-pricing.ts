/**
 * Pricing for a paired collaboration between 2–3 influencers. No business pays and the collaboration
 * itself is not charged to anyone: it is VALUED (at a minimum) only so the fees that depend on value can
 * be worked out. The collaboration fee and the platform fee are charged and shared between the members.
 *
 * Pure functions only, so every rule here is easy to test and to show admin.
 */

export const PEER_SPLIT_METHODS = ["audience", "equal"] as const;
export type PeerSplitMethod = (typeof PEER_SPLIT_METHODS)[number];

export type PeerCollaborationSettings = {
  /** How fees are shared when the members have not all agreed another split. */
  splitMethod: PeerSplitMethod;
  /** Lowest value a paired collaboration is given, per currency, in minor units. */
  minimumValueCents: Record<string, number>;
};

export const DEFAULT_PEER_SETTINGS: PeerCollaborationSettings = {
  splitMethod: "audience",
  minimumValueCents: { USD: 50_000 },
};

export function normalizePeerSettings(raw: unknown): PeerCollaborationSettings {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const splitMethod = PEER_SPLIT_METHODS.includes(row.splitMethod as PeerSplitMethod) ? (row.splitMethod as PeerSplitMethod) : DEFAULT_PEER_SETTINGS.splitMethod;
  const minimumValueCents: Record<string, number> = {};
  if (row.minimumValueCents && typeof row.minimumValueCents === "object") {
    for (const [currency, value] of Object.entries(row.minimumValueCents as Record<string, unknown>)) {
      const cents = Math.round(Number(value));
      if (/^[A-Z]{3}$/.test(currency) && Number.isFinite(cents) && cents >= 0) minimumValueCents[currency] = cents;
    }
  }
  return { splitMethod, minimumValueCents: Object.keys(minimumValueCents).length ? minimumValueCents : { ...DEFAULT_PEER_SETTINGS.minimumValueCents } };
}

/**
 * The value written into the contract: the higher of admin's minimum for the currency and the low end of
 * the opportunity report's estimate. Valued only, never charged.
 */
export function peerCollaborationValue(input: { currency: string; settings: PeerCollaborationSettings; estimateLowCents?: number | null }) {
  const currency = input.currency.toUpperCase();
  const minimum = input.settings.minimumValueCents[currency] ?? 0;
  const estimate = Math.max(0, Math.round(input.estimateLowCents ?? 0));
  const valueCents = Math.max(minimum, estimate);
  return { valueCents, currency, basis: valueCents === minimum ? ("minimum" as const) : ("estimate" as const) };
}

/** Split 10,000 basis points by weights, largest remainder, so the shares always add up exactly. */
export function bpsFromWeights(weights: number[]): number[] {
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return equalShares(weights.length);
  const raw = weights.map((value) => (value / total) * 10_000);
  const floors = raw.map((value) => Math.floor(value));
  let left = 10_000 - floors.reduce((sum, value) => sum + value, 0);
  const order = raw.map((value, index) => ({ index, remainder: value - Math.floor(value) })).sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const item of order) {
    if (left <= 0) break;
    floors[item.index]! += 1;
    left -= 1;
  }
  return floors;
}

export function equalShares(count: number): number[] {
  if (count <= 0) return [];
  return bpsFromWeights(Array.from({ length: count }, () => 1));
}

/** Audiences below this count as this, so a small account still pays a fair, non-zero share. */
export const AUDIENCE_FLOOR = 1_000;

/**
 * The fair audience split. Bigger audiences pay more, but not in straight proportion:
 *   1. each member's weight is the square root of their audience (at least 1,000), which narrows the gap
 *      (10,000 vs 1,000,000 followers is 1 : 10 by weight, not 1 : 100);
 *   2. no member pays less than half an equal share (25% of two, about 16.7% of three);
 *   3. the rest is shared by weight, and rounded so the shares add up to exactly 100%.
 */
export function audienceShares(audiences: number[]): number[] {
  const count = audiences.length;
  if (count === 0) return [];
  const weights = audiences.map((value) => Math.sqrt(Math.max(AUDIENCE_FLOOR, Number.isFinite(value) ? value : 0)));
  const floor = 0.5 / count;
  let shares = weights.map((value) => value / weights.reduce((sum, item) => sum + item, 0));
  // Lift anyone under the floor to it and take the difference from the others, by weight; repeat until stable.
  for (let pass = 0; pass < count; pass += 1) {
    const under = shares.map((value) => value < floor);
    if (!under.some(Boolean)) break;
    const fixed = under.filter(Boolean).length * floor;
    const freeWeight = weights.reduce((sum, value, index) => (under[index] ? sum : sum + value), 0);
    shares = shares.map((_, index) => (under[index] ? floor : ((1 - fixed) * weights[index]!) / freeWeight));
  }
  return bpsFromWeights(shares);
}

/** A split the members proposed: one share per member, each at least 5%, adding up to 100%. */
export function validProposedSplit(bps: number[], count: number) {
  if (bps.length !== count) return false;
  if (bps.some((value) => !Number.isInteger(value) || value < 500)) return false;
  return bps.reduce((sum, value) => sum + value, 0) === 10_000;
}

/**
 * The split that applies: the members' own split when every member accepted it, otherwise admin's
 * default method.
 */
export function effectiveSplit(input: {
  audiences: number[];
  method: PeerSplitMethod;
  proposed?: number[] | null;
  acceptedBy?: boolean[] | null;
}): { bps: number[]; source: "members" | PeerSplitMethod } {
  const count = input.audiences.length;
  const allAccepted = Boolean(input.acceptedBy && input.acceptedBy.length === count && input.acceptedBy.every(Boolean));
  if (input.proposed && allAccepted && validProposedSplit(input.proposed, count)) return { bps: [...input.proposed], source: "members" };
  return { bps: input.method === "equal" ? equalShares(count) : audienceShares(input.audiences), source: input.method };
}

/** Share one amount by basis points; the parts always add up to the amount. */
export function shareAmount(totalCents: number, bps: number[]): number[] {
  if (totalCents <= 0) return bps.map(() => 0);
  const raw = bps.map((value) => (totalCents * value) / 10_000);
  const parts = raw.map((value) => Math.floor(value));
  let left = totalCents - parts.reduce((sum, value) => sum + value, 0);
  const order = raw.map((value, index) => ({ index, remainder: value - Math.floor(value) })).sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const item of order) {
    if (left <= 0) break;
    parts[item.index]! += 1;
    left -= 1;
  }
  return parts;
}

export type PeerFeeLine = { kind: "collaboration_fee" | "platform_fee"; label: string; totalCents: number; perMemberCents: number[]; ruleId: string };

/** What each member pays: their share of each fee. The collaboration value itself is never in it. */
export function memberCharges(fees: PeerFeeLine[], memberCount: number) {
  return Array.from({ length: memberCount }, (_, index) => fees.reduce((sum, fee) => sum + (fee.perMemberCents[index] ?? 0), 0));
}
