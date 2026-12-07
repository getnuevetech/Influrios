-- KYC type now follows each country's payment gateway; it is no longer picked by hand.
ALTER TABLE "CountryActivationCorridor" DROP COLUMN "kycModel";
ALTER TABLE "CorridorCountryGroup" DROP COLUMN "kycModel";
-- One global KYC gateway is replaced by the country's own gateway.
DROP TABLE "KycSettings";
