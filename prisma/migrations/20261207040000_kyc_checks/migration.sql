-- AlterTable
ALTER TABLE "CreatorKycDocument" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "encrypted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "purgedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "CreatorKycSubmission" ADD COLUMN     "dateOfBirth" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "legalName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "rejectionReason" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedBy" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "sanctionsCheckedAt" TIMESTAMP(3),
ADD COLUMN     "sanctionsMatchesJson" JSONB,
ADD COLUMN     "sanctionsStatus" TEXT NOT NULL DEFAULT 'not_screened';

-- AlterTable
ALTER TABLE "KycDocumentRequirement" ADD COLUMN     "countryCodes" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "requiresExpiry" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MarketplaceSettings" ADD COLUMN     "kycDocumentRetentionDays" INTEGER NOT NULL DEFAULT 90;

-- AlterTable
ALTER TABLE "PayoutGatewayAccount" ADD COLUMN     "holderName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "nameCheck" TEXT NOT NULL DEFAULT 'unchecked';

-- CreateTable
CREATE TABLE "KycOverride" (
    "id" TEXT NOT NULL,
    "creatorSlug" TEXT NOT NULL,
    "check" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedBy" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "KycOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SanctionsEntry" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "primaryName" TEXT NOT NULL,
    "dobs" TEXT[],
    "countries" TEXT[],
    "programme" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SanctionsEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SanctionsName" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "tokens" TEXT[],

    CONSTRAINT "SanctionsName_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SanctionsListRefresh" (
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "entryCount" INTEGER NOT NULL DEFAULT 0,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "lastOkAt" TIMESTAMP(3),
    "error" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "SanctionsListRefresh_pkey" PRIMARY KEY ("source")
);

-- CreateIndex
CREATE INDEX "KycOverride_creatorSlug_check_idx" ON "KycOverride"("creatorSlug", "check");

-- CreateIndex
CREATE UNIQUE INDEX "SanctionsEntry_source_sourceId_key" ON "SanctionsEntry"("source", "sourceId");

-- CreateIndex
CREATE INDEX "SanctionsName_tokens_idx" ON "SanctionsName" USING GIN ("tokens");

-- CreateIndex
CREATE INDEX "SanctionsName_entryId_idx" ON "SanctionsName"("entryId");

-- AddForeignKey
ALTER TABLE "SanctionsName" ADD CONSTRAINT "SanctionsName_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "SanctionsEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
