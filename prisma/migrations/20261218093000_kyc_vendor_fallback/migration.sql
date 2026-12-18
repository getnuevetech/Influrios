-- Fallback ID-check vendors (Smile ID first, Didit later) for countries whose gateway cannot check identity.
-- The two submission columns are shared with the Kora payout gate; IF NOT EXISTS keeps either migration safe.
ALTER TABLE "CreatorKycSubmission" ADD COLUMN IF NOT EXISTS "verifiedByProvider" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CreatorKycSubmission" ADD COLUMN IF NOT EXISTS "identityExpiresAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "KycVendorCountry" (
    "countryCode" TEXT NOT NULL,
    "vendor" TEXT NOT NULL,
    "product" TEXT NOT NULL DEFAULT '',
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "KycVendorCountry_pkey" PRIMARY KEY ("countryCode")
);
