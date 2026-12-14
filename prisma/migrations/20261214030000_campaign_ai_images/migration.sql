-- AlterTable
ALTER TABLE "CampaignPageAsset" ADD COLUMN     "error" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ready';

