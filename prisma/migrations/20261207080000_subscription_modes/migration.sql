-- Subscription billing modes (gateway subscription service or pay link) and gateway-neutral records.
ALTER TABLE "SubscriptionState" ADD COLUMN "billingMode" TEXT NOT NULL DEFAULT '';
ALTER TABLE "SubscriptionState" ADD COLUMN "amountCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SubscriptionState" ADD COLUMN "taxCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SubscriptionState" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD';

CREATE TABLE "SubscriptionCharge" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "userId" TEXT NOT NULL,
    "creatorSlug" TEXT NOT NULL DEFAULT '',
    "gateway" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "billingInterval" TEXT NOT NULL DEFAULT 'month',
    "amountCents" INTEGER NOT NULL,
    "taxCents" INTEGER NOT NULL DEFAULT 0,
    "baseCents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" TEXT NOT NULL DEFAULT 'open',
    "checkoutRef" TEXT NOT NULL DEFAULT '',
    "url" TEXT NOT NULL DEFAULT '',
    "paymentId" TEXT NOT NULL DEFAULT '',
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "discountCode" TEXT NOT NULL DEFAULT '',
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SubscriptionCharge_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SubscriptionCharge_subscriptionId_kind_periodStart_key" ON "SubscriptionCharge"("subscriptionId", "kind", "periodStart");
CREATE INDEX "SubscriptionCharge_userId_idx" ON "SubscriptionCharge"("userId");
CREATE INDEX "SubscriptionCharge_status_idx" ON "SubscriptionCharge"("status");
ALTER TABLE "SubscriptionCharge" ADD CONSTRAINT "SubscriptionCharge_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "SubscriptionState"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "GatewayPlanPrice" (
    "id" TEXT NOT NULL,
    "gateway" TEXT NOT NULL,
    "planCode" TEXT NOT NULL,
    "billingInterval" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "productId" TEXT NOT NULL DEFAULT '',
    "priceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GatewayPlanPrice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GatewayPlanPrice_gateway_planCode_billingInterval_currency__key" ON "GatewayPlanPrice"("gateway", "planCode", "billingInterval", "currency", "amountCents");

CREATE TABLE "GatewayCustomer" (
    "id" TEXT NOT NULL,
    "gateway" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GatewayCustomer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GatewayCustomer_gateway_userId_key" ON "GatewayCustomer"("gateway", "userId");
