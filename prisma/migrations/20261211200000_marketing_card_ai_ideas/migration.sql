-- AlterTable
ALTER TABLE "IntakeSettings" ADD COLUMN     "cardAiIdeasEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MarketingCard" ADD COLUMN     "ideasReport" JSONB;

-- AlterTable
ALTER TABLE "MarketingCardDraft" ADD COLUMN     "ideasReport" JSONB;

