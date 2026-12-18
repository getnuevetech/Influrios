/**
 * Every member-facing sentence that shows a number an admin can change (plan limits, allowances, days), with its
 * default wording. Admins edit them in Admin > Plans > Wording; the numbers always come from the live settings.
 * Campaign Pages wording lives with its own settings (src/lib/campaign-pages/messages.ts).
 */
import { PLAN_FEATURE_META, planCountLineDefault } from "@/lib/plan-presentation";
import { placeholdersIn } from "@/lib/wording/render";

export type WordingArea = "plans" | "limits" | "marketing" | "featured" | "fees" | "availability" | "pricing";

export type WordingSpec = {
  area: WordingArea;
  label: string;
  where: string;
  placeholders: string[];
  default: string;
  max: number;
};

export const WORDING_AREAS: Record<WordingArea, { title: string; intro: string }> = {
  plans: {
    title: "Plan card lines",
    intro: "The short lines on plan cards in Pricing, Billing and Business plans, one per count row. {count} is the plan's saved limit.",
  },
  limits: {
    title: "Usage and limit messages",
    intro: "What members see about how much of their plan they have used, and the message when they reach a limit.",
  },
  marketing: {
    title: "Landing pages",
    intro: "Lines on the marketing landing pages that show the temporary account days set in Marketing settings.",
  },
  fees: {
    title: "Plan-based fees",
    intro: "Lines about collaboration fees that depend on the payer's plan. The rate comes from the plan's own fee rule in Payment settings > Collaboration fees. Type a single - to hide a line.",
  },
  availability: {
    title: "Country availability",
    intro: "What visitors from a country Influrios is not in yet see, and the message where payments are not open yet. {country} is the visitor's country; {name} is the name they typed. A country is live when its route is on with a gateway in Payment settings > Country routes.",
  },
  pricing: {
    title: "Prices at checkout",
    intro: "Lines beside a price on buy cards. Prices come from Payment settings > Pricing for the buyer's country; the local amount is an estimate from a daily USD rate. Type a single - to hide a line.",
  },
  featured: {
    title: "Featured placement",
    intro: "The Get featured card on the influencer dashboard. Prices, days and dates come from Marketing > Featured placement.",
  },
};

const UPGRADE_NOTE = "{upgrade} is the upgrade sentence, or nothing when there is no higher plan.";

const LIMIT_SPECS: Record<string, Omit<WordingSpec, "area" | "max"> & { max?: number }> = {
  "business.briefs.usage": {
    label: "Campaign briefs used",
    where: "Business > Collaboration, above the requests",
    placeholders: ["used", "limit"],
    default: "{used} of {limit} open campaign briefs",
  },
  "business.briefs.full": {
    label: "Campaign briefs: limit reached",
    where: "When a business creates a brief at its plan limit",
    placeholders: ["limit"],
    default: "This plan allows {limit|# open campaign brief|# open campaign briefs} at once. Close one or upgrade from Billing & Plans.",
  },
  "business.openings.usage": {
    label: "Requests published",
    where: "Business > Collaboration, above the requests",
    placeholders: ["used", "limit"],
    default: "{used} of {limit} requests published this month",
  },
  "business.openings.full": {
    label: "Requests: limit reached",
    where: "When a business publishes a request past its monthly limit",
    placeholders: ["limit"],
    default: "This plan allows {limit|# published request|# published requests} a month. Upgrade from Billing & Plans for more.",
  },
  "business.shortlist.full": {
    label: "Shortlist: limit reached",
    where: "When a business adds to a full shortlist",
    placeholders: ["limit"],
    default: "Shortlist limit reached ({limit}). Upgrade Business Pro for larger lists.",
  },
  "business.inquiries.full": {
    label: "Inquiries: limit reached",
    where: "When a business sends an inquiry past its monthly limit",
    placeholders: ["limit"],
    default: "Monthly inquiry limit reached ({limit}). Upgrade for higher limits.",
  },
  "peer.usage": {
    label: "Paired collaborations used",
    where: "New paired collaboration page",
    placeholders: ["used", "limit"],
    default: "{used} of {limit} paired collaborations in use on your plan.",
  },
  "peer.full": {
    label: "Paired collaborations: limit reached",
    where: "When an influencer sets up a paired collaboration at the limit",
    placeholders: ["limit"],
    default: "Your plan allows {limit|# paired collaboration|# paired collaborations} at once. Finish one or upgrade from Billing.",
  },
  "applications.usage": {
    label: "Applications used",
    where: "Influencer opportunities page",
    placeholders: ["used", "limit"],
    default: "{used} of {limit} applications used this month",
  },
  "applications.full": {
    label: "Applications: limit reached",
    where: "When an influencer applies past the monthly limit",
    placeholders: ["limit"],
    default: "You've used {limit} of {limit} applications this month. Upgrade from Billing for more, or wait until next month.",
  },
  "proposals.usage": {
    label: "Proposals left",
    where: "Propose a collaboration page",
    placeholders: ["left", "limit", "days", "name"],
    default: "{left} of {limit} proposals left in the last {days} days for {name}.",
  },
  "proposals.full": {
    label: "Proposals: limit reached",
    where: "When a profile sends a proposal past the limit. " + UPGRADE_NOTE,
    placeholders: ["limit", "days", "feature", "upgrade"],
    default: "This profile has used {limit} of {limit} proposals in the last {days} days ({feature}).{upgrade}",
  },
  "card.social.full": {
    label: "Card social links: limit reached",
    where: "Card editor, adding a social link past the limit. " + UPGRADE_NOTE,
    placeholders: ["limit", "upgrade"],
    default: "card.social_links.max limit {limit}.{upgrade} This plan includes {limit|# social link|# social links}.",
  },
  "card.specialties.full": {
    label: "Card specialties: limit reached",
    where: "Card editor, choosing too many specialties. " + UPGRADE_NOTE,
    placeholders: ["limit", "upgrade"],
    default: "This card includes {limit|# specialty|# specialties}.{upgrade}",
  },
  "card.campaignLinks.about": {
    label: "Campaign links: explanation",
    where: "Links page, Campaign links section",
    placeholders: ["host", "limit"],
    default:
      "A campaign link is https://{host}/your-code and keeps its own destination. Visits are counted on this short link. This plan allows {limit|# campaign link|# campaign links}. That number is a plan feature, separate from the profile short link.",
    max: 600,
  },
  "card.campaignLinks.full": {
    label: "Campaign links: all in use",
    where: "Links page, when every campaign link is used",
    placeholders: ["limit"],
    default: "All {limit|# campaign link|# campaign links} on this plan are in use.",
  },
  "dispute.evidence": {
    label: "Dispute evidence count",
    where: "Problem panel on a collaboration",
    placeholders: ["used", "limit"],
    default: "evidence {used} of {limit}",
  },
};

const MARKETING_SPECS: Record<string, Omit<WordingSpec, "area" | "max">> = {
  "marketing.temporaryAccount": {
    label: "Temporary account length",
    where: "Get your card and Collab ideas pages",
    placeholders: ["days"],
    default: "Your temporary account lasts {days} days.",
  },
  "marketing.briefKept": {
    label: "Brief kept for",
    where: "Campaign brief page, before email verification",
    placeholders: ["days"],
    default: "Verify your email before submitting. We keep your brief for {days} days.",
  },
};

const FEATURED_SPECS: Record<string, Omit<WordingSpec, "area" | "max">> = {
  "featured.intro": {
    label: "Card introduction",
    where: "Get featured card on the influencer dashboard",
    placeholders: ["label", "slots"],
    default: "Show your card in the {label} row on Discover and the homepage. Up to {slots|# influencer is|# influencers are} featured at once, and every spot is labelled {label}.",
  },
  "featured.package": {
    label: "Package line",
    where: "Each package on the Get featured card",
    placeholders: ["name", "days", "price"],
    default: "{name}: {days|# day|# days} for {price}",
  },
  "featured.startsNow": {
    label: "Starts now",
    where: "Under a package when a spot is free",
    placeholders: ["days"],
    default: "Starts as soon as your payment is confirmed and runs {days|# day|# days}.",
  },
  "featured.startsLater": {
    label: "Starts later",
    where: "Under a package when every spot is taken, or you are already featured",
    placeholders: ["days", "start"],
    default: "The next free spot starts on {start}. Your run would last {days|# day|# days} from then.",
  },
  "featured.active": {
    label: "Featured now",
    where: "Get featured card while the influencer is featured",
    placeholders: ["end", "label"],
    default: "You're in the {label} row until {end}.",
  },
  "featured.queued": {
    label: "Next run booked",
    where: "Get featured card when a later run is paid",
    placeholders: ["start", "end"],
    default: "Your next featured run is booked from {start} to {end}.",
  },
  "featured.freeDays": {
    label: "Free plan days",
    where: "Get featured card when the plan includes featured days",
    placeholders: ["left", "allowance"],
    default: "Your plan includes {allowance|# free featured day|# free featured days} a month. {left|# day is|# days are} left this month.",
  },
  "featured.freeDaysButton": {
    label: "Free days button",
    where: "Button that starts the free plan days",
    placeholders: ["left"],
    default: "Use {left|# free day|# free days}",
  },
};

const PRICING_SPECS: Record<string, Omit<WordingSpec, "area" | "max">> = {
  "pricing.localEstimate": {
    label: "Local currency estimate",
    where: "Under a price on the Get featured card and the extra campaign page card, when the buyer's country uses another currency",
    placeholders: ["amount"],
    default: "About {amount} in your currency. You pay in USD; your bank sets the final rate.",
  },
  "pricing.includes": {
    label: "What the price includes",
    where: "Under a price on buy cards",
    placeholders: [],
    default: "Includes tax and fees for your country.",
  },
};

const FEE_SPECS: Record<string, Omit<WordingSpec, "area" | "max">> = {
  "fees.planLine": {
    label: "Plan card fee line",
    where: "Plan cards on Pricing, Billing and Business plans, for a plan with its own percent fee rule",
    placeholders: ["percent"],
    default: "{percent}% collaboration fee",
  },
  "fees.planRate": {
    label: "Plan rate note",
    where: "Under the fee on the agreement screens when a plan's own fee rule applied",
    placeholders: ["plan"],
    default: "Your {plan} plan rate applies.",
  },
};

const AVAILABILITY_SPECS: Record<string, Omit<WordingSpec, "area" | "max">> = {
  "availability.title": {
    label: "Heading",
    where: "Waitlist page, instead of sign up, for a country that is not available",
    placeholders: ["country"],
    default: "We're not in {country} yet",
  },
  "availability.body": {
    label: "Message",
    where: "Waitlist page, under the heading",
    placeholders: ["country"],
    default: "Influrios is opening country by country. Leave your name and email and we'll tell you the day we launch in {country}.",
  },
  "availability.unknownTitle": {
    label: "Heading when the country is unknown",
    where: "Waitlist page opened without a country",
    placeholders: [],
    default: "Influrios isn't in every country yet",
  },
  "availability.button": {
    label: "Button",
    where: "Waitlist form",
    placeholders: [],
    default: "Notify me",
  },
  "availability.privacy": {
    label: "Email use note",
    where: "Under the waitlist form",
    placeholders: [],
    default: "We only use your email to tell you when we launch.",
  },
  "availability.thanks": {
    label: "After joining",
    where: "Waitlist page, after the form is sent",
    placeholders: ["name", "country"],
    default: "Thanks, {name}. We'll email you when Influrios launches in {country}.",
  },
  "availability.banner": {
    label: "Banner",
    where: "Top of public pages for visitors from a country that is not available",
    placeholders: ["country"],
    default: "Influrios isn't in {country} yet. You can still look around.",
  },
  "availability.bannerLink": {
    label: "Banner link",
    where: "End of the banner",
    placeholders: [],
    default: "Get notified",
  },
  "availability.launchSubject": {
    label: "Launch email subject",
    where: "Email to a country's waitlist, sent from Marketing > Country waitlist",
    placeholders: ["country"],
    default: "Influrios is now open in {country}",
  },
  "availability.launchBody": {
    label: "Launch email text",
    where: "Email to a country's waitlist; {link} is the sign-up page",
    placeholders: ["name", "country", "link"],
    default: "Hi {name}, you asked us to tell you when Influrios opened in {country}. It's open now. Create your account here: {link}",
  },
  "availability.paymentsSoon": {
    label: "Payments not open yet",
    where: "Checkout and plan purchase for a member whose country is not live",
    placeholders: ["country"],
    default: "Payments open in {country} soon. Your card and profile are ready to use, and we'll email you when deals, paid plans and payouts open. Nothing was charged.",
  },
};

function planSpecs(): Record<string, WordingSpec> {
  const out: Record<string, WordingSpec> = {};
  for (const [key, meta] of Object.entries(PLAN_FEATURE_META)) {
    const fallback = planCountLineDefault(key);
    if (!fallback) continue;
    out[`plan.${key}`] = { area: "plans", label: meta.label, where: key.startsWith("business.") ? "Business plan cards" : "Influencer plan cards", placeholders: ["count"], default: fallback, max: 160 };
  }
  return out;
}

export const WORDING_SPECS: Record<string, WordingSpec> = {
  ...planSpecs(),
  ...Object.fromEntries(Object.entries(LIMIT_SPECS).map(([key, spec]) => [key, { area: "limits" as const, max: 300, ...spec }])),
  ...Object.fromEntries(Object.entries(MARKETING_SPECS).map(([key, spec]) => [key, { area: "marketing" as const, max: 300, ...spec }])),
  ...Object.fromEntries(Object.entries(FEE_SPECS).map(([key, spec]) => [key, { area: "fees" as const, max: 200, ...spec }])),
  ...Object.fromEntries(Object.entries(FEATURED_SPECS).map(([key, spec]) => [key, { area: "featured" as const, max: 300, ...spec }])),
  ...Object.fromEntries(Object.entries(AVAILABILITY_SPECS).map(([key, spec]) => [key, { area: "availability" as const, max: 300, ...spec }])),
  ...Object.fromEntries(Object.entries(PRICING_SPECS).map(([key, spec]) => [key, { area: "pricing" as const, max: 200, ...spec }])),
};

export const WORDING_KEYS = Object.keys(WORDING_SPECS);

export type Wording = Record<string, string>;

export function wordingDefaults(): Wording {
  return Object.fromEntries(WORDING_KEYS.map((key) => [key, WORDING_SPECS[key].default]));
}

/** Stored rows over the defaults. Unknown keys and blank text are ignored. */
export function mergeWording(rows: { key: string; text: string }[]): Wording {
  const out = wordingDefaults();
  for (const row of rows) {
    const text = row.text.replace(/\s+/g, " ").trim();
    if (WORDING_SPECS[row.key] && text) out[row.key] = text.slice(0, WORDING_SPECS[row.key].max);
  }
  return out;
}

/** Check one area's admin input. Blank fields go back to the default. Unknown placeholders are refused. */
export function checkWordingInput(
  area: WordingArea,
  input: Record<string, unknown>,
): { ok: true; values: Record<string, string> } | { ok: false; error: string } {
  const values: Record<string, string> = {};
  for (const key of WORDING_KEYS) {
    const spec = WORDING_SPECS[key];
    if (spec.area !== area) continue;
    const text = String(input[key] ?? "").replace(/\s+/g, " ").trim().slice(0, spec.max);
    const bad = placeholdersIn(text).filter((name) => !spec.placeholders.includes(name));
    if (bad.length) {
      return {
        ok: false,
        error: `"${spec.label}" uses ${bad.map((b) => `{${b}}`).join(", ")}, which it can't fill. Use ${spec.placeholders.map((p) => `{${p}}`).join(", ")}.`,
      };
    }
    values[key] = text && text !== spec.default ? text : "";
  }
  return { ok: true, values };
}

/** Sample numbers for the admin preview. */
export const WORDING_SAMPLE: Record<string, number | string> = {
  count: 3,
  used: 2,
  limit: 3,
  left: 1,
  days: 30,
  name: "Maya",
  feature: "collaboration.proposals.max",
  upgrade: " Upgrade to Pro to raise collaboration.proposals.max.",
  host: "inflr.me",
  label: "Featured",
  percent: 8,
  amount: "₦15,600",
  plan: "Business Pro",
  slots: 6,
  allowance: 7,
  price: "$19",
  start: "3 Jan 2027",
  end: "10 Jan 2027",
  country: "Brazil",
  link: "https://influrios.com/signup",
};
