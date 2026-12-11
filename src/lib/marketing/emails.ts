/**
 * Copy for the temporary account emails. These are marketing templates of their own: the existing
 * email catalog is not changed. They are rendered with the existing email layout and sent with the
 * existing mail delivery.
 */
import { renderEmail, type EmailCopy } from "@/lib/email-render";
import type { ReminderKind } from "@/lib/marketing/lifecycle";

export type MarketingEmailVars = {
  first_name: string;
  card_url: string;
  card_link: string;
  finish_url: string;
  end_date: string;
  delete_date: string;
  offer_code: string;
  unsubscribe_url: string;
  support_url: string;
  verification_code?: string;
};

type Template = {
  key: string;
  label: string;
  kind: ReminderKind | "code";
  subject: string;
  title: string;
  body: string[];
  cta: string;
  url: keyof MarketingEmailVars;
  facts?: [string, string][];
};

const OFFER_LINE = "{{offer_line}}";

export const MARKETING_EMAILS: Template[] = [
  {
    key: "code",
    label: "Email code",
    kind: "code",
    subject: "Your Influrios code: {{verification_code}}",
    title: "Your code",
    body: ["Enter this code to continue. It works once and expires in 15 minutes. If you did not ask for it, you can ignore this email."],
    cta: "",
    url: "card_url",
    facts: [["Verification code", "{{verification_code}}"]],
  },
  {
    key: "ideas_saved",
    label: "Collaboration ideas saved (service)",
    kind: "notice",
    subject: "Your collaboration ideas are saved",
    title: "Your ideas are saved",
    body: [
      "Your collaboration ideas are saved until {{end_date}}. Open them any time from this email.",
      "Finish signup to work with partners like these on Influrios.",
    ],
    cta: "Open my ideas",
    url: "card_url",
  },
  {
    key: "brief_saved",
    label: "Campaign brief saved (service)",
    kind: "notice",
    subject: "Your campaign brief is saved",
    title: "Your brief is saved",
    body: [
      "Your influencer campaign brief is saved until {{end_date}}. Open it any time from this email to edit it or request introductions.",
      "Finish signup to run the campaign on Influrios.",
    ],
    cta: "Open my brief",
    url: "card_url",
  },
  {
    key: "concept_saved",
    label: "Global concept saved (service)",
    kind: "notice",
    subject: "Your cross-border concept is saved",
    title: "Your concept is saved",
    body: [
      "Your cross-border collaboration concept is saved until {{end_date}}. Open it any time from this email.",
      "Finish signup to start working with influencers in other countries on Influrios.",
    ],
    cta: "Open my concept",
    url: "card_url",
  },
  {
    key: "saved",
    label: "Day 0: Card saved",
    kind: "notice",
    subject: "Your Influrios Card is saved",
    title: "Your Card is live",
    body: [
      "Your Influrios Card is live at {{card_link}}. Share it, add it to your bio or print the QR code.",
      "It stays live until {{end_date}}. Finish signup any time before then to keep it for good.",
    ],
    cta: "Finish signup",
    url: "finish_url",
  },
  {
    key: "share",
    label: "Day 3: Share your Card",
    kind: "nudge",
    subject: "Share your Influrios Card everywhere",
    title: "Put your Card to work",
    body: [
      "Add {{card_link}} to your bio, your link page and your email signature. Brands that scan your QR land on your Card.",
      "Finish signup to keep your Card, link and QR after {{end_date}}.",
      OFFER_LINE,
    ],
    cta: "Finish signup",
    url: "finish_url",
  },
  {
    key: "benefits",
    label: "Day 10: What a full account gives you",
    kind: "nudge",
    subject: "What a full Influrios account gives you",
    title: "More than a Card",
    body: [
      "With a full account your Card stays live with no end date, you sign in with a password, and you can be found by brands and other influencers.",
      "You also get collaboration ideas and pairing suggestions made for your specialty.",
      OFFER_LINE,
    ],
    cta: "Finish signup",
    url: "finish_url",
  },
  {
    key: "left_60",
    label: "60 days left",
    kind: "nudge",
    subject: "60 days left on your Influrios Card",
    title: "Keep what you built",
    body: [
      "With a full account you keep your Card, your link {{card_link}} and your QR code.",
      "Without it, your Card goes offline on {{end_date}}.",
      OFFER_LINE,
    ],
    cta: "Finish signup",
    url: "finish_url",
  },
  {
    key: "left_30",
    label: "30 days left",
    kind: "nudge",
    subject: "30 days left: keep your Card live",
    title: "30 days left",
    body: [
      "On {{end_date}} your Card, link and QR code stop working, and anyone who scans it sees that the Card is unavailable.",
      "Finishing signup takes about two minutes.",
      OFFER_LINE,
    ],
    cta: "Finish signup",
    url: "finish_url",
  },
  {
    key: "left_14",
    label: "14 days left (service)",
    kind: "expiry",
    subject: "Your Influrios Card goes offline in 14 days",
    title: "14 days left",
    body: ["Your temporary Card goes offline on {{end_date}}. Finish signup before then to keep {{card_link}} and your QR code."],
    cta: "Finish signup",
    url: "finish_url",
  },
  {
    key: "left_2",
    label: "2 days left (service)",
    kind: "expiry",
    subject: "Last 2 days to keep your Influrios Card live",
    title: "2 days left",
    body: ["Your Card goes offline on {{end_date}} (UTC). One step keeps it live."],
    cta: "Finish signup",
    url: "finish_url",
  },
  {
    key: "offline",
    label: "Card offline (service)",
    kind: "recovery",
    subject: "Your Influrios Card is offline",
    title: "Your Card is offline",
    body: [
      "Your temporary Card is now unavailable. Finish signup by {{delete_date}} to bring back the same Card, link and QR code.",
      "After that date, your temporary Card is deleted for good.",
    ],
    cta: "Recover my Card",
    url: "finish_url",
  },
  {
    key: "last_chance",
    label: "Last chance (service)",
    kind: "recovery",
    subject: "Last chance to recover your Influrios Card",
    title: "Last chance",
    body: ["On {{delete_date}} your temporary Card, its link and its QR code are deleted for good. Finish signup to keep them."],
    cta: "Recover my Card",
    url: "finish_url",
  },
];

export function marketingEmail(key: string) {
  return MARKETING_EMAILS.find((template) => template.key === key) ?? null;
}

export function offerLine(code: string) {
  const clean = code.trim();
  return clean ? `Use code ${clean} when you choose a paid plan.` : "";
}

/** Renders one marketing email with the shared Influrios layout. */
export function renderMarketingEmail(key: string, vars: MarketingEmailVars, hosts: string[]) {
  const template = marketingEmail(key);
  if (!template) throw new Error(`Unknown marketing email: ${key}`);
  const copy: EmailCopy = {
    id: `marketing.${template.key}`,
    group: "Your Influrios Card",
    audience: "influencer",
    // Signup nudges carry an unsubscribe line; service notices carry the support line only.
    category: template.kind === "nudge" ? "marketing" : "account",
    subject: template.subject,
    preheader: template.title,
    title: template.title,
    body: template.body,
    cta: template.cta,
    cta_url: template.cta ? `{{${template.url}}}` : null,
    facts: template.facts ?? [],
  };
  const context: Record<string, string> = {
    ...vars,
    verification_code: vars.verification_code ?? "",
    offer_line: offerLine(vars.offer_code),
    preference_url: vars.unsubscribe_url,
    sender_legal_name: "Influrios",
    sender_postal_address: "",
  };
  return renderEmail({ copy, context, hosts, allowHttpHosts: ["localhost", "127.0.0.1"] });
}
