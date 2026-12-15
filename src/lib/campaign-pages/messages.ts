/**
 * Campaign Pages wording that shows admin-set numbers (price, page limit, AI uses, days, minutes). Admins edit
 * every sentence in Admin > Marketing > Campaign pages; the numbers always come from the live settings.
 *
 * Template rules, shown to admins next to the fields:
 * - {price} etc. is replaced by the live value.
 * - {drafts|# AI draft|# AI drafts} picks the first form for 1 and the second otherwise; # is the number.
 * - Text in [square brackets] is left out when any number inside it is 0, so "[ and {images} AI images]"
 *   disappears when no AI images come with the page.
 */

export type CampaignMessageKey =
  | "usageLine"
  | "offerHeading"
  | "offerBody"
  | "offerButton"
  | "creditsReady"
  | "editorBuyLink"
  | "submittedNotice"
  | "reviewHintNew"
  | "reviewHintChanges"
  | "aiLeft"
  | "imageRetention"
  | "extraRunTooLong";

export type CampaignMessages = Record<CampaignMessageKey, string>;

type MessageSpec = { label: string; where: string; placeholders: string[]; max: number };

/** In the order the admin page shows them. */
export const CAMPAIGN_MESSAGE_SPECS: Record<CampaignMessageKey, MessageSpec> = {
  usageLine: { label: "Pages used", where: "Under the Create button on the list", placeholders: ["used", "max"], max: 200 },
  offerHeading: { label: "Extra page card: heading", where: "List, when every plan page is in use", placeholders: ["max"], max: 200 },
  offerBody: { label: "Extra page card: text", where: "List, under the heading", placeholders: ["price", "days", "drafts", "images"], max: 600 },
  offerButton: { label: "Extra page card: button", where: "List, the buy button", placeholders: ["price"], max: 80 },
  creditsReady: { label: "Extra pages ready", where: "List, after buying", placeholders: ["credits", "max"], max: 400 },
  editorBuyLink: { label: "Editor: buy link", where: "Editor, when the plan limit stops a save", placeholders: [], max: 120 },
  submittedNotice: { label: "Sent for review", where: "List, after sending a page", placeholders: ["minutes"], max: 300 },
  reviewHintNew: { label: "Editor: review time (new page)", where: "Editor, by the Send button", placeholders: ["minutes"], max: 200 },
  reviewHintChanges: { label: "Editor: review time (changes)", where: "Editor, by the Send button on an approved page", placeholders: ["minutes"], max: 200 },
  aiLeft: { label: "Editor: AI uses left", where: "Editor, next to the AI button", placeholders: ["drafts", "images"], max: 200 },
  imageRetention: { label: "Editor: image clean-up", where: "Editor, above the images", placeholders: ["days"], max: 400 },
  extraRunTooLong: { label: "Extra page too long", where: "Error when an extra page runs past its limit", placeholders: ["days"], max: 200 },
};

export const CAMPAIGN_MESSAGE_DEFAULTS: CampaignMessages = {
  usageLine: "{used} of {max} live or scheduled",
  offerHeading: "{max|You're using the campaign page on your plan.|You're using all # campaign pages on your plan.}",
  offerBody:
    "Add one more page for {price}. It can run up to {days|# day|# days}[ and comes with {drafts|# AI draft|# AI drafts}][ plus {images|# AI image|# AI images}]. If review turns it down, you keep the page to use again.",
  offerButton: "Buy an extra page · {price}",
  creditsReady: "{credits|1 extra page|# extra pages} ready to use. It's used when you schedule a page after your plan's {max|page is|# pages are} taken.",
  editorBuyLink: "Buy an extra page (your draft is saved)",
  submittedNotice: "Sent for review. It usually takes about {minutes|# minute|# minutes}; the page goes up on its start date once approved.",
  reviewHintNew: "Pages are reviewed before they go public, usually within {minutes|# minute|# minutes}.",
  reviewHintChanges: "Changes are reviewed before they go public, usually within {minutes|# minute|# minutes}.",
  aiLeft: "{drafts|# AI draft|# AI drafts} · {images|# AI image|# AI images} left this month",
  imageRetention:
    "AI images you don't choose are deleted when you send the page for review. Other unused images are deleted after {days|# day|# days}. Images are private until your page is approved.",
  extraRunTooLong: "An extra page can run for up to {days|# day|# days}.",
};

export const CAMPAIGN_MESSAGE_KEYS = Object.keys(CAMPAIGN_MESSAGE_SPECS) as CampaignMessageKey[];

export type MessageValues = Record<string, number | string>;

function isZero(value: number | string | undefined) {
  if (value === undefined) return true;
  if (typeof value === "number") return value <= 0;
  return value.trim() === "";
}

function fillPlaceholders(text: string, values: MessageValues, seen: Array<number | string | undefined>) {
  return text.replace(/\{([a-z]+)(?:\|([^|{}]*)\|([^|{}]*))?\}/gi, (whole, name: string, one?: string, many?: string) => {
    if (!(name in values)) return whole;
    const value = values[name];
    seen.push(value);
    if (one === undefined || many === undefined) return String(value);
    const n = typeof value === "number" ? value : Number(value);
    return (n === 1 ? one : many).replace(/#/g, String(value));
  });
}

/** Fill a template with live values. Unknown placeholders stay as typed so an admin sees the mistake. */
export function renderCampaignMessage(template: string, values: MessageValues): string {
  const withSections = template.replace(/\[([^[\]]*)\]/g, (_whole, inner: string) => {
    const seen: Array<number | string | undefined> = [];
    const filled = fillPlaceholders(inner, values, seen);
    return seen.some(isZero) ? "" : filled;
  });
  return fillPlaceholders(withSections, values, []).replace(/\s{2,}/g, " ").trim();
}

/** Placeholders in a template that this message doesn't offer. */
export function unknownPlaceholders(key: CampaignMessageKey, template: string): string[] {
  const allowed = new Set(CAMPAIGN_MESSAGE_SPECS[key].placeholders);
  const found = [...template.matchAll(/\{([a-z]+)(?:\|[^{}]*)?\}/gi)].map((m) => m[1]);
  return [...new Set(found.filter((name) => !allowed.has(name)))];
}

/** A stored value or form input as a full set of messages. Blank or missing fields use the default wording. */
export function parseCampaignMessages(input: unknown): CampaignMessages {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const out = { ...CAMPAIGN_MESSAGE_DEFAULTS };
  for (const key of CAMPAIGN_MESSAGE_KEYS) {
    const value = typeof raw[key] === "string" ? (raw[key] as string).replace(/\s+/g, " ").trim() : "";
    if (value) out[key] = value.slice(0, CAMPAIGN_MESSAGE_SPECS[key].max);
  }
  return out;
}

/** Check admin input before saving: every placeholder must be one this message offers. */
export function checkCampaignMessages(input: Record<string, unknown>): { ok: true; messages: CampaignMessages } | { ok: false; error: string } {
  const messages = parseCampaignMessages(input);
  for (const key of CAMPAIGN_MESSAGE_KEYS) {
    const bad = unknownPlaceholders(key, messages[key]);
    if (bad.length) {
      const spec = CAMPAIGN_MESSAGE_SPECS[key];
      return {
        ok: false,
        error: `"${spec.label}" uses ${bad.map((b) => `{${b}}`).join(", ")}, which it can't fill. Use ${spec.placeholders.map((p) => `{${p}}`).join(", ")}.`,
      };
    }
  }
  return { ok: true, messages };
}

/** Only the wording that differs from the default is stored, so later default changes still reach the rest. */
export function storedCampaignMessages(messages: CampaignMessages): Partial<CampaignMessages> {
  const out: Partial<CampaignMessages> = {};
  for (const key of CAMPAIGN_MESSAGE_KEYS) if (messages[key] !== CAMPAIGN_MESSAGE_DEFAULTS[key]) out[key] = messages[key];
  return out;
}
