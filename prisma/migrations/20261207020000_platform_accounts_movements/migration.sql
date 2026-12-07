-- Influrios-owned gateway accounts by role, replacing the Stripe-named settings columns.
CREATE TABLE "PlatformGatewayAccount" (
    "id" TEXT NOT NULL,
    "gateway" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PlatformGatewayAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformGatewayAccount_gateway_role_key" ON "PlatformGatewayAccount"("gateway", "role");

INSERT INTO "PlatformGatewayAccount" ("id", "gateway", "role", "externalAccountId", "updatedAt")
SELECT 'pla_stripe_operations', 'stripe', 'OPERATIONS', btrim("operationsStripeAccountId"), CURRENT_TIMESTAMP
FROM "MarketplaceSettings" WHERE "id" = 'default' AND btrim("operationsStripeAccountId") <> '';

INSERT INTO "PlatformGatewayAccount" ("id", "gateway", "role", "externalAccountId", "updatedAt")
SELECT 'pla_stripe_collection', 'stripe', 'COLLECTION', btrim("collectionStripeAccountId"), CURRENT_TIMESTAMP
FROM "MarketplaceSettings" WHERE "id" = 'default' AND btrim("collectionStripeAccountId") <> '';

ALTER TABLE "MarketplaceSettings" DROP COLUMN "operationsStripeAccountId";
ALTER TABLE "MarketplaceSettings" DROP COLUMN "collectionStripeAccountId";

-- Every money movement on a gateway, with its own status.
CREATE TABLE "MoneyMovement" (
    "id" TEXT NOT NULL,
    "gateway" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromRole" TEXT NOT NULL,
    "toRole" TEXT NOT NULL,
    "toAccountId" TEXT NOT NULL DEFAULT '',
    "fundingId" TEXT NOT NULL DEFAULT '',
    "milestoneId" TEXT NOT NULL DEFAULT '',
    "subscriptionRef" TEXT NOT NULL DEFAULT '',
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "idempotencyKey" TEXT NOT NULL,
    "externalRef" TEXT NOT NULL DEFAULT '',
    "failureReason" TEXT NOT NULL DEFAULT '',
    "detailsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "settledAt" TIMESTAMP(3),
    CONSTRAINT "MoneyMovement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MoneyMovement_idempotencyKey_key" ON "MoneyMovement"("idempotencyKey");
CREATE INDEX "MoneyMovement_fundingId_idx" ON "MoneyMovement"("fundingId");
CREATE INDEX "MoneyMovement_kind_status_idx" ON "MoneyMovement"("kind", "status");
CREATE INDEX "MoneyMovement_subscriptionRef_idx" ON "MoneyMovement"("subscriptionRef");

-- Tax details on ledger entries.
ALTER TABLE "LedgerEntry" ADD COLUMN "detailsJson" JSONB;
