-- AlterTable
ALTER TABLE "IntakeSettings" ADD COLUMN     "influencerIntakeEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "MarketingInfluencerIntake" (
    "id" TEXT NOT NULL,
    "guestKeyHash" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL DEFAULT '',
    "accountId" TEXT,
    "platform" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "specialty" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "city" TEXT NOT NULL DEFAULT '',
    "partnerIds" TEXT[],
    "report" JSONB,
    "savedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "campaign" TEXT NOT NULL DEFAULT '',
    "medium" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingInfluencerIntake_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketingInfluencerIntake_accountId_idx" ON "MarketingInfluencerIntake"("accountId");

-- CreateIndex
CREATE INDEX "MarketingInfluencerIntake_expiresAt_idx" ON "MarketingInfluencerIntake"("expiresAt");

-- CreateIndex
CREATE INDEX "MarketingInfluencerIntake_ipHash_createdAt_idx" ON "MarketingInfluencerIntake"("ipHash", "createdAt");

-- AddForeignKey
ALTER TABLE "MarketingInfluencerIntake" ADD CONSTRAINT "MarketingInfluencerIntake_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MarketingAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

