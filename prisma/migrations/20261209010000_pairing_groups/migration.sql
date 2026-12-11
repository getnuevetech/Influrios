-- Influencer pairing becomes groups of 2 or 3 with an opportunity report.
ALTER TABLE "InfluencerPairing" ADD COLUMN "cSlug" TEXT;
ALTER TABLE "InfluencerPairing" ADD COLUMN "cResponse" TEXT;
ALTER TABLE "InfluencerPairing" ADD COLUMN "groupKey" TEXT;
ALTER TABLE "InfluencerPairing" ADD COLUMN "reportJson" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "InfluencerPairing" ADD COLUMN "expiresAt" TIMESTAMP(3);
UPDATE "InfluencerPairing" SET "groupKey" = "aSlug" || ':' || "bSlug";
ALTER TABLE "InfluencerPairing" ALTER COLUMN "groupKey" SET NOT NULL;
DROP INDEX IF EXISTS "InfluencerPairing_aSlug_bSlug_key";
CREATE UNIQUE INDEX "InfluencerPairing_groupKey_key" ON "InfluencerPairing"("groupKey");
CREATE INDEX "InfluencerPairing_cSlug_idx" ON "InfluencerPairing"("cSlug");
