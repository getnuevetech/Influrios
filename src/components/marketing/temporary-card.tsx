import { InfluencerCardView } from "@/components/influencer-card-view";
import { PLAN_ENTITLEMENTS, type EntitlementLimits } from "@/lib/entitlements";
import { resolveDefaultAvatar, resolveDefaultBanner } from "@/lib/profile-media";
import type { SeedCreator, SeedSocial } from "@/lib/seed-data";

/**
 * Temporary Cards always show their QR code and short link. This is the marketing Card only: the plan
 * defaults and every member Card are unchanged.
 */
export const TEMPORARY_CARD_ENTITLEMENTS: EntitlementLimits = {
  ...PLAN_ENTITLEMENTS.STARTER,
  shortlink: true,
  shortlinkMax: 1,
  standardQr: true,
};

export type TemporaryCardData = {
  name: string;
  displayName: string;
  platform: string;
  handle: string;
  avatarUrl: string;
  specialty: string;
  locationCity: string;
  locationCountry: string;
  /** From "Connect Instagram, TikTok or YouTube" only. */
  followers?: number;
};

const SOCIAL_URL: Record<string, (handle: string) => string> = {
  INSTAGRAM: (h) => `https://instagram.com/${h}`,
  TIKTOK: (h) => `https://tiktok.com/@${h}`,
  YOUTUBE: (h) => `https://youtube.com/@${h}`,
  X: (h) => `https://x.com/${h}`,
  FACEBOOK: (h) => `https://facebook.com/${h}`,
};

export function temporaryCardCreator(card: TemporaryCardData): SeedCreator {
  const handle = card.handle.replace(/^@/, "");
  const platform = (card.platform in SOCIAL_URL ? card.platform : "INSTAGRAM") as SeedSocial["platform"];
  return {
    slug: card.name,
    displayName: card.displayName,
    title: "",
    bio: "",
    locationCity: card.locationCity,
    locationCountry: card.locationCountry,
    languages: [],
    avatarColor: "#5836D6",
    image: resolveDefaultAvatar({ socialImage: card.avatarUrl || null, gender: "unspecified", seed: card.name }),
    coverImage: resolveDefaultBanner({ seed: card.name }),
    gender: "unspecified",
    badge: "",
    statusLabel: "",
    planTier: "STARTER",
    specialties: card.specialty ? [card.specialty] : [],
    socials: [{ platform, handle: `@${handle}`, url: SOCIAL_URL[platform]!(handle), followers: card.followers ?? 0 }],
    openToCollab: false,
  } as SeedCreator;
}

/**
 * The temporary Card, drawn with the production Card design, always with its QR code and short link.
 * A preview (not saved yet) passes the link it will get and a QR for it; both go live when it is saved.
 */
export function TemporaryCard({
  card,
  shortHost,
  compact = false,
  qrSrc,
}: {
  card: TemporaryCardData;
  shortHost: string;
  compact?: boolean;
  /** The example Card and the preview set this; a saved Card uses its live QR. */
  qrSrc?: string;
}) {
  return (
    <InfluencerCardView
      creator={temporaryCardCreator(card)}
      entitlements={TEMPORARY_CARD_ENTITLEMENTS}
      hideCta
      compact={compact}
      linkLabel={`${shortHost.toUpperCase()}/${card.name}`}
      qrSrc={qrSrc ?? `/api/marketing-qr?name=${encodeURIComponent(card.name)}`}
    />
  );
}
