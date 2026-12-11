-- AlterTable
ALTER TABLE "IntakeSettings" ADD COLUMN     "businessIntakeEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "businessReviewEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "MarketingBusinessDraft" (
    "id" TEXT NOT NULL,
    "guestKeyHash" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL DEFAULT '',
    "accountId" TEXT,
    "website" TEXT NOT NULL,
    "brandName" TEXT NOT NULL,
    "specialty" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "city" TEXT NOT NULL DEFAULT '',
    "goal" TEXT NOT NULL,
    "budgetMin" INTEGER NOT NULL DEFAULT 0,
    "budgetMax" INTEGER NOT NULL DEFAULT 0,
    "timing" TEXT NOT NULL DEFAULT '',
    "brief" JSONB NOT NULL,
    "partnerIds" TEXT[],
    "savedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "campaign" TEXT NOT NULL DEFAULT '',
    "medium" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingBusinessDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingReviewRequest" (
    "id" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "assignedTo" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingReviewRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketingBusinessDraft_accountId_idx" ON "MarketingBusinessDraft"("accountId");

-- CreateIndex
CREATE INDEX "MarketingBusinessDraft_expiresAt_idx" ON "MarketingBusinessDraft"("expiresAt");

-- CreateIndex
CREATE INDEX "MarketingBusinessDraft_ipHash_createdAt_idx" ON "MarketingBusinessDraft"("ipHash", "createdAt");

-- CreateIndex
CREATE INDEX "MarketingReviewRequest_status_createdAt_idx" ON "MarketingReviewRequest"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingReviewRequest_draftId_accountId_key" ON "MarketingReviewRequest"("draftId", "accountId");

-- AddForeignKey
ALTER TABLE "MarketingBusinessDraft" ADD CONSTRAINT "MarketingBusinessDraft_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MarketingAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingReviewRequest" ADD CONSTRAINT "MarketingReviewRequest_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "MarketingBusinessDraft"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingReviewRequest" ADD CONSTRAINT "MarketingReviewRequest_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MarketingAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

