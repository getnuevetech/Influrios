-- CreateTable
CREATE TABLE "InfluencerPairing" (
    "id" TEXT NOT NULL,
    "aSlug" TEXT NOT NULL,
    "bSlug" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "breakdownJson" JSONB NOT NULL DEFAULT '{}',
    "reasonsJson" JSONB NOT NULL DEFAULT '[]',
    "explanation" TEXT NOT NULL DEFAULT '',
    "explanationSource" TEXT NOT NULL DEFAULT 'rules',
    "status" TEXT NOT NULL DEFAULT 'suggested',
    "aResponse" TEXT,
    "bResponse" TEXT,
    "notifiedAt" TIMESTAMP(3),
    "connectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InfluencerPairing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InfluencerPairing_status_score_idx" ON "InfluencerPairing"("status", "score");

-- CreateIndex
CREATE INDEX "InfluencerPairing_aSlug_idx" ON "InfluencerPairing"("aSlug");

-- CreateIndex
CREATE INDEX "InfluencerPairing_bSlug_idx" ON "InfluencerPairing"("bSlug");

-- CreateIndex
CREATE UNIQUE INDEX "InfluencerPairing_aSlug_bSlug_key" ON "InfluencerPairing"("aSlug", "bSlug");

