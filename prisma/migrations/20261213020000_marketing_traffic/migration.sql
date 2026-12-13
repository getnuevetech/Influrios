-- CreateTable
CREATE TABLE "MarketingChannel" (
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "medium" TEXT NOT NULL DEFAULT '',
    "domains" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingChannel_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "MarketingTrackedLink" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "channelKey" TEXT NOT NULL,
    "medium" TEXT NOT NULL DEFAULT '',
    "campaign" TEXT NOT NULL DEFAULT '',
    "label" TEXT NOT NULL DEFAULT '',
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingTrackedLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MarketingTrackedLink_code_key" ON "MarketingTrackedLink"("code");

-- CreateIndex
CREATE INDEX "MarketingTrackedLink_page_channelKey_campaign_idx" ON "MarketingTrackedLink"("page", "channelKey", "campaign");
