-- AlterTable
ALTER TABLE "IntakeSettings" ADD COLUMN     "socialConnectEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MarketingCard" ADD COLUMN     "followers" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "socialConnected" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MarketingCardDraft" ADD COLUMN     "followers" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "socialConnected" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "MarketingSocialAttempt" (
    "id" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "guestKeyHash" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL DEFAULT '',
    "platform" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "pkceVerifier" TEXT,
    "specialty" TEXT NOT NULL DEFAULT '',
    "locationCity" TEXT NOT NULL DEFAULT '',
    "locationCountry" TEXT NOT NULL DEFAULT '',
    "displayName" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT '',
    "campaign" TEXT NOT NULL DEFAULT '',
    "medium" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingSocialAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MarketingSocialAttempt_state_key" ON "MarketingSocialAttempt"("state");

-- CreateIndex
CREATE INDEX "MarketingSocialAttempt_createdAt_idx" ON "MarketingSocialAttempt"("createdAt");

