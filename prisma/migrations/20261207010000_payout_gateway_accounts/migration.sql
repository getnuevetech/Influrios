-- Influencer gateway accounts move out of gateway-named columns into one row per gateway.
CREATE TABLE "PayoutGatewayAccount" (
    "id" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "gateway" TEXT NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "accountType" TEXT NOT NULL DEFAULT 'connected',
    "status" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PayoutGatewayAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PayoutGatewayAccount_creatorId_gateway_key" ON "PayoutGatewayAccount"("creatorId", "gateway");
CREATE INDEX "PayoutGatewayAccount_gateway_externalAccountId_idx" ON "PayoutGatewayAccount"("gateway", "externalAccountId");

ALTER TABLE "PayoutGatewayAccount" ADD CONSTRAINT "PayoutGatewayAccount_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "Creator"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Stripe accounts: the payout profile's primary status mirrored Stripe's verification.
INSERT INTO "PayoutGatewayAccount" ("id", "creatorId", "gateway", "externalAccountId", "accountType", "status", "verifiedAt", "updatedAt")
SELECT 'pga_s_' || "id", "creatorId", 'stripe', btrim("stripeConnectAccountId"), 'connected', "primaryStatus",
       CASE WHEN "primaryStatus" = 'VERIFIED' THEN "updatedAt" ELSE NULL END, CURRENT_TIMESTAMP
FROM "InfluencerPayoutProfile"
WHERE "stripeConnectAccountId" IS NOT NULL AND btrim("stripeConnectAccountId") <> '';

-- The connected-account provider rail was Airwallex.
INSERT INTO "PayoutGatewayAccount" ("id", "creatorId", "gateway", "externalAccountId", "accountType", "status", "verifiedAt", "updatedAt")
SELECT 'pga_a_' || "id", "creatorId", 'airwallex', btrim("providerConnectedAccountId"), 'connected', "primaryStatus",
       CASE WHEN "primaryStatus" = 'VERIFIED' THEN "updatedAt" ELSE NULL END, CURRENT_TIMESTAMP
FROM "InfluencerPayoutProfile"
WHERE "providerConnectedAccountId" IS NOT NULL AND btrim("providerConnectedAccountId") <> '';

ALTER TABLE "InfluencerPayoutProfile" DROP COLUMN "stripeConnectAccountId";
ALTER TABLE "InfluencerPayoutProfile" DROP COLUMN "providerConnectedAccountId";
