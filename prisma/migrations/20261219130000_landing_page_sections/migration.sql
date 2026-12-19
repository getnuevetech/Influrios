-- Landing pages made in Marketing > Landing pages get their own sections and colour theme.
ALTER TABLE "MarketingLandingPage" ADD COLUMN "sections" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "MarketingLandingPage" ADD COLUMN "theme" TEXT NOT NULL DEFAULT '';
