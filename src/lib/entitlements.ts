/**
 * Launch-default entitlements. Admin overrides belong in EntitlementPlan.limitsJson.
 * UI and API must read effective entitlements — never hard-code plan name checks.
 */
export type PlanCode = "STARTER" | "PLUS" | "PRO";

export type EntitlementLimits = {
  specialtiesMax: number;
  socialLinksMax: number;
  portfolioMax: number;
  shortlink: boolean;
  shortlinkMax: number;
  customAlias: boolean;
  standardQr: boolean;
  dynamicQr: boolean;
  contactInquiry: "none" | "limited" | "full";
  collabCta: boolean;
  analytics: "views" | "standard" | "advanced";
  themes: "default" | "limited" | "full";
  platformBranding: "visible" | "reduced" | "minimal";
  mediaKit: boolean;
  leadTracking: boolean;
  proposalsMax: number;
  /** How many inflr.me/c/{code} links this plan may have. Independent of the profile short link. */
  campaignLinksMax: number;
  /** Mint an inflr.me/n/{token} URL the creator writes onto a physical tag. */
  nfc: boolean;
  /** Campaign Pages: public promotional pages. A missing row or a limit of 0 means no new pages. */
  campaignPages: boolean;
  /** Pages that may be in review, scheduled or live at once. */
  campaignPagesMax: number;
  /** AI copy drafts per calendar month. 0 means AI copy is off. */
  campaignPagesAiCopyMonthly: number;
  /** AI images per calendar month. 0 means AI images are off. */
  campaignPagesAiImageMonthly: number;
  /** Apple and Google Wallet pass of the Influencer Card. */
  walletPass: boolean;
  /** Suggested collaborations open at once (0 keeps the influencer out of suggestions). */
  pairingsMax: number;
  /** Paired collaborations (no business paying) set up or under way at once. */
  peerCollabsMax: number;
  /** Applications to business requests and openings per calendar month. */
  applicationsMonthly: number;
  /** Free featured-placement days each calendar month. 0 = none (the add-on can still be bought). */
  featuredDaysMonthly: number;
};

export const PLAN_ENTITLEMENTS: Record<PlanCode, EntitlementLimits> = {
  STARTER: {
    specialtiesMax: 1,
    socialLinksMax: 1,
    portfolioMax: 0,
    shortlink: false,
    shortlinkMax: 0,
    customAlias: false,
    standardQr: false,
    dynamicQr: false,
    contactInquiry: "limited",
    collabCta: false,
    analytics: "views",
    themes: "default",
    platformBranding: "visible",
    mediaKit: false,
    leadTracking: false,
    proposalsMax: 0,
    campaignLinksMax: 0,
    nfc: false,
    campaignPages: false,
    campaignPagesMax: 0,
    campaignPagesAiCopyMonthly: 0,
    campaignPagesAiImageMonthly: 0,
    walletPass: false,
    pairingsMax: 1,
    peerCollabsMax: 1,
    applicationsMonthly: 5,
    featuredDaysMonthly: 0,
  },
  PLUS: {
    specialtiesMax: 3,
    socialLinksMax: 4,
    portfolioMax: 6,
    shortlink: true,
    shortlinkMax: 1,
    customAlias: true,
    standardQr: true,
    dynamicQr: false,
    contactInquiry: "full",
    collabCta: true,
    analytics: "standard",
    themes: "limited",
    platformBranding: "reduced",
    mediaKit: false,
    leadTracking: false,
    proposalsMax: 8,
    campaignLinksMax: 0,
    nfc: true,
    campaignPages: false,
    campaignPagesMax: 0,
    campaignPagesAiCopyMonthly: 0,
    campaignPagesAiImageMonthly: 0,
    walletPass: true,
    pairingsMax: 3,
    peerCollabsMax: 3,
    applicationsMonthly: 30,
    featuredDaysMonthly: 0,
  },
  PRO: {
    specialtiesMax: 8,
    socialLinksMax: 8,
    portfolioMax: 24,
    shortlink: true,
    shortlinkMax: 5,
    customAlias: true,
    standardQr: true,
    dynamicQr: true,
    contactInquiry: "full",
    collabCta: true,
    analytics: "advanced",
    themes: "full",
    platformBranding: "minimal",
    mediaKit: true,
    leadTracking: true,
    proposalsMax: 30,
    campaignLinksMax: 0,
    nfc: true,
    campaignPages: false,
    campaignPagesMax: 0,
    campaignPagesAiCopyMonthly: 0,
    campaignPagesAiImageMonthly: 0,
    walletPass: true,
    pairingsMax: 5,
    peerCollabsMax: 10,
    applicationsMonthly: 100,
    featuredDaysMonthly: 0,
  },
};

/** Used when a plan code is not one of the launch creator plans. Feature rows fill this in. */
export const EMPTY_ENTITLEMENTS: EntitlementLimits = {
  specialtiesMax: 0,
  socialLinksMax: 0,
  portfolioMax: 0,
  shortlink: false,
  shortlinkMax: 0,
  customAlias: false,
  standardQr: false,
  dynamicQr: false,
  contactInquiry: "none",
  collabCta: false,
  analytics: "views",
  themes: "default",
  platformBranding: "visible",
  mediaKit: false,
  leadTracking: false,
  proposalsMax: 0,
  campaignLinksMax: 0,
  nfc: false,
  campaignPages: false,
  campaignPagesMax: 0,
  campaignPagesAiCopyMonthly: 0,
  campaignPagesAiImageMonthly: 0,
  // A plan saved before these rows existed keeps the Starter basics until the admin sets them.
  walletPass: false,
  pairingsMax: 1,
  peerCollabsMax: 1,
  applicationsMonthly: 5,
  featuredDaysMonthly: 0,
};

/** Launch-default fallback when the database catalog is empty or unreachable. */
export function getEntitlements(plan: PlanCode): EntitlementLimits {
  return PLAN_ENTITLEMENTS[plan];
}

export function isPlanCode(value: string): value is PlanCode {
  return value === "STARTER" || value === "PLUS" || value === "PRO";
}

/** Admin-created codes. Launch codes such as STARTER and BUSINESS_PRO also match. */
export function normalizePlanCode(input: string): string | null {
  const code = input.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(code)) return null;
  return code;
}

/** The plan stored on the creator. A blank value stays the starting Starter plan. */
export function storedCreatorPlan(value: string | null | undefined): string {
  return normalizePlanCode(value ?? "") ?? "STARTER";
}

const LAUNCH_PLAN_LABELS: Record<PlanCode, string> = {
  STARTER: "Starter",
  PLUS: "Plus",
  PRO: "Pro",
};

/** A label for the stored plan code. A blank code stays blank. */
export function planLabel(code: string): string {
  const stored = normalizePlanCode(code);
  if (!stored) return "";
  if (isPlanCode(stored)) return LAUNCH_PLAN_LABELS[stored];
  return stored
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
    .join(" ");
}

export const PLAN_LIMIT_MAX = 10_000;

export type FeatureValue = {
  featureKey: string;
  enabled?: boolean | null;
  limitInt?: number | null;
  valueText?: string | null;
};

const INT_FIELDS = {
  "card.specialties.max": "specialtiesMax",
  "card.social_links.max": "socialLinksMax",
  "card.portfolio_items.max": "portfolioMax",
  "card.shortlink.max": "shortlinkMax",
  "card.campaign_links.max": "campaignLinksMax",
  "collaboration.proposals.max": "proposalsMax",
  "card.campaign_pages.max": "campaignPagesMax",
  "card.campaign_pages.ai_copy.monthly": "campaignPagesAiCopyMonthly",
  "card.campaign_pages.ai_image.monthly": "campaignPagesAiImageMonthly",
  "collaboration.pairings.max": "pairingsMax",
  "collaboration.peer.max": "peerCollabsMax",
  "collaboration.applications.monthly": "applicationsMonthly",
  "card.featured_days.monthly": "featuredDaysMonthly",
} as const satisfies Record<string, keyof EntitlementLimits>;

const BOOL_FIELDS = {
  "card.shortlink.enabled": "shortlink",
  "card.custom_slug.enabled": "customAlias",
  "card.qr.enabled": "standardQr",
  "card.qr.dynamic": "dynamicQr",
  "card.nfc.enabled": "nfc",
  "card.collaboration.enabled": "collabCta",
  "card.media_kit.enabled": "mediaKit",
  "card.lead_tracking.enabled": "leadTracking",
  "card.campaign_pages.enabled": "campaignPages",
  "card.wallet_pass.enabled": "walletPass",
} as const satisfies Record<string, keyof EntitlementLimits>;

const TEXT_FIELDS = {
  "card.contact.level": "contactInquiry",
  "card.analytics.level": "analytics",
  "card.custom_theme.level": "themes",
  "card.platform_branding": "platformBranding",
} as const satisfies Record<string, keyof EntitlementLimits>;

const TEXT_ALLOWED: Record<keyof typeof TEXT_FIELDS, readonly string[]> = {
  "card.contact.level": ["none", "limited", "full"],
  "card.analytics.level": ["views", "standard", "advanced"],
  "card.custom_theme.level": ["default", "limited", "full"],
  "card.platform_branding": ["visible", "reduced", "minimal"],
};

/**
 * Rows kept in the catalog but not offered on any plan: the feature is not built yet (portfolio, lead tracking).
 * Saved values stay in the database and do nothing; the plan table, pricing pages and saves leave them out.
 */
export const UNOFFERED_FEATURE_KEYS = ["card.portfolio_items.max", "card.lead_tracking.enabled"] as const;

export const EDITABLE_FEATURE_KEYS = [
  "card.social_links.max",
  "card.specialties.max",
  "card.qr.enabled",
  "card.qr.dynamic",
  "card.shortlink.enabled",
  "card.shortlink.max",
  "card.campaign_links.max",
  "card.nfc.enabled",
  "card.custom_slug.enabled",
  "card.collaboration.enabled",
  "collaboration.proposals.max",
  "collaboration.applications.monthly",
  "collaboration.pairings.max",
  "collaboration.peer.max",
  "card.wallet_pass.enabled",
  "card.featured_days.monthly",
  "card.media_kit.enabled",
  "card.contact.level",
  "card.analytics.level",
  "card.custom_theme.level",
  "card.platform_branding",
  "card.campaign_pages.enabled",
  "card.campaign_pages.max",
  "card.campaign_pages.ai_copy.monthly",
  "card.campaign_pages.ai_image.monthly",
] as const;

export type EditableFeatureKey = (typeof EDITABLE_FEATURE_KEYS)[number];

export function isEditableFeatureKey(value: string): value is EditableFeatureKey {
  return (EDITABLE_FEATURE_KEYS as readonly string[]).includes(value);
}

/** The saved card.campaign_links.max row is the only count. A missing row allows none. */
export function campaignLinksMaxFromRows(rows: FeatureValue[]): number {
  let found: number | null = null;
  for (const row of rows) {
    if (row.featureKey !== "card.campaign_links.max") continue;
    if (typeof row.limitInt !== "number" || !Number.isFinite(row.limitInt)) continue;
    found = Math.max(0, Math.round(row.limitInt));
  }
  return found ?? 0;
}

export function limitsToFeatureRows(limits: EntitlementLimits): FeatureValue[] {
  const rows: FeatureValue[] = [];
  for (const [featureKey, field] of Object.entries(INT_FIELDS)) {
    rows.push({ featureKey, enabled: true, limitInt: limits[field] as number, valueText: null });
  }
  for (const [featureKey, field] of Object.entries(BOOL_FIELDS)) {
    rows.push({ featureKey, enabled: Boolean(limits[field]), limitInt: null, valueText: null });
  }
  for (const [featureKey, field] of Object.entries(TEXT_FIELDS)) {
    rows.push({ featureKey, enabled: true, limitInt: null, valueText: String(limits[field]) });
  }
  return rows;
}

/** Overlay stored feature rows onto a base limit set. Unknown or invalid values are ignored. */
export function applyFeatureRows(base: EntitlementLimits, rows: FeatureValue[]): EntitlementLimits {
  const next: EntitlementLimits = { ...base };
  for (const row of rows) {
    const intField = INT_FIELDS[row.featureKey as keyof typeof INT_FIELDS];
    if (intField && typeof row.limitInt === "number" && Number.isFinite(row.limitInt)) {
      next[intField] = Math.max(0, Math.round(row.limitInt));
      continue;
    }
    const boolField = BOOL_FIELDS[row.featureKey as keyof typeof BOOL_FIELDS];
    if (boolField && typeof row.enabled === "boolean") {
      (next[boolField] as boolean) = row.enabled;
      continue;
    }
    const textField = TEXT_FIELDS[row.featureKey as keyof typeof TEXT_FIELDS];
    if (textField && row.valueText && TEXT_ALLOWED[row.featureKey as keyof typeof TEXT_FIELDS].includes(row.valueText)) {
      (next[textField] as string) = row.valueText;
    }
  }
  return next;
}

const PLAN_ORDER: PlanCode[] = ["STARTER", "PLUS", "PRO"];

/** One public plan, cheapest first. Upgrade hints read the saved plans, not the launch values. */
export type PlanLadderStep = { code: string; label: string; limits: EntitlementLimits };

export const LAUNCH_PLAN_LADDER: PlanLadderStep[] = PLAN_ORDER.map((code) => ({
  code,
  label: LAUNCH_PLAN_LABELS[code],
  limits: PLAN_ENTITLEMENTS[code],
}));

/** The first plan above the current one whose limits pass the check. A plan off the ladder searches all of it. */
export function upgradeStep(
  ladder: PlanLadderStep[],
  current: string,
  fits: (limits: EntitlementLimits) => boolean,
): PlanLadderStep | null {
  const code = normalizePlanCode(current) ?? current;
  const start = ladder.findIndex((step) => step.code === code);
  for (let i = start + 1; i < ladder.length; i++) {
    if (fits(ladder[i].limits)) return ladder[i];
  }
  return null;
}

export type EntitlementDecision =
  | { ok: true }
  | {
      ok: false;
      feature: string;
      limit: number;
      upgradePlanCode: string | null;
      /** The plan's display name for messages. */
      upgradePlanLabel: string | null;
    };

export function decideCount(
  limits: EntitlementLimits,
  field: "specialtiesMax" | "socialLinksMax",
  count: number,
  current: string,
  ladder: PlanLadderStep[] = LAUNCH_PLAN_LADDER,
): EntitlementDecision {
  const limit = limits[field];
  if (count <= limit) return { ok: true };
  const feature = field === "specialtiesMax" ? "card.specialties.max" : "card.social_links.max";
  const step = upgradeStep(ladder, current, (next) => next[field] >= count);
  return { ok: false, feature, limit, upgradePlanCode: step?.code ?? null, upgradePlanLabel: step?.label ?? null };
}

export type CardChromeTier = "starter" | "plus" | "pro";

export type CardChrome = {
  /** Visual tier from theme entitlement (UI-IC-001–003). */
  tier: CardChromeTier;
  /** True for Pro full themes (legacy alias for dark premium shell). */
  premium: boolean;
  /** Plus or Pro — elevated (non-white) shell. */
  elevated: boolean;
  gold: boolean;
  ctaLabel: string;
  /** True when the card button opens the collaboration invitation (Collaboration CTA and contact allowed). */
  ctaInvite: boolean;
  /** How much Influrios branding the card carries (Platform branding row). */
  branding: EntitlementLimits["platformBranding"];
  showShortlink: boolean;
  showQr: boolean;
  dynamicQr: boolean;
};

/** Visual system derived from entitlements. Gold and QR follow features, not the plan name. */
export function cardChrome(entitlements: EntitlementLimits): CardChrome {
  const tier: CardChromeTier =
    entitlements.themes === "full" ? "pro" : entitlements.themes === "limited" ? "plus" : "starter";
  const premium = tier === "pro";
  const contactOpen = entitlements.contactInquiry !== "none";
  // Collaboration CTA opens the business invitation on the profile; Contact level decides if anyone may reach out.
  const ctaInvite = contactOpen && entitlements.collabCta;
  const ctaLabel = ctaInvite ? "Work With Me →" : contactOpen ? "Contact →" : "View profile →";
  return {
    ctaInvite,
    branding: entitlements.platformBranding,
    tier,
    premium,
    elevated: tier === "plus" || tier === "pro",
    gold: premium,
    ctaLabel,
    showShortlink: entitlements.shortlink,
    showQr: entitlements.standardQr || entitlements.dynamicQr,
    dynamicQr: entitlements.dynamicQr,
  };
}

/** Shell class tokens for Starter / Plus / Pro card chrome (Platform Spec §39). */
export function cardShellClasses(chrome: CardChrome) {
  if (chrome.tier === "pro") {
    return {
      root: "bg-pro text-white ring-1 ring-gold/40",
      panel: "bg-pro",
      muted: "text-white/70",
      mutedSoft: "text-white/50",
      mutedFaint: "text-white/40",
      chip: "bg-white/10 text-lavender",
      panelSoft: "bg-white/5",
      panelBordered: "bg-white/5",
      badge: "bg-gold/20 text-[#F6E7B0]",
      qrRing: "ring-1 ring-gold/50",
      qrMini: "ring-1 ring-gold",
      ctaRing: "ring-1 ring-gold/50",
    };
  }
  if (chrome.tier === "plus") {
    return {
      root: "bg-plus text-white ring-1 ring-blue/40",
      panel: "bg-plus",
      muted: "text-white/75",
      mutedSoft: "text-white/55",
      mutedFaint: "text-white/45",
      chip: "bg-white/15 text-lavender",
      panelSoft: "bg-white/10",
      panelBordered: "bg-white/10",
      badge: "bg-white/20 text-lavender",
      qrRing: "ring-1 ring-white/40",
      qrMini: "ring-1 ring-white/50",
      ctaRing: "ring-1 ring-white/30",
    };
  }
  return {
    root: "bg-white text-indigo ring-1 ring-border",
    panel: "bg-white",
    muted: "text-muted",
    mutedSoft: "text-muted",
    mutedFaint: "text-muted",
    chip: "chip",
    panelSoft: "bg-[#EEF4FF]",
    panelBordered: "border border-border bg-starter-bg",
    badge: "bg-white/95 text-violet",
    qrRing: "ring-1 ring-border",
    qrMini: "border border-border",
    ctaRing: "",
  };
}


/** Who may reach the influencer, from the Contact row: invitations need "limited", direct inquiries need "full". */
export function contactDecision(
  level: EntitlementLimits["contactInquiry"],
  kind: "invitation" | "inquiry",
): { ok: true } | { ok: false; error: string } {
  if (level === "none") return { ok: false, error: "This influencer is not taking contact on Influrios right now." };
  if (kind === "inquiry" && level !== "full") {
    return { ok: false, error: "This influencer takes work through campaign invitations. Invite them to a campaign instead." };
  }
  return { ok: true };
}
