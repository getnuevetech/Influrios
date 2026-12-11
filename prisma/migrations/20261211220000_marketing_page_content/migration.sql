-- CreateTable
CREATE TABLE "MarketingPageContent" (
    "page" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingPageContent_pkey" PRIMARY KEY ("page")
);

