-- Unpublished edits of a live landing page's sections, previewed by admins until published.
ALTER TABLE "MarketingLandingPage" ADD COLUMN "draftSections" JSONB;
ALTER TABLE "MarketingLandingPage" ADD COLUMN "draftTheme" TEXT NOT NULL DEFAULT '';
