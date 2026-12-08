-- Sanctions entries: people and companies.
ALTER TABLE "SanctionsEntry" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'person';

-- Brand business verification (KYB).
CREATE TABLE "BusinessVerification" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "legalName" TEXT NOT NULL DEFAULT '',
    "tradingName" TEXT NOT NULL DEFAULT '',
    "registrationNumber" TEXT NOT NULL DEFAULT '',
    "countryCode" TEXT NOT NULL DEFAULT '',
    "addressLine1" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "region" TEXT NOT NULL DEFAULT '',
    "postalCode" TEXT NOT NULL DEFAULT '',
    "website" TEXT NOT NULL DEFAULT '',
    "peopleJson" JSONB NOT NULL DEFAULT '[]',
    "sanctionsStatus" TEXT NOT NULL DEFAULT 'not_screened',
    "sanctionsCheckedAt" TIMESTAMP(3),
    "sanctionsMatchesJson" JSONB,
    "reviewNote" TEXT NOT NULL DEFAULT '',
    "reviewedBy" TEXT NOT NULL DEFAULT '',
    "reviewedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BusinessVerification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BusinessVerification_workspaceId_key" ON "BusinessVerification"("workspaceId");
CREATE INDEX "BusinessVerification_status_idx" ON "BusinessVerification"("status");

CREATE TABLE "BusinessVerificationDocument" (
    "id" TEXT NOT NULL,
    "verificationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "purgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BusinessVerificationDocument_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BusinessVerificationDocument_verificationId_idx" ON "BusinessVerificationDocument"("verificationId");
ALTER TABLE "BusinessVerificationDocument" ADD CONSTRAINT "BusinessVerificationDocument_verificationId_fkey" FOREIGN KEY ("verificationId") REFERENCES "BusinessVerification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MarketplaceSettings" ADD COLUMN "businessVerificationRequired" BOOLEAN NOT NULL DEFAULT true;
