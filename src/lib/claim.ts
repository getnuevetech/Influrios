/**
 * Phase 8 / Phase K — Creator Claim & Activation
 * Draft → claim → verify → publish. OnboardingSession in Postgres is authoritative.
 */
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { purposeKeyFrom, requirePurposeKey } from "@/lib/app-secret";
import {
  VERIFY_CODE_MAX_ATTEMPTS,
  VERIFY_CODE_TTL_MS,
  hashVerifyCode,
  newVerifyCode,
  storedCodeState,
  verifyCodeMatches,
} from "@/lib/verify-codes";
import { decideCount, normalizePlanCode, planLabel, storedCreatorPlan } from "@/lib/entitlements";
import { creatorPlanLadder, entitlementsForCreatorSlug } from "@/lib/entitlements-db";
import { prisma } from "@/lib/db";
import {
  advanceClaimStage,
  bioAcceptanceError,
  completionItemDone,
  evaluateCompletion,
  secondSocialDecision,
} from "@/lib/onboarding";
import {
  defaultAvatarForGender,
  defaultBannerForSeed,
  normalizeBrandAvatar,
  normalizeProfileGender,
  resolveDefaultAvatar,
  resolveDefaultBanner,
  resolveDisplayBanner,
  type ProfileGender,
} from "@/lib/profile-media";
import { cookies } from "next/headers";
import type { OnboardingSession, OnboardingState, Prisma } from "@prisma/client";
import type { SeedCreator, SeedSocial } from "@/lib/seed-data";
import { SPECIALTY_TAXONOMY } from "@/lib/seed-data";
import { applyTouch } from "@/lib/acquisition";
import { facetList } from "@/lib/discovery-facets";
import { storedProfileNote } from "@/lib/profile-notes";
import { wordingText } from "@/lib/wording/store";

export type ClaimStage = "draft" | "claimed" | "verified" | "published";

export type ClaimDraft = {
  id: string;
  slug: string;
  stage: ClaimStage;
  inputHandle: string;
  platform: SeedSocial["platform"];
  displayName: string;
  title: string;
  bio: string;
  locationCity: string;
  locationState?: string;
  locationCountry: string;
  addressLine1?: string;
  addressLine2?: string;
  postalCode?: string;
  specialties: string[];
  contentStyles?: string[];
  commercialModes?: string[];
  /** Undefined until the creator saves this note. A saved blank stays blank. */
  offer?: string;
  offerDetails?: string;
  need?: string;
  needDetails?: string;
  socials: SeedSocial[];
  image: string;
  coverImage: string;
  gender: ProfileGender;
  email?: string;
  ownerName?: string;
  /** HMAC of the mailed verification code (src/lib/verify-codes.ts). Absent until SMTP accepts the message. */
  verifyCode?: string;
  /** When the mailed code stops working (ISO). A code with no expiry was sent before expiry existed and no longer works. */
  verifyExpiresAt?: string;
  /** Wrong entries for the current code. */
  verifyAttempts?: number;
  /** email after SMTP accepts the code. demo is a stored legacy value and does not verify. */
  verificationDelivery?: "demo" | "email" | "unsent";
  verifiedAt?: string;
  publishedAt?: string;
  attribution: string;
  /** First recorded source. A blank value means no source was recorded. */
  firstTouchSource?: string;
  firstTouchAt?: string;
  /** Latest recorded source. A blank value means no source was recorded. */
  lastTouchSource?: string;
  lastTouchAt?: string;
  planTier?: string;
  createdAt: string;
  updatedAt: string;
};

export type CompletenessItem = {
  id: string;
  label: string;
  done: boolean;
  weight: number;
  hint: string;
};

type SessionPayload = {
  displayName: string;
  title: string;
  bio: string;
  locationCity: string;
  locationState?: string;
  locationCountry: string;
  addressLine1?: string;
  addressLine2?: string;
  postalCode?: string;
  specialties: string[];
  contentStyles: string[];
  commercialModes: string[];
  offer?: string;
  offerDetails?: string;
  need?: string;
  needDetails?: string;
  socials: SeedSocial[];
  image: string;
  coverImage: string;
  gender: ProfileGender;
  stage: ClaimStage;
  attribution: string;
  verifyCode?: string;
  verifyExpiresAt?: string;
  verifyAttempts?: number;
  verificationDelivery?: "demo" | "email" | "unsent";
  planTier?: string;
};

const COOKIE_NAME = "influrios_creator_session";
const SESSION_DAYS = 14;

/** Best-effort avatar from public social avatar proxies (falls back to demo art). */
export async function resolveSocialAvatar(
  platform: SeedSocial["platform"],
  handle: string,
): Promise<string | null> {
  const clean = handle.replace(/^@/, "").trim();
  if (!clean) return null;
  const candidates: string[] = [];
  if (platform === "INSTAGRAM") candidates.push(`https://unavatar.io/instagram/${encodeURIComponent(clean)}`);
  if (platform === "X") candidates.push(`https://unavatar.io/twitter/${encodeURIComponent(clean)}`);
  if (platform === "YOUTUBE") candidates.push(`https://unavatar.io/youtube/${encodeURIComponent(clean)}`);
  if (platform === "TIKTOK") candidates.push(`https://unavatar.io/tiktok/${encodeURIComponent(clean)}`);
  // Facebook lookups no longer return images (400), so they are not tried.
  candidates.push(`https://unavatar.io/${encodeURIComponent(clean)}`);

  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(2500),
        headers: { Accept: "image/*" },
      });
      if (!res.ok) continue;
      const type = (res.headers.get("content-type") ?? "").toLowerCase();
      // Letterfall SVG placeholders and HTML errors are not usable card photos.
      if (type.includes("svg") || type.includes("html") || type.includes("json")) continue;
      if (type.startsWith("image/")) return url;
    } catch {
      /* try next */
    }
  }
  return null;
}

const PLATFORMS = new Set([
  "INSTAGRAM",
  "TIKTOK",
  "YOUTUBE",
  "X",
  "FACEBOOK",
  "LINKEDIN",
  "PINTEREST",
  "WEBSITE",
]);

function secret() {
  const dedicated = process.env.CREATOR_SESSION_SECRET?.trim();
  if (dedicated) return purposeKeyFrom(dedicated, "creator-session");
  return requirePurposeKey("creator-session");
}

function sign(payload: string) {
  return createHmac("sha256", secret()).update(payload).digest("hex");
}

function slugify(input: string) {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

function titleCase(s: string) {
  return s
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function platformFromHint(hint?: string): SeedSocial["platform"] | null {
  const key = (hint ?? "").trim().toLowerCase();
  if (key === "instagram") return "INSTAGRAM";
  if (key === "tiktok") return "TIKTOK";
  if (key === "youtube") return "YOUTUBE";
  if (key === "x" || key === "twitter") return "X";
  if (key === "facebook" || key === "fb") return "FACEBOOK";
  if (key === "website") return "WEBSITE";
  return null;
}

function detectPlatform(
  raw: string,
  preferred?: string,
): { platform: SeedSocial["platform"] | null; handle: string } {
  const cleaned = raw.trim();
  const lower = cleaned.toLowerCase();
  let platform: SeedSocial["platform"] | null = null;
  if (lower.includes("tiktok.com") || lower.includes("tiktok")) platform = "TIKTOK";
  else if (lower.includes("youtube.com") || lower.includes("youtu.be") || lower.includes("youtube"))
    platform = "YOUTUBE";
  else if (lower.includes("x.com") || lower.includes("twitter.com") || lower.startsWith("@x/"))
    platform = "X";
  else if (lower.includes("facebook.com") || lower.includes("fb.com") || lower.includes("fb.me"))
    platform = "FACEBOOK";
  else if (lower.includes("instagram.com")) platform = "INSTAGRAM";
  else platform = platformFromHint(preferred);

  const handle = cleaned
    .replace(/^https?:\/\//, "")
    .replace(/^(www\.)?/, "")
    .replace(/^(instagram|tiktok|youtube|facebook|www)\.com\//, "")
    .replace(/^(m\.)?facebook\.com\//, "")
    .replace(/^fb\.com\//, "")
    .replace(/^fb\.me\//, "")
    .replace(/^x\.com\//, "")
    .replace(/^twitter\.com\//, "")
    .replace(/^@/, "")
    .split(/[/?#]/)[0]
    .trim();

  return { platform, handle };
}

/** A new claim draft stores the handle and platform that were entered. */
export function claimDraftProfile(input: string, preferredPlatform?: string):
  | { ok: false; error: string }
  | {
      ok: true;
      platform: SeedSocial["platform"];
      handle: string;
      displayName: string;
      title: "";
      bio: "";
      locationCity: "";
      locationState: "";
      locationCountry: "";
      specialties: [];
    } {
  const { platform, handle } = detectPlatform(input, preferredPlatform);
  if (!handle) return { ok: false, error: "Enter a social URL or handle." };
  if (!platform) return { ok: false, error: "Choose a social platform." };
  return {
    ok: true,
    platform,
    handle,
    displayName: titleCase(handle.replace(/[0-9]+$/g, "")) || handle,
    title: "",
    bio: "",
    locationCity: "",
    locationState: "",
    locationCountry: "",
    specialties: [],
  };
}

/** A profile self-description is the title that was chosen. */
export function enteredSelfDescription(
  requested: string,
  allowed: readonly string[],
): { ok: true; title: string } | { ok: false; error: string } {
  const title = requested.trim();
  if (!title || !allowed.includes(title)) {
    return { ok: false, error: "Choose how you describe yourself." };
  }
  return { ok: true, title };
}

function platformUrl(platform: SeedSocial["platform"], handle: string) {
  if (platform === "TIKTOK") return `https://tiktok.com/@${handle}`;
  if (platform === "YOUTUBE") return `https://youtube.com/@${handle}`;
  if (platform === "X") return `https://x.com/${handle}`;
  if (platform === "FACEBOOK") return `https://facebook.com/${handle}`;
  return `https://instagram.com/${handle}`;
}

/** A specialty is suggested only when the handle names one. Otherwise the creator chooses. */
export function guessSpecialty(handle: string, platform: string): string[] {
  const hay = `${handle} ${platform}`.toLowerCase();
  for (const s of SPECIALTY_TAXONOMY) {
    if (hay.includes(s.slug) || hay.includes(s.name.toLowerCase().split(" ")[0]!)) {
      return [s.slug];
    }
  }
  return [];
}

export function claimPublishBlockers(
  draft: Pick<ClaimDraft, "bio" | "locationCity" | "locationState" | "locationCountry" | "specialties">,
): string[] {
  const subject = {
    stage: "verified" as const,
    bio: draft.bio,
    locationCity: draft.locationCity,
    locationCountry: draft.locationCountry,
    specialties: draft.specialties,
  };
  const blockers: string[] = [];
  if (!completionItemDone({ key: "location", label: "", hint: "", weight: 0 }, subject)) {
    blockers.push("Add a city and country before publishing.");
  }
  const bioProblem = bioAcceptanceError(draft.bio);
  if (bioProblem) {
    blockers.push(`${bioProblem} Nothing was published.`);
  }
  if (!completionItemDone({ key: "specialty", label: "", hint: "", weight: 0 }, subject)) {
    blockers.push("Choose a specialty before publishing.");
  }
  return blockers;
}

function stageFromState(state: OnboardingState): ClaimStage {
  if (state === "CLAIMED") return "claimed";
  if (state === "EMAIL_VERIFIED") return "verified";
  if (state === "PUBLISHED") return "published";
  return "draft";
}

function stateFromStage(stage: ClaimStage): OnboardingState {
  if (stage === "claimed") return "CLAIMED";
  if (stage === "verified") return "EMAIL_VERIFIED";
  if (stage === "published") return "PUBLISHED";
  return "DRAFT";
}

function asPlatform(value: string): SeedSocial["platform"] {
  return (PLATFORMS.has(value) ? value : "INSTAGRAM") as SeedSocial["platform"];
}

function readPayload(raw: Prisma.JsonValue): SessionPayload {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const socials = Array.isArray(value.socials) ? (value.socials as SeedSocial[]) : [];
  const specialties = Array.isArray(value.specialties)
    ? value.specialties.filter((item): item is string => typeof item === "string")
    : [];
  const stage =
    value.stage === "claimed" || value.stage === "verified" || value.stage === "published" || value.stage === "draft"
      ? value.stage
      : "draft";
  return {
    displayName: typeof value.displayName === "string" ? value.displayName : "",
    title: typeof value.title === "string" ? value.title : "",
    bio: typeof value.bio === "string" ? value.bio : "",
    locationCity: typeof value.locationCity === "string" ? value.locationCity : "",
    locationState: typeof value.locationState === "string" ? value.locationState : "",
    locationCountry: typeof value.locationCountry === "string" ? value.locationCountry : "",
    addressLine1: typeof value.addressLine1 === "string" ? value.addressLine1 : "",
    addressLine2: typeof value.addressLine2 === "string" ? value.addressLine2 : "",
    postalCode: typeof value.postalCode === "string" ? value.postalCode : "",
    specialties,
    contentStyles: facetList(value.contentStyles),
    commercialModes: facetList(value.commercialModes),
    offer: "offer" in value ? storedProfileNote(value.offer) : undefined,
    offerDetails: "offerDetails" in value ? storedProfileNote(value.offerDetails) : undefined,
    need: "need" in value ? storedProfileNote(value.need) : undefined,
    needDetails: "needDetails" in value ? storedProfileNote(value.needDetails) : undefined,
    socials,
    image:
      typeof value.image === "string" && !value.image.includes("/demo/creators/")
        ? value.image
        : defaultAvatarForGender(
            normalizeProfileGender(typeof value.gender === "string" ? value.gender : "unspecified"),
          ),
    coverImage:
      typeof value.coverImage === "string" && !value.coverImage.includes("/demo/sofia/")
        ? value.coverImage
        : defaultBannerForSeed(typeof value.slug === "string" ? value.slug : "draft"),
    gender: normalizeProfileGender(typeof value.gender === "string" ? value.gender : "unspecified"),
    stage,
    attribution: typeof value.attribution === "string" ? value.attribution : "ORGANIC_SIGNUP",
    verifyCode: typeof value.verifyCode === "string" ? value.verifyCode : undefined,
    verifyExpiresAt: typeof value.verifyExpiresAt === "string" ? value.verifyExpiresAt : undefined,
    verifyAttempts: typeof value.verifyAttempts === "number" ? value.verifyAttempts : undefined,
    verificationDelivery:
      value.verificationDelivery === "email" ? "email" : value.verificationDelivery === "unsent" ? "unsent" : "demo",
    planTier: normalizePlanCode(typeof value.planTier === "string" ? value.planTier : "") ?? undefined,
  };
}

function notePayload(draft: ClaimDraft) {
  return {
    ...(draft.offer !== undefined ? { offer: draft.offer } : {}),
    ...(draft.offerDetails !== undefined ? { offerDetails: draft.offerDetails } : {}),
    ...(draft.need !== undefined ? { need: draft.need } : {}),
    ...(draft.needDetails !== undefined ? { needDetails: draft.needDetails } : {}),
  };
}

function sessionPayload(draft: ClaimDraft): SessionPayload {
  return {
    displayName: draft.displayName,
    title: draft.title,
    bio: draft.bio,
    locationCity: draft.locationCity,
    locationState: draft.locationState ?? "",
    locationCountry: draft.locationCountry,
    addressLine1: draft.addressLine1 ?? "",
    addressLine2: draft.addressLine2 ?? "",
    postalCode: draft.postalCode ?? "",
    specialties: draft.specialties,
    contentStyles: draft.contentStyles ?? [],
    commercialModes: draft.commercialModes ?? [],
    ...notePayload(draft),
    socials: draft.socials,
    image: draft.image,
    coverImage: draft.coverImage,
    gender: draft.gender,
    stage: draft.stage,
    attribution: draft.attribution,
    verifyCode: draft.verifyCode,
    verifyExpiresAt: draft.verifyExpiresAt,
    verifyAttempts: draft.verifyAttempts,
    verificationDelivery: draft.verificationDelivery ?? "unsent",
    planTier: draft.planTier,
  };
}

/** A claim code verifies the email only after SMTP accepted it. A stored demo code does not. */
export function claimEmailCanVerify(delivery: string | null | undefined): boolean {
  return delivery === "email";
}

/** Public audit/DTO payload — never includes email or verifyCode. */
export function publicClaimPayload(draft: ClaimDraft) {
  return {
    slug: draft.slug,
    displayName: draft.displayName,
    title: draft.title,
    bio: draft.bio,
    locationCity: draft.locationCity,
    locationState: draft.locationState ?? "",
    locationCountry: draft.locationCountry,
    specialties: draft.specialties,
    contentStyles: draft.contentStyles ?? [],
    commercialModes: draft.commercialModes ?? [],
    socials: draft.socials.map((social) => ({
      platform: social.platform,
      handle: social.handle,
      url: social.url,
      followers: social.followers,
    })),
    image: draft.image,
    coverImage: draft.coverImage,
    gender: draft.gender,
    stage: draft.stage,
    attribution: draft.attribution,
  };
}

export function draftFromSession(row: OnboardingSession): ClaimDraft {
  const payload = readPayload(row.payload);
  return {
    id: row.id,
    slug: row.draftSlug,
    stage: stageFromState(row.state),
    inputHandle: row.inputHandle,
    platform: asPlatform(row.platform),
    displayName: payload.displayName || row.ownerName || row.draftSlug,
    title: payload.title,
    bio: payload.bio,
    locationCity: payload.locationCity,
    locationState: payload.locationState ?? "",
    locationCountry: payload.locationCountry,
    addressLine1: payload.addressLine1 ?? "",
    addressLine2: payload.addressLine2 ?? "",
    postalCode: payload.postalCode ?? "",
    specialties: payload.specialties,
    contentStyles: payload.contentStyles,
    commercialModes: payload.commercialModes,
    offer: payload.offer,
    offerDetails: payload.offerDetails,
    need: payload.need,
    needDetails: payload.needDetails,
    socials: payload.socials,
    image:
      payload.image.includes("/demo/creators/")
        ? defaultAvatarForGender(payload.gender || "unspecified")
        : payload.image,
    coverImage:
      !payload.coverImage || payload.coverImage.includes("/demo/sofia/")
        ? defaultBannerForSeed(row.draftSlug)
        : payload.coverImage,
    gender: payload.gender || "unspecified",
    email: row.email ?? undefined,
    ownerName: row.ownerName ?? undefined,
    verifyCode: payload.verifyCode,
    verifyExpiresAt: payload.verifyExpiresAt,
    verifyAttempts: payload.verifyAttempts,
    verificationDelivery:
      row.verifyMethod === "EMAIL" || payload.verificationDelivery === "email"
        ? "email"
        : payload.verificationDelivery === "unsent" || row.verifyMethod === "UNSENT"
          ? "unsent"
          : "demo",
    verifiedAt: row.emailVerifiedAt?.toISOString(),
    publishedAt: row.publishedAt?.toISOString(),
    attribution: payload.attribution,
    firstTouchSource: row.firstTouchSource ?? "",
    firstTouchAt: row.firstTouchAt ? row.firstTouchAt.toISOString() : undefined,
    lastTouchSource: row.lastTouchSource ?? "",
    lastTouchAt: row.lastTouchAt ? row.lastTouchAt.toISOString() : undefined,
    planTier: payload.planTier,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function writeDraft(draft: ClaimDraft, userId?: string | null) {
  const verifyMethod = draft.verificationDelivery === "email" ? "EMAIL" : "UNSENT";
  await prisma.onboardingSession.upsert({
    where: { id: draft.id },
    create: {
      id: draft.id,
      state: stateFromStage(draft.stage),
      inputHandle: draft.inputHandle,
      platform: draft.platform,
      draftSlug: draft.slug,
      email: draft.email,
      ownerName: draft.ownerName,
      emailVerifiedAt: draft.verifiedAt ? new Date(draft.verifiedAt) : null,
      publishedAt: draft.publishedAt ? new Date(draft.publishedAt) : null,
      verifyMethod,
      firstTouchSource: draft.firstTouchSource ?? "",
      firstTouchAt: draft.firstTouchAt ? new Date(draft.firstTouchAt) : null,
      lastTouchSource: draft.lastTouchSource ?? "",
      lastTouchAt: draft.lastTouchAt ? new Date(draft.lastTouchAt) : null,
      payload: sessionPayload(draft) as Prisma.InputJsonValue,
      userId: userId ?? undefined,
    },
    update: {
      state: stateFromStage(draft.stage),
      inputHandle: draft.inputHandle,
      platform: draft.platform,
      draftSlug: draft.slug,
      email: draft.email,
      ownerName: draft.ownerName,
      emailVerifiedAt: draft.verifiedAt ? new Date(draft.verifiedAt) : null,
      publishedAt: draft.publishedAt ? new Date(draft.publishedAt) : null,
      verifyMethod,
      firstTouchSource: draft.firstTouchSource ?? "",
      firstTouchAt: draft.firstTouchAt ? new Date(draft.firstTouchAt) : null,
      lastTouchSource: draft.lastTouchSource ?? "",
      lastTouchAt: draft.lastTouchAt ? new Date(draft.lastTouchAt) : null,
      payload: sessionPayload(draft) as Prisma.InputJsonValue,
      ...(userId ? { userId } : {}),
    },
  });
}

async function slugTaken(slug: string, exceptId?: string) {
  const [session, creator, campaign] = await Promise.all([
    prisma.onboardingSession.findUnique({ where: { draftSlug: slug }, select: { id: true } }),
    prisma.creator.findUnique({ where: { slug }, select: { id: true } }),
    // Card campaign links share inflr.me/{name} with Card names.
    prisma.campaignLink.findUnique({ where: { code: slug }, select: { id: true } }),
  ]);
  if (session && session.id !== exceptId) return true;
  if (creator || campaign) return true;
  return false;
}

/** Build a private draft card from one social URL/handle — no signup required. */
export async function recordDraftTouch(draftId: string, source: string) {
  const stored = source.trim();
  if (!stored) return null;
  const draft = await getDraft(draftId);
  if (!draft) return null;
  const touch = applyTouch(
    {
      firstSource: draft.firstTouchSource ?? "",
      firstAt: draft.firstTouchAt ?? "",
      lastSource: draft.lastTouchSource ?? "",
      lastAt: draft.lastTouchAt ?? "",
    },
    stored,
    new Date().toISOString(),
  );
  const next: ClaimDraft = {
    ...draft,
    firstTouchSource: touch.firstSource,
    firstTouchAt: touch.firstAt || undefined,
    lastTouchSource: touch.lastSource,
    lastTouchAt: touch.lastAt || undefined,
  };
  await writeDraft(next);
  return next;
}

export async function createDraftFromHandle(
  input: string,
  attribution = "ORGANIC_SIGNUP",
  preferredPlatform?: string,
  touchSource?: string,
): Promise<ClaimDraft> {
  const fields = claimDraftProfile(input, preferredPlatform);
  if (!fields.ok) throw new Error(fields.error);
  const baseSlug = slugify(fields.handle) || `creator-${randomBytes(3).toString("hex")}`;
  let slug = baseSlug;
  let n = 2;
  while (await slugTaken(slug)) {
    slug = `${baseSlug}-${n++}`;
  }

  const now = new Date().toISOString();
  const socialImage = await resolveSocialAvatar(fields.platform, fields.handle);
  const gender: ProfileGender = "unspecified";
  const image = resolveDefaultAvatar({ socialImage, gender, seed: slug });
  const coverImage = resolveDefaultBanner({ seed: slug });

  const draft: ClaimDraft = {
    id: `draft_${randomBytes(6).toString("hex")}`,
    slug,
    stage: "draft",
    inputHandle: input.trim(),
    platform: fields.platform,
    displayName: fields.displayName,
    title: fields.title,
    bio: fields.bio,
    locationCity: fields.locationCity,
    locationState: fields.locationState,
    locationCountry: fields.locationCountry,
    specialties: fields.specialties,
    contentStyles: [],
    commercialModes: [],
    socials: [
      {
        platform: fields.platform,
        handle: `@${fields.handle}`,
        url: platformUrl(fields.platform, fields.handle),
        followers: 0,
      },
    ],
    image,
    coverImage,
    gender,
    attribution,
    createdAt: now,
    updatedAt: now,
  };
  const touch = applyTouch(
    { firstSource: "", firstAt: "", lastSource: "", lastAt: "" },
    touchSource ?? "",
    now,
  );
  draft.firstTouchSource = touch.firstSource;
  draft.firstTouchAt = touch.firstAt || undefined;
  draft.lastTouchSource = touch.lastSource;
  draft.lastTouchAt = touch.lastAt || undefined;

  await writeDraft(draft);
  return draft;
}

/** An invited profile stores the social platform already on that profile. */
export function enteredProfilePlatform(
  socials: readonly { platform?: string | null; handle?: string | null }[],
): { ok: true; platform: SeedSocial["platform"]; handle: string } | { ok: false; error: string } {
  for (const social of socials) {
    const platform = (social.platform ?? "").trim();
    if (!PLATFORMS.has(platform)) continue;
    return {
      ok: true,
      platform: platform as SeedSocial["platform"],
      handle: (social.handle ?? "").trim(),
    };
  }
  return { ok: false, error: "This profile has no social platform." };
}

/** Social rows already stored on a creator. An unknown platform is left off. */
export function storedAccountSocials(
  rows: readonly { platform?: string | null; handle?: string | null; url?: string | null; followers?: number | null }[],
): SeedSocial[] {
  const socials: SeedSocial[] = [];
  for (const row of rows) {
    const chosen = enteredProfilePlatform([row]);
    if (!chosen.ok) continue;
    socials.push({
      platform: chosen.platform,
      handle: row.handle ?? "",
      url: row.url ?? "",
      followers: row.followers ?? 0,
    });
  }
  return socials;
}

/** Private draft of an existing directory profile. Reuses a draft already started for that slug. */
export async function createDraftFromProfile(
  creator: SeedCreator,
  attribution = "ADMIN_INVITE",
): Promise<ClaimDraft> {
  const existing = await prisma.onboardingSession.findUnique({ where: { draftSlug: creator.slug } });
  if (existing) return draftFromSession(existing);

  const chosen = enteredProfilePlatform(creator.socials);
  if (!chosen.ok) throw new Error(chosen.error);
  const now = new Date().toISOString();
  const draft: ClaimDraft = {
    id: `draft_${randomBytes(6).toString("hex")}`,
    slug: creator.slug,
    stage: "draft",
    inputHandle: chosen.handle || creator.slug,
    platform: chosen.platform,
    displayName: creator.displayName,
    title: creator.title,
    bio: creator.bio,
    locationCity: creator.locationCity,
    locationState: creator.locationState ?? "",
    locationCountry: creator.locationCountry,
    specialties: [...creator.specialties],
    contentStyles: [...(creator.contentStyles ?? [])],
    commercialModes: [...(creator.commercialModes ?? [])],
    offer: creator.offer ?? "",
    offerDetails: creator.offerDetails ?? "",
    need: creator.need ?? "",
    needDetails: creator.needDetails ?? "",
    socials: creator.socials.map((item) => ({ ...item })),
    image: resolveDefaultAvatar({
      socialImage: creator.image,
      gender: creator.gender,
      seed: creator.slug,
    }),
    coverImage: resolveDefaultBanner({
      seed: creator.slug,
      coverImage: creator.coverImage,
    }),
    gender: normalizeProfileGender(creator.gender),
    planTier: creator.planTier,
    attribution,
    createdAt: now,
    updatedAt: now,
  };
  await writeDraft(draft);
  return draft;
}

export async function getDraft(id: string) {
  const row = await prisma.onboardingSession.findUnique({ where: { id } });
  return row ? draftFromSession(row) : null;
}

export async function getDraftBySlug(slug: string) {
  const row = await prisma.onboardingSession.findUnique({ where: { draftSlug: slug } });
  return row ? draftFromSession(row) : null;
}

/**
 * Published claims live on Creator rows after persistPublishedClaim.
 * Directory reads Postgres; this stays empty so Discover does not double-count JSON leftovers.
 */
export async function listPublishedClaimCreators(): Promise<SeedCreator[]> {
  return [];
}

export async function getPublishedCreatorBySlug(slug: string): Promise<SeedCreator | null> {
  const draft = await getDraftBySlug(slug);
  if (!draft || draft.stage !== "published") return null;
  return draftToSeedCreator(draft);
}

export function draftToSeedCreator(draft: ClaimDraft): SeedCreator {
  const image = normalizeBrandAvatar(draft.image, draft.gender);
  const coverImage = resolveDisplayBanner({ seed: draft.slug, coverImage: draft.coverImage });
  // Temporary claim cards: when still on a brand default avatar, prefer the lifestyle
  // cover so the hero matches the Influrios branded preview imagery.
  const hero =
    draft.stage !== "published" &&
    (image === defaultAvatarForGender(draft.gender) || image.endsWith("/generic.png") || image.endsWith("/generic.svg"))
      ? coverImage
      : image;

  return {
    slug: draft.slug,
    displayName: draft.displayName,
    title: draft.title,
    bio: draft.bio,
    locationCity: draft.locationCity,
    locationState: draft.locationState ?? "",
    locationCountry: draft.locationCountry,
    languages: [],
    avatarColor: "#633CFF",
    image: hero,
    coverImage,
    gender: draft.gender,
    badge: draft.stage === "published" ? planLabel(storedCreatorPlan(draft.planTier)) : "Draft preview",
    statusLabel: draft.stage === "published" ? "Open to partnerships" : "Draft — not public yet",
    planTier: storedCreatorPlan(draft.planTier),
    specialties: draft.specialties,
    contentStyles: draft.contentStyles ?? [],
    commercialModes: draft.commercialModes ?? [],
    offer: draft.offer ?? "",
    offerDetails: draft.offerDetails ?? "",
    offers: draft.offer?.trim()
      ? [{ summary: draft.offer.trim(), details: (draft.offerDetails ?? "").trim() }]
      : [],
    need: draft.need ?? "",
    needDetails: draft.needDetails ?? "",
    needs: draft.need?.trim() ? [{ summary: draft.need.trim(), details: (draft.needDetails ?? "").trim() }] : [],
    socials: draft.socials,
    openToCollab: true,
    verified: false,
    stats: {
      engagementRate: "",
      engagementDelta: "",
      totalReach: "",
      reachDelta: "",
      avgViews: "",
      viewsDelta: "",
      collaborations: "",
      collabDelta: "",
    },
  };
}

export async function claimDraft(input: {
  draftId: string;
  email: string;
  name: string;
  gender?: string;
  title?: string;
}): Promise<ClaimDraft> {
  // Only the visitor who made the draft (signed draft cookie) or its account may claim it.
  // Knowing the draft id from a link is not enough.
  await assertCanMutateDraft(input.draftId);
  const draft = await getDraft(input.draftId);
  if (!draft) throw new Error("Draft not found");
  const claimed = advanceClaimStage(draft.stage, "claim");
  if (!claimed.ok) throw new Error(claimed.error);

  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!email.includes("@") || !name) throw new Error("Name and valid email required");

  const nextGender = normalizeProfileGender(input.gender ?? draft.gender);
  draft.email = email;
  draft.ownerName = name;
  draft.displayName = name;
  const title = input.title?.trim();
  if (title) draft.title = title;
  draft.gender = nextGender;
  // When gender becomes known and avatar is still a brand default, swap to the matching set.
  draft.image = resolveDefaultAvatar({
    socialImage: draft.image,
    gender: nextGender,
    seed: draft.slug,
  });
  draft.coverImage = resolveDefaultBanner({ seed: draft.slug, coverImage: draft.coverImage });
  draft.stage = claimed.stage;
  draft.updatedAt = new Date().toISOString();

  await writeDraft(draft);
  const { recordClaim } = await import("@/lib/claim-persist");
  await recordClaim(draft);
  await mailClaimCode(draft);

  await noteInvitation(draft.id, "claimed");
  return draft;
}

/**
 * Mail a new claim code for the draft's email. Only its HMAC is stored, with a 30-minute expiry and a fresh
 * wrong-entry count; any earlier code stops working. Send limits per email and visitor are applied by the
 * caller (claim-send lockout scope), which knows the visitor's address.
 */
async function mailClaimCode(draft: ClaimDraft) {
  const { mailReady } = await import("@/lib/mail");
  const canMail = Boolean(draft.email) && (await mailReady());
  const code = canMail ? newVerifyCode() : null;
  draft.verifyCode = code ? hashVerifyCode("claim-verify", draft.id, code) : undefined;
  draft.verifyExpiresAt = code ? new Date(Date.now() + VERIFY_CODE_TTL_MS).toISOString() : undefined;
  draft.verifyAttempts = code ? 0 : undefined;
  draft.verificationDelivery = code ? "email" : "unsent";
  draft.updatedAt = new Date().toISOString();
  await writeDraft(draft);
  if (!code || !draft.email) return;
  const { enqueueClaimVerificationEmail } = await import("@/lib/jobs");
  const queued = await enqueueClaimVerificationEmail(draft.email, code);
  if (!queued.queued) {
    draft.verifyCode = undefined;
    draft.verifyExpiresAt = undefined;
    draft.verifyAttempts = undefined;
    draft.verificationDelivery = "unsent";
    draft.updatedAt = new Date().toISOString();
    await writeDraft(draft);
  }
}

/** Send a new code to the email already on a claimed draft. Only the draft's own visitor or account may ask. */
export async function resendClaimCode(draftId: string): Promise<ClaimDraft> {
  await assertCanMutateDraft(draftId);
  const draft = await getDraft(draftId);
  if (!draft || draft.stage !== "claimed" || !draft.email) throw new Error("There is no code to resend for this claim.");
  await mailClaimCode(draft);
  return draft;
}

export async function verifyDraft(draftId: string, code: string): Promise<ClaimDraft> {
  const draft = await getDraft(draftId);
  if (!draft) throw new Error("Draft not found");
  const verified = advanceClaimStage(draft.stage, "verify");
  if (!verified.ok) throw new Error(verified.error);
  if (!claimEmailCanVerify(draft.verificationDelivery) || !draft.verifyCode || !draft.email) {
    const { recordVerificationAttempt } = await import("@/lib/claim-persist");
    await recordVerificationAttempt({
      draft,
      channel: "EMAIL",
      success: false,
      detail: "email was not sent",
    });
    throw new Error("SMTP is not configured. Nothing was verified.");
  }
  const state = storedCodeState({ stored: draft.verifyCode, expiresAt: draft.verifyExpiresAt, attempts: draft.verifyAttempts });
  if (state === "expired" || state === "missing") throw new Error("That code has expired. Send a new code.");
  if (state === "attempts") throw new Error("Too many wrong codes. Send a new code.");
  if (!verifyCodeMatches(draft.verifyCode, { purpose: "claim-verify", subjectId: draft.id, code })) {
    draft.verifyAttempts = (draft.verifyAttempts ?? 0) + 1;
    // The last allowed wrong entry ends the code.
    if (draft.verifyAttempts >= VERIFY_CODE_MAX_ATTEMPTS) draft.verifyCode = undefined;
    draft.updatedAt = new Date().toISOString();
    await writeDraft(draft);
    const { recordVerificationAttempt } = await import("@/lib/claim-persist");
    await recordVerificationAttempt({
      draft,
      channel: "EMAIL",
      success: false,
      detail: "invalid verification code",
    });
    throw new Error(draft.verifyCode ? "Invalid verification code" : "Too many wrong codes. Send a new code.");
  }
  draft.verifyCode = undefined;
  draft.verifyExpiresAt = undefined;
  draft.verifyAttempts = undefined;
  draft.stage = verified.stage;
  draft.verifiedAt = new Date().toISOString();
  draft.updatedAt = draft.verifiedAt;
  await writeDraft(draft);
  const { recordVerificationAttempt } = await import("@/lib/claim-persist");
  await recordVerificationAttempt({
    draft,
    channel: "EMAIL",
    success: true,
    detail: "email code accepted; social account remains unverified",
  });
  // Email verify creates the member account immediately — publish is no longer required to "exist".
  if (draft.email) {
    const { ensureAccountFromClaimDraft } = await import("@/lib/accounts");
    await ensureAccountFromClaimDraft({
      draftId: draft.id,
      email: draft.email,
      name: draft.ownerName ?? draft.displayName,
      verifiedAt: draft.verifiedAt,
    });
  }
  return draft;
}

/**
 * The signed-in account already verified this email, so the claim needs no second code. Only when the
 * claim's email is that account's email; anything else still verifies by code.
 */
export async function verifyDraftForVerifiedAccount(draftId: string, account: { email: string; emailVerifiedAt: Date | null }) {
  const draft = await getDraft(draftId);
  if (!draft || !account.emailVerifiedAt) return null;
  if (!draft.email || draft.email.trim().toLowerCase() !== account.email.trim().toLowerCase()) return null;
  const verified = advanceClaimStage(draft.stage, "verify");
  if (!verified.ok) return null;
  draft.stage = verified.stage;
  draft.verifiedAt = new Date().toISOString();
  draft.updatedAt = draft.verifiedAt;
  await writeDraft(draft);
  const { recordVerificationAttempt } = await import("@/lib/claim-persist");
  await recordVerificationAttempt({ draft, channel: "EMAIL", success: true, detail: "signed-in account already verified this email" });
  const { ensureAccountFromClaimDraft } = await import("@/lib/accounts");
  await ensureAccountFromClaimDraft({ draftId: draft.id, email: draft.email, name: draft.ownerName ?? draft.displayName, verifiedAt: draft.verifiedAt });
  return draft;
}

async function signedDraftIdFromCookie(): Promise<string | null> {
  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  const expected = sign(body);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { draftId?: string; exp?: number };
    if (!parsed.draftId || typeof parsed.exp !== "number" || parsed.exp < Date.now()) return null;
    return parsed.draftId;
  } catch {
    return null;
  }
}

/** True when the current session may see this private draft. Knowledge of the id is not enough. */
export async function canReadPrivateDraft(draftId: string): Promise<boolean> {
  try {
    await assertCanMutateDraft(draftId);
    return true;
  } catch {
    return false;
  }
}

/** Published profiles require the owning account. Pre-account drafts require the signed session cookie. */
export async function assertCanMutateDraft(draftId: string): Promise<void> {
  const id = draftId.trim();
  if (!id) throw new Error("Draft not found.");
  const { getAccountSession } = await import("@/lib/accounts");
  const account = await getAccountSession().catch(() => null);
  if (id.startsWith("creator_")) {
    if (!account) throw new Error("Sign in to edit this profile.");
    const creator = await prisma.creator.findFirst({
      where: { id: id.slice("creator_".length), userId: account.id },
      select: { id: true },
    });
    if (!creator) throw new Error("You cannot edit this profile.");
    return;
  }
  const draft = await getDraft(id);
  if (!draft) throw new Error("Draft not found.");
  if (account) {
    const owned = await draftFromAccountUser(account.id);
    if (owned && (owned.id === draft.id || owned.slug === draft.slug)) return;
    const creator = await prisma.creator.findFirst({
      where: { userId: account.id, slug: draft.slug },
      select: { id: true },
    });
    if (creator) return;
    const session = await prisma.onboardingSession.findUnique({ where: { id }, select: { userId: true } });
    if (session?.userId === account.id) return;
    throw new Error("You cannot edit this profile.");
  }
  if ((await signedDraftIdFromCookie()) === id) return;
  throw new Error("Sign in to edit this profile.");
}

export async function publishDraft(draftId: string): Promise<ClaimDraft> {
  await assertCanMutateDraft(draftId);
  const draft = await getDraft(draftId);
  if (!draft) throw new Error("Draft not found");
  const published = advanceClaimStage(draft.stage, "publish");
  if (!published.ok) throw new Error(published.error);
  const blockers = claimPublishBlockers(draft);
  if (blockers.length > 0) throw new Error(blockers[0]);
  draft.stage = published.stage;
  draft.publishedAt = new Date().toISOString();
  draft.updatedAt = draft.publishedAt;
  await writeDraft(draft);

  const { persistPublishedClaim } = await import("@/lib/claim-persist");
  await persistPublishedClaim(draft);
  const { invalidateDirectoryCache } = await import("@/lib/directory");
  invalidateDirectoryCache();
  await noteInvitation(draft.id, "published");
  return draft;
}

export async function addDraftSocial(draftId: string, social: SeedSocial): Promise<ClaimDraft> {
  await assertCanMutateDraft(draftId);
  const draft = await getDraft(draftId);
  if (!draft) throw new Error("Draft not found");
  const plan = storedCreatorPlan(draft.planTier);
  const limits = await entitlementsForCreatorSlug(draft.slug, plan);
  const decision = secondSocialDecision(draft.socials.length, limits, plan, await creatorPlanLadder());
  if (!decision.ok) {
    const upgrade = decision.upgradePlanLabel ? ` Upgrade to ${decision.upgradePlanLabel}.` : "";
    throw new Error(
      await wordingText("card.social.full", { limit: decision.limit, upgrade }),
    );
  }
  draft.socials.push(social);
  draft.updatedAt = new Date().toISOString();
  await writeDraft(draft);
  return draft;
}

async function heldCountryReview(
  draft: ClaimDraft,
  patch: { locationCountry?: string },
): Promise<string | null> {
  if (patch.locationCountry === undefined) return null;
  const creator = await prisma.creator.findUnique({
    where: { slug: draft.slug },
    select: { id: true, userId: true, identityVerified: true, locationCountry: true },
  });
  let verified = creator?.identityVerified === "VERIFIED";
  if (creator && !verified) {
    const { resolveCreatorIdentityVerified } = await import("@/lib/kyc-document");
    verified = await resolveCreatorIdentityVerified({
      creatorId: creator.id,
      creatorSlug: draft.slug,
      identityVerified: creator.identityVerified,
    }).catch(() => false);
  }
  const { countryChangeOutcome, recordCountryChangeRequest } = await import("@/lib/country-review");
  const current = (creator?.locationCountry || draft.locationCountry || "").trim();
  const outcome = countryChangeOutcome({
    identityVerified: Boolean(verified),
    currentCountry: current,
    requestedCountry: patch.locationCountry,
  });
  if (outcome.kind === "review" && creator) {
    await recordCountryChangeRequest({
      creatorId: creator.id,
      actor: creator.userId || draft.slug,
      currentCountry: current,
      requestedCountry: outcome.requestedCountry,
    });
  }
  if (outcome.kind !== "apply") {
    delete patch.locationCountry;
    return outcome.kind === "review" ? outcome.requestedCountry : null;
  }
  return null;
}

export async function updateDraftProfile(
  draftId: string,
  patch: Partial<
    Pick<
      ClaimDraft,
      | "displayName"
      | "title"
      | "bio"
      | "locationCity"
      | "locationState"
      | "locationCountry"
      | "addressLine1"
      | "addressLine2"
      | "postalCode"
      | "specialties"
      | "contentStyles"
      | "commercialModes"
      | "offer"
      | "offerDetails"
      | "need"
      | "needDetails"
      | "image"
      | "coverImage"
      |       "gender"
    >
  >,
): Promise<ClaimDraft & { countryReview: string | null }> {
  await assertCanMutateDraft(draftId);
  // Countries are stored as the catalog name from the shared list; typed text is refused, so the
  // KYC method, payout route and tax all read the same country.
  if (typeof patch.locationCountry === "string" && patch.locationCountry.trim()) {
    const { resolveCountry } = await import("@/lib/countries");
    const country = resolveCountry(patch.locationCountry);
    if (!country) throw new Error("Choose your country from the list.");
    patch = { ...patch, locationCountry: country.name };
  }
  if (draftId.startsWith("creator_")) {
    const creator = await prisma.creator.findUnique({
      where: { id: draftId.slice("creator_".length) },
      include: { specialties: { include: { specialty: true } } },
    });
    if (!creator?.userId) throw new Error("Draft not found");
    const owned = await draftFromAccountUser(creator.userId);
    if (!owned) throw new Error("Draft not found");
    const countryReview = await heldCountryReview(owned, patch);
    Object.assign(owned, patch);
    if (patch.gender) owned.gender = normalizeProfileGender(patch.gender);
    await syncPublishedCreatorProfile(owned);
    return Object.assign(owned, { countryReview });
  }
  const draft = await getDraft(draftId);
  if (!draft) throw new Error("Draft not found");
  const countryReview = await heldCountryReview(draft, patch);
  if (patch.specialties) {
    const plan = storedCreatorPlan(draft.planTier);
    const limits = await entitlementsForCreatorSlug(draft.slug, plan);
    const decision = decideCount(limits, "specialtiesMax", patch.specialties.length, plan, await creatorPlanLadder());
    if (!decision.ok) {
      const upgrade = decision.upgradePlanLabel ? ` Upgrade to ${decision.upgradePlanLabel}.` : "";
      throw new Error(
        await wordingText("card.specialties.full", { limit: decision.limit, upgrade }),
      );
    }
  }
  const previousGender = draft.gender;
  Object.assign(draft, patch);
  if (patch.gender) {
    draft.gender = normalizeProfileGender(patch.gender);
    // Auto-refresh default avatar when gender changes and the photo is still a brand default.
    if (draft.gender !== previousGender) {
      draft.image = resolveDefaultAvatar({
        socialImage: patch.image ?? draft.image,
        gender: draft.gender,
        seed: draft.slug,
      });
      draft.coverImage = resolveDisplayBanner({
        seed: draft.slug,
        coverImage: patch.coverImage ?? draft.coverImage,
      });
    }
  }
  draft.updatedAt = new Date().toISOString();
  await writeDraft(draft);

  if (draft.stage === "published") {
    await syncPublishedCreatorProfile(draft);
  }
  return Object.assign(draft, { countryReview });
}

async function syncPublishedCreatorProfile(draft: ClaimDraft) {
  const creator = await prisma.creator.findUnique({ where: { slug: draft.slug } });
  if (!creator) return;
  await prisma.creator.update({
    where: { id: creator.id },
    data: {
      displayName: draft.displayName,
      title: draft.title,
      bio: draft.bio,
      locationCity: draft.locationCity,
      locationState: draft.locationState ?? "",
      locationCountry: draft.locationCountry,
      addressLine1: draft.addressLine1?.trim() || null,
      addressLine2: draft.addressLine2?.trim() || null,
      postalCode: draft.postalCode?.trim() || null,
      avatarUrl: draft.image,
      coverUrl: draft.coverImage,
      gender: draft.gender,
    },
  });
  if (draft.specialties) {
    await prisma.creatorSpecialty.deleteMany({ where: { creatorId: creator.id } });
    for (const [index, slug] of draft.specialties.entries()) {
      const specialty = await prisma.specialty.findUnique({ where: { slug } });
      if (!specialty) continue;
      await prisma.creatorSpecialty.create({
        data: {
          creatorId: creator.id,
          specialtyId: specialty.id,
          isPrimary: index === 0,
          source: "CREATOR_CLAIMED",
        },
      });
    }
  }
  const { replaceCreatorDiscoveryFacets } = await import("@/lib/discovery-facets");
  await replaceCreatorDiscoveryFacets(creator.id, {
    contentStyles: draft.contentStyles ?? [],
    commercialModes: draft.commercialModes ?? [],
  });
  const { offerNeedPatch, replaceCreatorOfferAndNeed } = await import("@/lib/profile-notes");
  await replaceCreatorOfferAndNeed(creator.id, offerNeedPatch(draft));
  const { invalidateDirectoryCache } = await import("@/lib/directory");
  invalidateDirectoryCache();
  const { syncCreatorSearch } = await import("@/lib/creator-search");
  await syncCreatorSearch(draft.slug);
  // Saved Apple/Google Wallet passes pick up the new name, photo and details (does not block the save).
  void import("@/lib/wallet").then((mod) => mod.refreshWalletPasses(draft.slug)).catch(() => undefined);
}

export function completenessFor(draft: ClaimDraft): {
  score: number;
  items: CompletenessItem[];
} {
  return evaluateCompletion(draft);
}

async function noteInvitation(draftId: string, status: "claimed" | "published") {
  try {
    const { advanceInvitationForDraft } = await import("@/lib/invitations");
    await advanceInvitationForDraft(draftId, status);
  } catch (error) {
    console.error("invitation advance skipped", error);
  }
}

export function creatorSessionToken(draftId: string, exp = Date.now() + SESSION_DAYS * 86400000): string {
  const body = Buffer.from(JSON.stringify({ draftId, exp }), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

export async function setCreatorSession(draftId: string) {
  const token = creatorSessionToken(draftId);
  const jar = await cookies();
  const { headers } = await import("next/headers");
  const { cookieIsSecure } = await import("@/lib/admin-auth");
  const proto = (await headers()).get("x-forwarded-proto");
  jar.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: cookieIsSecure(proto),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function clearCreatorSession() {
  const jar = await cookies();
  jar.set(COOKIE_NAME, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
}

async function draftFromAccountUser(userId: string): Promise<ClaimDraft | null> {
  const open = await prisma.onboardingSession.findFirst({
    where: { userId },
    orderBy: { updatedAt: "desc" },
  });
  if (open) return draftFromSession(open);

  const creator = await prisma.creator.findFirst({
    where: { userId },
    include: {
      specialties: { include: { specialty: true } },
      socialAccounts: true,
      discoveryFacets: { include: { facet: true } },
      collabOffers: { orderBy: { createdAt: "asc" } },
      collabNeeds: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!creator) return null;

  const session = await prisma.onboardingSession.findUnique({ where: { draftSlug: creator.slug } });
  if (session) return draftFromSession(session);

  // Published creator without a surviving session row — synthesize a published draft for the dashboard.
  // Socials are optional here: My Profile must still open before networks are connected.
  const chosen = enteredProfilePlatform(creator.socialAccounts);
  const platform = chosen.ok ? chosen.platform : ("INSTAGRAM" as SeedSocial["platform"]);
  const handle = chosen.ok ? chosen.handle || creator.slug : creator.slug;
  const now = new Date().toISOString();
  return {
    id: `creator_${creator.id}`,
    slug: creator.slug,
    stage: "published",
    inputHandle: handle,
    platform,
    displayName: creator.displayName,
    title: creator.title ?? "",
    bio: creator.bio ?? "",
    locationCity: creator.locationCity ?? "",
    locationState: creator.locationState ?? "",
    locationCountry: creator.locationCountry ?? "",
    addressLine1: creator.addressLine1 ?? "",
    addressLine2: creator.addressLine2 ?? "",
    postalCode: creator.postalCode ?? "",
    specialties: creator.specialties.map((row) => row.specialty.slug),
    contentStyles: creator.discoveryFacets
      .filter((link) => link.facet.kind === "content_style" && link.facet.active)
      .map((link) => link.facet.slug),
    commercialModes: creator.discoveryFacets
      .filter((link) => link.facet.kind === "commercial_mode" && link.facet.active)
      .map((link) => link.facet.slug),
    offer: creator.collabOffers[0]?.summary ?? "",
    offerDetails: creator.collabOffers[0]?.details ?? "",
    need: creator.collabNeeds[0]?.summary ?? "",
    needDetails: creator.collabNeeds[0]?.details ?? "",
    socials: storedAccountSocials(creator.socialAccounts),
    image: resolveDefaultAvatar({
      socialImage: creator.avatarUrl,
      gender: normalizeProfileGender(creator.gender),
      seed: creator.slug,
    }),
    coverImage: resolveDefaultBanner({
      seed: creator.slug,
      coverImage: creator.coverUrl,
    }),
    gender: normalizeProfileGender(creator.gender),
    email: undefined,
    ownerName: creator.displayName,
    publishedAt: creator.updatedAt.toISOString(),
    attribution: "PROFILE_CLAIM",
    planTier: normalizePlanCode(creator.planTier) ?? "STARTER",
    createdAt: creator.createdAt.toISOString(),
    updatedAt: now,
  };
}

async function withStoredOfferAndNeed(draft: ClaimDraft): Promise<ClaimDraft> {
  if (
    draft.offer !== undefined &&
    draft.offerDetails !== undefined &&
    draft.need !== undefined &&
    draft.needDetails !== undefined
  ) {
    return draft;
  }
  const creator = await prisma.creator.findUnique({
    where: { slug: draft.slug },
    include: {
      collabOffers: { orderBy: { createdAt: "asc" } },
      collabNeeds: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!creator) return draft;
  const offer = creator.collabOffers[0];
  const need = creator.collabNeeds[0];
  return {
    ...draft,
    offer: draft.offer !== undefined ? draft.offer : (offer?.summary ?? ""),
    offerDetails: draft.offerDetails !== undefined ? draft.offerDetails : (offer?.details ?? ""),
    need: draft.need !== undefined ? draft.need : (need?.summary ?? ""),
    needDetails: draft.needDetails !== undefined ? draft.needDetails : (need?.details ?? ""),
  };
}

export async function getCreatorSessionDraft(): Promise<ClaimDraft | null> {
  try {
    const { getAccountSession } = await import("@/lib/accounts");
    const account = await getAccountSession();
    if (account) {
      const cookieId = await signedDraftIdFromCookie();
      if (cookieId) {
        const cookieSession = await prisma.onboardingSession.findUnique({
          where: { id: cookieId },
          select: { userId: true },
        });
        if (claimDraftAttachment(cookieSession?.userId, account.id) === "reject") {
          await clearCreatorSession();
        }
      }
      const fromAccount = await draftFromAccountUser(account.id);
      return fromAccount ? withStoredOfferAndNeed(fromAccount) : null;
    }
  } catch {
    /* account module unavailable in some scripts */
  }

  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  const expected = sign(body);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      draftId: string;
      exp: number;
    };
    if (parsed.exp < Date.now()) return null;
    const draft = await getDraft(parsed.draftId);
    return draft ? withStoredOfferAndNeed(draft) : null;
  } catch {
    return null;
  }
}

/**
 * A preview cookie may be saved onto the account that just signed in.
 * A draft already owned by someone else is never transferred by logging in.
 */
export function claimDraftAttachment(
  draftUserId: string | null | undefined,
  accountUserId: string,
): "attach" | "keep" | "reject" {
  if (!draftUserId) return "attach";
  if (draftUserId === accountUserId) return "keep";
  return "reject";
}

/** Link an unowned preview cookie to the account that just signed in. Never takes another member's draft. */
export async function attachClaimToUser(userId: string) {
  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (!raw) {
    const latest = await prisma.onboardingSession.findFirst({
      where: { userId },
      orderBy: { updatedAt: "desc" },
    });
    if (latest) await setCreatorSession(latest.id);
    return;
  }
  const [body, sig] = raw.split(".");
  if (!body || !sig) return;
  const expected = sign(body);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return;
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      draftId: string;
      exp: number;
    };
    if (parsed.exp < Date.now()) return;
    const session = await prisma.onboardingSession.findUnique({
      where: { id: parsed.draftId },
      select: { userId: true },
    });
    if (!session) {
      await clearCreatorSession();
      return;
    }
    const attachment = claimDraftAttachment(session.userId, userId);
    if (attachment === "reject") {
      await clearCreatorSession();
      const latest = await prisma.onboardingSession.findFirst({
        where: { userId },
        orderBy: { updatedAt: "desc" },
      });
      if (latest) await setCreatorSession(latest.id);
      return;
    }
    if (attachment === "attach") {
      await prisma.onboardingSession.update({
        where: { id: parsed.draftId },
        data: { userId },
      });
    }
    await setCreatorSession(parsed.draftId);
  } catch {
    /* draft may already be linked or missing */
  }
}

export const CREATOR_COOKIE = COOKIE_NAME;
