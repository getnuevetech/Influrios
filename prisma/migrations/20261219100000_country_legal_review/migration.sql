-- Legal review per country moves from Country deal rules to Admin -> Legal -> Countries.
CREATE TABLE "CountryLegalReview" (
    "countryCode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requiredDocumentKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "effectiveFrom" TIMESTAMP(3),
    "effectiveTo" TIMESTAMP(3),
    "notes" TEXT NOT NULL DEFAULT '',
    "reviewedBy" TEXT NOT NULL DEFAULT '',
    "reviewedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CountryLegalReview_pkey" PRIMARY KEY ("countryCode")
);

-- Keep every country's current review, notes and dates.
INSERT INTO "CountryLegalReview" ("countryCode", "status", "effectiveFrom", "effectiveTo", "notes", "reviewedBy", "reviewedAt", "updatedAt")
SELECT "code",
       CASE WHEN upper("legalReviewStatus") IN ('APPROVED', 'PENDING', 'BLOCKED') THEN upper("legalReviewStatus") ELSE 'PENDING' END,
       "capabilitiesEffectiveFrom", "capabilitiesEffectiveTo", "capabilityNotes", 'moved from Country deal rules', "updatedAt", CURRENT_TIMESTAMP
FROM "CollaborationJurisdiction"
ON CONFLICT ("countryCode") DO NOTHING;

ALTER TABLE "CollaborationJurisdiction" DROP COLUMN "legalReviewStatus",
DROP COLUMN "capabilityNotes",
DROP COLUMN "capabilitiesEffectiveFrom",
DROP COLUMN "capabilitiesEffectiveTo";
