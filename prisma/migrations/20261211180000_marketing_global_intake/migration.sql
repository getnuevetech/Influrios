-- AlterTable
ALTER TABLE "IntakeSettings" ADD COLUMN     "globalIntakeEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "MarketingGlobalConcept" (
    "id" TEXT NOT NULL,
    "guestKeyHash" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL DEFAULT '',
    "accountId" TEXT,
    "homeCountry" TEXT NOT NULL,
    "targetCountries" TEXT[],
    "specialty" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT '',
    "handle" TEXT NOT NULL DEFAULT '',
    "partnerIds" TEXT[],
    "report" JSONB,
    "savedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "campaign" TEXT NOT NULL DEFAULT '',
    "medium" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingGlobalConcept_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketingGlobalConcept_accountId_idx" ON "MarketingGlobalConcept"("accountId");

-- CreateIndex
CREATE INDEX "MarketingGlobalConcept_expiresAt_idx" ON "MarketingGlobalConcept"("expiresAt");

-- CreateIndex
CREATE INDEX "MarketingGlobalConcept_ipHash_createdAt_idx" ON "MarketingGlobalConcept"("ipHash", "createdAt");

-- AddForeignKey
ALTER TABLE "MarketingGlobalConcept" ADD CONSTRAINT "MarketingGlobalConcept_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MarketingAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

