-- Kora checkouts: app amount (USD), local amount and the FX rate used, with the purpose they pay for.
CREATE TABLE "KoraCharge" (
    "reference" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "objectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL DEFAULT '',
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "localCurrency" TEXT NOT NULL,
    "localMinor" INTEGER NOT NULL,
    "minorPerUsd" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "checkoutUrl" TEXT NOT NULL DEFAULT '',
    "koraReference" TEXT NOT NULL DEFAULT '',
    "failureReason" TEXT NOT NULL DEFAULT '',
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "KoraCharge_pkey" PRIMARY KEY ("reference")
);

CREATE INDEX "KoraCharge_purpose_objectId_idx" ON "KoraCharge"("purpose", "objectId");
CREATE INDEX "KoraCharge_status_createdAt_idx" ON "KoraCharge"("status", "createdAt");
CREATE INDEX "KoraCharge_userId_status_idx" ON "KoraCharge"("userId", "status");
