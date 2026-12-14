import { decideCount, PLAN_ENTITLEMENTS, type EntitlementLimits, type PlanLadderStep } from "@/lib/entitlements";

export type OnboardingStage = "draft" | "claimed" | "verified" | "published";

/** Brief bios are allowed; this is the minimum accepted length (characters, not words). */
export const BIO_MIN_CHARS = 24;

/** Claim funnel. Publish stays published. A draft cannot skip claim or verification. */
export function advanceClaimStage(
  current: OnboardingStage,
  action: "claim" | "verify" | "publish",
): { ok: true; stage: OnboardingStage } | { ok: false; error: string } {
  if (action === "claim") {
    if (current === "published") return { ok: false, error: "Already published" };
    return { ok: true, stage: "claimed" };
  }
  if (action === "verify") {
    if (current === "draft") return { ok: false, error: "Claim the card before verifying" };
    return { ok: true, stage: "verified" };
  }
  if (current !== "verified" && current !== "published") {
    return { ok: false, error: "Verify your email before publishing. A social channel is verified separately." };
  }
  return { ok: true, stage: "published" };
}

export type CompletionRule = {
  key: string;
  label: string;
  hint: string;
  weight: number;
};

export type CompletionSubject = {
  stage: OnboardingStage;
  bio: string;
  locationCity: string;
  locationCountry: string;
  specialties: string[];
};

export const DEFAULT_COMPLETION_RULES: CompletionRule[] = [
  {
    key: "claimed",
    label: "Create your account",
    hint: "Sign up with email. This does not verify a social channel.",
    weight: 20,
  },
  {
    key: "email_verified",
    label: "Verify email",
    hint: "Enter the code from the verification email. Nothing is verified when SMTP is not configured.",
    weight: 25,
  },
  {
    key: "published",
    label: "Publish Starter card",
    hint: "Make the card live on Discover and at /c/{slug}",
    weight: 25,
  },
  {
    key: "bio",
    label: "Write a short bio",
    hint: `At least ${BIO_MIN_CHARS} characters about what you create`,
    weight: 10,
  },
  {
    key: "location",
    label: "Set real location",
    hint: "City and country help brands find you",
    weight: 10,
  },
  {
    key: "specialty",
    label: "Confirm specialty",
    hint: "Pick the niche you actually influence",
    weight: 10,
  },
];

/** Claim templates are not a creator bio, even after the word Draft is dropped. */
export function isPlaceholderBio(bio: string): boolean {
  const trimmed = bio.trim().toLowerCase();
  if (!trimmed) return true;
  return (
    trimmed.includes("draft influencer card") ||
    trimmed.includes("draft influencer profile") ||
    trimmed.includes("confirm specialties, bio, and location") ||
    trimmed.includes("nothing publishes until you say so")
  );
}

/** Null when the bio is long enough and not a draft placeholder. */
export function bioAcceptanceError(bio: string): string | null {
  const trimmed = bio.trim();
  if (isPlaceholderBio(trimmed)) {
    return `Add a bio of at least ${BIO_MIN_CHARS} characters describing what you create.`;
  }
  if (trimmed.length < BIO_MIN_CHARS) {
    return `Bio needs at least ${BIO_MIN_CHARS} characters (yours has ${trimmed.length}). A brief sentence is enough.`;
  }
  return null;
}

export function completionItemDone(rule: CompletionRule, subject: CompletionSubject): boolean {
  switch (rule.key) {
    case "claimed":
      return subject.stage !== "draft";
    case "email_verified":
    case "verified":
      return subject.stage === "verified" || subject.stage === "published";
    case "published":
      return subject.stage === "published";
    case "bio":
      return bioAcceptanceError(subject.bio) === null;
    case "location": {
      const city = subject.locationCity.trim();
      const country = subject.locationCountry.trim();
      return city.length > 0 && country.length > 0 && city !== "Your city" && country !== "Your country";
    }
    case "specialty":
      return subject.specialties.some((specialty) => specialty.trim().length > 0);
    default:
      return false;
  }
}

export function evaluateCompletion(subject: CompletionSubject, rules: CompletionRule[] = DEFAULT_COMPLETION_RULES) {
  const items = rules.map((rule) => ({
    id: rule.key,
    label: rule.label,
    hint: rule.hint,
    weight: rule.weight,
    done: completionItemDone(rule, subject),
  }));
  const total = items.reduce((sum, item) => sum + item.weight, 0) || 1;
  const earned = items.reduce((sum, item) => sum + (item.done ? item.weight : 0), 0);
  return { score: Math.round((earned / total) * 100), items };
}

/** Public directory objects must not carry private contact fields. */
export function toPublicProfile<T extends { email?: string }>(creator: T): Omit<T, "email"> {
  const rest = { ...creator };
  delete rest.email;
  return rest;
}

/**
 * Starter allows one social. A second add returns the feature key, limit, and upgrade plan.
 */
export function secondSocialDecision(
  currentSocials: number,
  limits: EntitlementLimits = PLAN_ENTITLEMENTS.STARTER,
  plan: string = "STARTER",
  ladder?: PlanLadderStep[],
) {
  return decideCount(limits, "socialLinksMax", currentSocials + 1, plan, ladder);
}
