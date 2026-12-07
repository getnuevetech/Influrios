-- Daily gateway wallet reconciliation.
CREATE TABLE "GatewayReconciliation" (
    "id" TEXT NOT NULL,
    "gateway" TEXT NOT NULL,
    "day" TIMESTAMP(3) NOT NULL,
    "wallet" TEXT NOT NULL,
    "accountId" TEXT NOT NULL DEFAULT '',
    "entries" INTEGER NOT NULL DEFAULT 0,
    "matched" INTEGER NOT NULL DEFAULT 0,
    "feesJson" JSONB,
    "status" TEXT NOT NULL,
    "error" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GatewayReconciliation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GatewayReconciliation_gateway_day_wallet_key" ON "GatewayReconciliation"("gateway", "day", "wallet");
CREATE INDEX "GatewayReconciliation_status_idx" ON "GatewayReconciliation"("status");

CREATE TABLE "GatewayReconciliationItem" (
    "id" TEXT NOT NULL,
    "reconciliationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reference" TEXT NOT NULL DEFAULT '',
    "amountCents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "explainedBy" TEXT NOT NULL DEFAULT '',
    "explainedAt" TIMESTAMP(3),
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GatewayReconciliationItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GatewayReconciliationItem_reconciliationId_idx" ON "GatewayReconciliationItem"("reconciliationId");
ALTER TABLE "GatewayReconciliationItem" ADD CONSTRAINT "GatewayReconciliationItem_reconciliationId_fkey" FOREIGN KEY ("reconciliationId") REFERENCES "GatewayReconciliation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
