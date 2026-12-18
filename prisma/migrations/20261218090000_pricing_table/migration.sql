-- Pricing table: country prices per product, gateway transaction fee rates, and the two extra charges.
CREATE TABLE "PriceElementSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "extra1Enabled" BOOLEAN NOT NULL DEFAULT false,
    "extra1Name" TEXT NOT NULL DEFAULT '',
    "extra1Account" TEXT NOT NULL DEFAULT 'OPERATIONS',
    "extra2Enabled" BOOLEAN NOT NULL DEFAULT false,
    "extra2Name" TEXT NOT NULL DEFAULT '',
    "extra2Account" TEXT NOT NULL DEFAULT 'OPERATIONS',
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PriceElementSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GatewayFeeRate" (
    "gateway" TEXT NOT NULL,
    "percentBps" INTEGER NOT NULL DEFAULT 0,
    "fixedCents" INTEGER NOT NULL DEFAULT 0,
    "internationalBps" INTEGER NOT NULL DEFAULT 0,
    "conversionBps" INTEGER NOT NULL DEFAULT 0,
    "payoutCents" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GatewayFeeRate_pkey" PRIMARY KEY ("gateway")
);

CREATE TABLE "CountryPrice" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "productKey" TEXT NOT NULL,
    "period" TEXT NOT NULL DEFAULT 'once',
    "basePriceCents" INTEGER,
    "extra1Method" TEXT NOT NULL DEFAULT 'off',
    "extra1Value" INTEGER NOT NULL DEFAULT 0,
    "extra2Method" TEXT NOT NULL DEFAULT 'off',
    "extra2Value" INTEGER NOT NULL DEFAULT 0,
    "showFee" BOOLEAN NOT NULL DEFAULT false,
    "showExtra1" BOOLEAN NOT NULL DEFAULT true,
    "showExtra2" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CountryPrice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CountryPrice_countryCode_productKey_period_key" ON "CountryPrice"("countryCode", "productKey", "period");
CREATE INDEX "CountryPrice_productKey_idx" ON "CountryPrice"("productKey");

-- Paid mentorship's price was a $49 constant in code; it now lives in the default pricing row.
INSERT INTO "CountryPrice" ("id", "countryCode", "productKey", "period", "basePriceCents", "updatedBy", "updatedAt")
VALUES ('price_default_mentorship', '*', 'mentorship', 'once', 4900, 'migration', CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
