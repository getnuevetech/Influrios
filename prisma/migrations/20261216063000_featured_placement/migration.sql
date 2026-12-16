-- Featured placement add-on: settings, placements, and the plan row "Featured days per month" (0 on every influencer plan).
CREATE TABLE "FeaturedPlacementSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "maxSlots" INTEGER NOT NULL DEFAULT 6,
    "showOnDiscover" BOOLEAN NOT NULL DEFAULT true,
    "showOnHome" BOOLEAN NOT NULL DEFAULT true,
    "label" TEXT NOT NULL DEFAULT 'Featured',
    "buyerPlans" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "packages" JSONB NOT NULL DEFAULT '[]',
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeaturedPlacementSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FeaturedPlacement" (
    "id" TEXT NOT NULL,
    "creatorSlug" TEXT NOT NULL,
    "userId" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "packageId" TEXT NOT NULL DEFAULT '',
    "packageName" TEXT NOT NULL DEFAULT '',
    "days" INTEGER NOT NULL,
    "amountCents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "gateway" TEXT NOT NULL DEFAULT '',
    "paymentRef" TEXT NOT NULL DEFAULT '',
    "paymentId" TEXT NOT NULL DEFAULT '',
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "endedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeaturedPlacement_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FeaturedPlacement_status_endsAt_idx" ON "FeaturedPlacement"("status", "endsAt");
CREATE INDEX "FeaturedPlacement_creatorSlug_status_idx" ON "FeaturedPlacement"("creatorSlug", "status");
CREATE INDEX "FeaturedPlacement_userId_createdAt_idx" ON "FeaturedPlacement"("userId", "createdAt");

INSERT INTO "PlanFeatureEntitlement" ("id", "planId", "featureKey", "enabled", "limitInt", "valueText", "createdAt", "updatedAt")
SELECT 'pfe_' || md5(p."id" || 'card.featured_days.monthly'), p."id", 'card.featured_days.monthly', TRUE, 0, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "EntitlementPlan" p
WHERE p."audience" = 'creator'
ON CONFLICT ("planId", "featureKey") DO NOTHING;
