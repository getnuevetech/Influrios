-- Country routes is the only place that picks a country's gateway, and deals are always funded in full,
-- so the per-country approved-provider list and full-prefunding switch go.
ALTER TABLE "CollaborationJurisdiction" DROP COLUMN IF EXISTS "approvedProviderIds";
ALTER TABLE "CollaborationJurisdiction" DROP COLUMN IF EXISTS "fullPrefundingEnabled";

-- Revenue shares are scrapped: an influencer's money is never split with the platform beyond the fee rules.
DROP TABLE IF EXISTS "RevenueParty";
ALTER TABLE "MarketplaceSettings" DROP COLUMN IF EXISTS "sharesSeeded";
