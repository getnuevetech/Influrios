import type { IdeaCard } from "@/lib/marketing/ideas";
import { deliverableTiles, timelineSegments, timelineWeeks, whyBadges } from "@/lib/marketing/pairing-visual";
import { PlanDetails, type PairingCardProps, type PairingFace } from "@/components/marketing/pairing-card";

/** An influencer's idea card (Card result, /collab-ideas) as image-led pairing card props. */
export function ideaPairingProps(card: IdeaCard, options: { you: PairingFace; image: string; youFollowers?: number }): Omit<PairingCardProps, "action"> {
  const business = card.partner.kind === "business";
  const weeks = timelineWeeks(card.timeline, business ? 4 : 3);
  return {
    image: options.image,
    kind: business ? "Brand deal" : "Creator collab",
    you: options.you,
    partner: {
      name: card.partner.displayName,
      field: business ? `${card.partner.field} brand` : card.partner.field,
      image: business && card.partner.image.startsWith("data:") ? undefined : card.partner.image,
      initials: initialsOf(card.partner.displayName),
      brand: business,
    },
    title: card.title,
    line: card.idea,
    deliverables: deliverableTiles(card.deliverables),
    timeline: { text: `${weeks} week${weeks === 1 ? "" : "s"}`, segments: timelineSegments(weeks, business ? ["Brief", "Create", "Post"] : ["Plan", "Film", "Post"]) },
    money: card.money ?? null,
    reach: [
      { name: "You", value: options.youFollowers ?? 0 },
      { name: card.partner.displayName.split(" ")[0] ?? card.partner.displayName, value: card.partner.followers },
    ],
    badges: whyBadges(card.why),
    details: (
      <PlanDetails
        rows={[
          ["The idea", card.idea],
          ["Deliverables", card.deliverables.join(" · ")],
          ["Timeline", card.timeline],
          ["Budget", card.budget],
          ["Why it fits", card.why.join(" · ")],
          ["Partner", [card.partner.field, card.partner.place].filter(Boolean).join(" · ")],
        ]}
      />
    ),
  };
}

export function initialsOf(name: string) {
  const words = name.replace(/^@/, "").split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? words[0]?.[1] ?? "")).toUpperCase();
}
