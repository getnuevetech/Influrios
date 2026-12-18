-- One-off charges keep the full pricing quote: named extras, the passed-on gateway fee, and the lines the buyer saw.
ALTER TABLE "MentorshipRequest" ADD COLUMN IF NOT EXISTS "extraCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "MentorshipRequest" ADD COLUMN IF NOT EXISTS "feeCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "MentorshipRequest" ADD COLUMN IF NOT EXISTS "priceQuote" JSONB;
ALTER TABLE "CampaignPageCredit" ADD COLUMN IF NOT EXISTS "extraCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CampaignPageCredit" ADD COLUMN IF NOT EXISTS "feeCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CampaignPageCredit" ADD COLUMN IF NOT EXISTS "priceQuote" JSONB;
ALTER TABLE "FeaturedPlacement" ADD COLUMN IF NOT EXISTS "extraCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "FeaturedPlacement" ADD COLUMN IF NOT EXISTS "feeCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "FeaturedPlacement" ADD COLUMN IF NOT EXISTS "priceQuote" JSONB;
