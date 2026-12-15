-- AlterTable
ALTER TABLE "CampaignPageSettings" ADD COLUMN "messages" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "WordingText" (
    "key" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WordingText_pkey" PRIMARY KEY ("key")
);
