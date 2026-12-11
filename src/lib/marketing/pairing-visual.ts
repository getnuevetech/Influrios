/**
 * Turns the words of a pairing (deliverables, timeline, reasons) into the pictures of the image-led
 * pairing cards: icon tiles with counts, a strip of weeks and short badges. Pure functions only; the
 * full sentences stay available behind "See full plan".
 */

export type VisualIcon =
  | "reel" | "story" | "post" | "live" | "event" | "code" | "video" | "rights"
  | "pin" | "spark" | "chat" | "people" | "cash" | "globe" | "store" | "clock" | "rocket" | "target";

export type DeliverableTile = { icon: VisualIcon; count: string; label: string };
export type TimelineSegment = { label: string; weeks: number };
export type Badge = { icon: VisualIcon; text: string };

const NUMBER_WORDS: Record<string, string> = { a: "1", an: "1", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6" };

function iconFor(text: string): VisualIcon {
  const t = text.toLowerCase();
  if (/usage rights|rights/.test(t)) return "rights";
  if (/\blive\b/.test(t) && !/stor/.test(t)) return "live";
  if (/stor(y|ies)|takeover|highlight|sticker/.test(t)) return "story";
  if (/event|pop-up|meet-up|visit|on site|in person/.test(t)) return "event";
  if (/code|discount|link\b|tracked/.test(t)) return "code";
  if (/reel|short|tiktok|teaser|clip/.test(t)) return "reel";
  if (/video|film|unboxing|review/.test(t)) return "video";
  if (/photo|carousel|post|caption|share|cross/.test(t)) return "post";
  return "spark";
}

/** Drops the explaining tail: "stories with your link" → "stories", "short videos, one per country" → "short videos". */
function trimTail(text: string) {
  return text
    .split(",")[0]!
    .replace(/\s+(with|for|from|on|in|per|or|featuring|that|stitched|filmed|joining|linking|saved|introducing)\b.*$/i, "")
    .trim();
}

function capital(text: string) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** "3 stories with your link" → { story, "3", "Stories" }. Labels stay short; the sentence is kept elsewhere. */
export function deliverableTile(item: string): DeliverableTile {
  const text = item.trim();
  const icon = iconFor(text);
  const days = text.match(/^(\d+)\s+days?\s+of\s+(.+)$/i);
  if (days) return { icon, count: `${days[1]}d`, label: capital(trimTail(days[2]!)) };
  const lead = text.match(/^(\d+|a|an|one|two|three|four|five|six)\s+(.+)$/i);
  const count = lead ? (NUMBER_WORDS[lead[1]!.toLowerCase()] ?? lead[1]!) : "1";
  const rest = trimTail(lead ? lead[2]! : text);
  if (!lead) {
    if (/^cross-?posted/i.test(rest)) return { icon: "post", count: "All", label: "Cross-posted" };
    if (/^live stories/i.test(rest)) return { icon: "story", count: "Live", label: "Stories" };
  }
  const words = rest.split(/\s+/);
  const label = words.length > 3 ? words.slice(0, 3).join(" ") : rest;
  return { icon, count, label: capital(label) };
}

export function deliverableTiles(items: string[], max = 3): DeliverableTile[] {
  return items.slice(0, max).map(deliverableTile);
}

/** "About 6 weeks, including the 30 days" → 6; "2 to 3 weeks" → 3; nothing found → fallback. */
export function timelineWeeks(text: string, fallback = 4): number {
  const range = text.match(/(\d+)\s*(?:to|-|–)\s*(\d+)\s*weeks?/i);
  if (range) return Math.max(1, Number(range[2]));
  const single = text.match(/(\d+)\s*weeks?/i);
  if (single) return Math.max(1, Number(single[1]));
  return fallback;
}

/** Plan, make, post: the week strip under each pairing. */
export function timelineSegments(weeks: number, labels: [string, string, string] = ["Plan", "Create", "Post"]): TimelineSegment[] {
  if (weeks <= 1) return [{ label: `${labels[0]} & ${labels[2].toLowerCase()}`, weeks: 1 }];
  if (weeks === 2) return [{ label: labels[0], weeks: 1 }, { label: `${labels[1]} & ${labels[2].toLowerCase()}`, weeks: 1 }];
  return [
    { label: labels[0], weeks: 1 },
    { label: labels[1], weeks: weeks - 2 },
    { label: labels[2], weeks: 1 },
  ];
}

/** Pairing-engine reasons as up to three short badges. */
export function whyBadges(reasons: string[], max = 3): Badge[] {
  const out: Badge[] = [];
  const seen = new Set<string>();
  const add = (icon: VisualIcon, text: string) => {
    if (seen.has(text) || out.length >= max) return;
    seen.add(text);
    out.push({ icon, text });
  };
  for (const raw of reasons) {
    const reason = raw.trim();
    let match: RegExpMatchArray | null;
    if (/^same field/i.test(reason)) add("spark", "Same field");
    else if (/^related field/i.test(reason)) add("spark", "Related field");
    else if ((match = reason.match(/^complementary (?:fields|specialties):\s*([^·;]+?)\s*(?:↔|<->)\s*([^·;]+)$/i))) add("spark", `${match[1]!.trim()} × ${match[2]!.trim()}`);
    else if (/^complementary/i.test(reason)) add("spark", "Complementary");
    else if ((match = reason.match(/^same city:\s*(.+)$/i))) add("pin", match[1]!.trim());
    else if (/^same country/i.test(reason)) add("pin", "Same country");
    else if (/shared language|same language/i.test(reason)) add("chat", "Same language");
    else if (/shared platform/i.test(reason)) add("people", "Shared platform");
    else if (/fee fits|fits the budget/i.test(reason)) add("cash", "Fits budget");
    else if ((match = reason.match(/^on (.+)$/i))) add("people", `On ${match[1]!.trim()}`);
  }
  return out;
}

/** 48200 → "48K"; 1250000 → "1.3M". */
export function compactCount(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(Math.max(0, Math.round(value)));
}
