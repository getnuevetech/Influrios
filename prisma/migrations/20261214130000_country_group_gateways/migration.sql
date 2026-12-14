-- A country group carries one gateway; a country records whether its gateway is its own or its group's.
ALTER TABLE "CorridorCountryGroup" ADD COLUMN "gatewayCode" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CountryActivationCorridor" ADD COLUMN "gatewaySource" TEXT NOT NULL DEFAULT '';
UPDATE "CountryActivationCorridor" SET "gatewaySource" = 'country'
  WHERE "collectionProviderCode" IS NOT NULL AND "collectionProviderCode" <> '';
