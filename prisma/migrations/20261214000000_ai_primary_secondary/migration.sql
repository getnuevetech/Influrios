-- AlterTable
ALTER TABLE "AiFunctionRoute" ADD COLUMN     "maxTokens" INTEGER NOT NULL DEFAULT 400,
ADD COLUMN     "primaryModel" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "secondaryModel" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "secondaryProviderId" TEXT,
ADD COLUMN     "timeoutMs" INTEGER NOT NULL DEFAULT 8000;

-- CreateTable
CREATE TABLE "AiCallLog" (
    "id" TEXT NOT NULL,
    "functionKey" TEXT NOT NULL,
    "providerId" TEXT NOT NULL DEFAULT '',
    "providerCode" TEXT NOT NULL DEFAULT '',
    "model" TEXT NOT NULL DEFAULT '',
    "role" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "takeover" BOOLEAN NOT NULL DEFAULT false,
    "secondOption" BOOLEAN NOT NULL DEFAULT false,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCallLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiCallLog_functionKey_createdAt_idx" ON "AiCallLog"("functionKey", "createdAt");

-- CreateIndex
CREATE INDEX "AiCallLog_providerId_role_outcome_createdAt_idx" ON "AiCallLog"("providerId", "role", "outcome", "createdAt");

-- CreateIndex
CREATE INDEX "AiCallLog_createdAt_idx" ON "AiCallLog"("createdAt");

-- AddForeignKey
ALTER TABLE "AiFunctionRoute" ADD CONSTRAINT "AiFunctionRoute_secondaryProviderId_fkey" FOREIGN KEY ("secondaryProviderId") REFERENCES "IntegrationProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;

