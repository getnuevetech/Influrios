-- Tax on one-off charges (extra campaign pages, featured placement, paid mentorship), by the buyer's country rate.
ALTER TABLE "MentorshipRequest" ADD COLUMN IF NOT EXISTS "taxCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CampaignPageCredit" ADD COLUMN IF NOT EXISTS "taxCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "FeaturedPlacement" ADD COLUMN IF NOT EXISTS "taxCents" INTEGER NOT NULL DEFAULT 0;
