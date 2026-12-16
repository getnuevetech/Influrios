-- AlterTable
ALTER TABLE "MarketingLandingPage" ADD COLUMN "aiFields" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "MarketingLandingImage" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "slot" INTEGER NOT NULL,
    "prompt" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "path" TEXT NOT NULL DEFAULT '',
    "error" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingLandingImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketingLandingImage_pageId_status_idx" ON "MarketingLandingImage"("pageId", "status");
