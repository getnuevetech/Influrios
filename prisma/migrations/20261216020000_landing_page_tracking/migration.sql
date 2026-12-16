-- AlterTable
ALTER TABLE "MarketingEvent" ADD COLUMN "landingPageId" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "MarketingTrackedLink" ADD COLUMN "landingPageId" TEXT NOT NULL DEFAULT '';

-- CreateIndex
CREATE INDEX "MarketingEvent_landingPageId_createdAt_idx" ON "MarketingEvent"("landingPageId", "createdAt");
