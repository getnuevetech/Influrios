-- The gateway's saved bank account for an influencer, and their own acceptance of the gateway's terms.
ALTER TABLE "PayoutGatewayAccount" ADD COLUMN "beneficiaryId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "PayoutGatewayAccount" ADD COLUMN "termsJson" JSONB;
