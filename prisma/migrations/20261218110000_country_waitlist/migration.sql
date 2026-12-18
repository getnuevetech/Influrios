-- Visitors from countries Influrios is not in yet, waiting to hear when it launches there.
CREATE TABLE IF NOT EXISTS "CountryWaitlistEntry" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "detectedCountryCode" TEXT NOT NULL DEFAULT '',
    "audience" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "notifiedAt" TIMESTAMP(3),
    CONSTRAINT "CountryWaitlistEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CountryWaitlistEntry_email_countryCode_key" ON "CountryWaitlistEntry"("email", "countryCode");
CREATE INDEX IF NOT EXISTS "CountryWaitlistEntry_countryCode_createdAt_idx" ON "CountryWaitlistEntry"("countryCode", "createdAt");
