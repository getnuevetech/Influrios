/**
 * Campaign Pages rules for owners, roles, slots and refusals. No database here: store.ts loads the facts
 * and these functions decide, so every rule is tested without Postgres.
 */

export type CampaignOwnerType = "creator" | "business";
export type CampaignRole = "owner" | "manager" | "member";

export const CAMPAIGN_PAGE_STATUSES = ["draft", "in_review", "scheduled", "live", "paused", "ended", "archived"] as const;
export type CampaignPageStatus = (typeof CAMPAIGN_PAGE_STATUSES)[number];

/** Statuses that hold a slot (or a bought credit) until their end date passes. */
export const SLOT_STATUSES: readonly CampaignPageStatus[] = ["in_review", "scheduled", "live"];

export const CAMPAIGN_ACTIONS = ["view", "draft", "submit", "pause", "end", "buy"] as const;
export type CampaignAction = (typeof CAMPAIGN_ACTIONS)[number];

/**
 * Who may do what. An influencer is the owner of their own pages. In a business workspace owners and
 * managers submit, pause, end and buy extras; members draft and see reports.
 */
const ROLE_ACTIONS: Record<CampaignRole, readonly CampaignAction[]> = {
  owner: CAMPAIGN_ACTIONS,
  manager: CAMPAIGN_ACTIONS,
  member: ["view", "draft"],
};

export function campaignRoleAllows(role: CampaignRole | null | undefined, action: CampaignAction): boolean {
  if (!role) return false;
  return ROLE_ACTIONS[role]?.includes(action) ?? false;
}

export function ownerKeyFor(type: CampaignOwnerType, id: string): string {
  return `${type === "business" ? "w" : "u"}:${id}`;
}

export function parseOwnerKey(key: string): { type: CampaignOwnerType; id: string } | null {
  const match = /^([uw]):(.+)$/.exec(key);
  if (!match) return null;
  return { type: match[1] === "w" ? "business" : "creator", id: match[2] };
}

export const REFUSAL_REASONS = [
  "feature_off",
  "no_feature",
  "limit_reached",
  "over_limit_after_downgrade",
  "ai_allowance_used",
  "in_review",
  "not_permitted",
  "ended",
] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export type Refusal = { reason: RefusalReason; message: string; action?: "upgrade" | "buy_extra" };

/** The message for each refusal, with a link to upgrade or buy an extra page where one helps. */
export function refusal(reason: RefusalReason, input: { limit?: number; extraPriceLabel?: string } = {}): Refusal {
  switch (reason) {
    case "feature_off":
      return { reason, message: "Campaign Pages aren't available right now." };
    case "no_feature":
      return { reason, message: "Campaign Pages aren't on your plan. Upgrade to create campaign pages.", action: "upgrade" };
    case "limit_reached": {
      const used = input.limit ?? 0;
      const base = `You're using ${used} of ${used} campaign pages.`;
      return input.extraPriceLabel
        ? { reason, message: `${base} Add another campaign page for ${input.extraPriceLabel}.`, action: "buy_extra" }
        : { reason, message: `${base} Upgrade for more, or end a page to free a slot.`, action: "upgrade" };
    }
    case "over_limit_after_downgrade":
      return {
        reason,
        message: "Your plan now allows fewer campaign pages than you have running. Pages already running stay up until their end date; new pages wait until you're under the limit.",
        action: input.extraPriceLabel ? "buy_extra" : "upgrade",
      };
    case "ai_allowance_used":
      return { reason, message: "You've used this month's AI drafts or images. You can still write and upload your own.", action: "upgrade" };
    case "in_review":
      return { reason, message: "This page is in review. You can edit it again once the review is done." };
    case "not_permitted":
      return { reason, message: "Only workspace owners and managers can do this." };
    case "ended":
      return { reason, message: "This page has ended. Make a copy to run it again." };
  }
}

/** True while a page takes a slot: in review, scheduled or live, and its end date has not passed. */
export function pageHoldsSlot(page: { status: string; endsAt: Date | null }, now: Date): boolean {
  if (!(SLOT_STATUSES as readonly string[]).includes(page.status)) return false;
  return !page.endsAt || page.endsAt.getTime() > now.getTime();
}

export type SlotFacts = {
  featureOn: boolean;
  plan: { available: boolean; max: number; extraPriceCents: number };
  role: CampaignRole | null;
  /** Pages holding a plan slot (not a credit). */
  usedPlanSlots: number;
  /** Bought credits not yet held by a page. */
  availableCredits: number;
};

export type SlotDecision = { ok: true; use: "plan" | "credit" } | { ok: false; refusal: Refusal };

export function priceLabel(cents: number) {
  if (cents <= 0) return undefined;
  const dollars = cents / 100;
  return `$${dollars.toFixed(Number.isInteger(dollars) ? 0 : 2)}`;
}

/**
 * Can one more page take a slot? A plan slot first; when the plan is full, an unused bought credit.
 * After a downgrade the pages already running are honoured (they are never paused here), but nothing new
 * goes in until the owner is back under the limit or uses a credit.
 */
export function decideSlot(facts: SlotFacts): SlotDecision {
  if (!facts.featureOn) return { ok: false, refusal: refusal("feature_off") };
  if (!campaignRoleAllows(facts.role, "submit")) return { ok: false, refusal: refusal("not_permitted") };
  if (!facts.plan.available) return { ok: false, refusal: refusal("no_feature") };
  if (facts.usedPlanSlots < facts.plan.max) return { ok: true, use: "plan" };
  if (facts.availableCredits > 0) return { ok: true, use: "credit" };
  const extraPriceLabel = priceLabel(facts.plan.extraPriceCents);
  if (facts.usedPlanSlots > facts.plan.max) {
    return { ok: false, refusal: refusal("over_limit_after_downgrade", { extraPriceLabel }) };
  }
  return { ok: false, refusal: refusal("limit_reached", { limit: facts.plan.max, extraPriceLabel }) };
}

/** Status moves a person may make. Review outcomes and the start/end sweep move pages too (see store.ts). */
const MOVES: Record<CampaignPageStatus, readonly CampaignPageStatus[]> = {
  draft: ["in_review", "archived"],
  in_review: ["draft", "scheduled", "live"],
  scheduled: ["live", "paused", "ended", "draft"],
  live: ["paused", "ended"],
  paused: ["live", "ended"],
  ended: ["archived"],
  archived: [],
};

export function canMove(from: string, to: CampaignPageStatus): boolean {
  return (MOVES[from as CampaignPageStatus] ?? []).includes(to);
}

/** Where an approved page goes: live when its start has come (or there is none), scheduled before that. */
export function statusAfterApproval(startsAt: Date | null, now: Date): "live" | "scheduled" {
  return !startsAt || startsAt.getTime() <= now.getTime() ? "live" : "scheduled";
}

/** Page codes: 3-48 characters, lowercase letters, digits and single dashes, starting with a letter or digit. */
export function cleanPageCode(value: string): string | null {
  const code = value.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,47}$/.test(code)) return null;
  return code;
}

/** "2026-12" for a date, in UTC. AI counts reset on the first of each month. */
export function usageMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}
