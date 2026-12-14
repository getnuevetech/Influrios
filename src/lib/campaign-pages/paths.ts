export type CampaignAudience = "creator" | "business";

/** Where Campaign Pages live in each account. /business/campaigns is the existing campaign briefs area. */
export function campaignBasePath(audience: CampaignAudience): string {
  return audience === "business" ? "/business/campaign-pages" : "/creator/campaign-pages";
}

/** The public address a page will have once published (PR 5). */
export function campaignPublicPath(code: string): string {
  return `/p/${code}`;
}

export function campaignShortLabel(code: string): string {
  return `INFLR.me/p/${code}`;
}
