-- Search sanctions names by the first three letters of each word, so spelling variants are found.
ALTER TABLE "SanctionsName" ADD COLUMN "keys" TEXT[];
DROP INDEX IF EXISTS "SanctionsName_tokens_idx";
CREATE INDEX "SanctionsName_keys_idx" ON "SanctionsName" USING GIN ("keys");
