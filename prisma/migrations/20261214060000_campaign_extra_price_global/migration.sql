-- One extra campaign page price for every plan, kept with the other Campaign Pages settings.
ALTER TABLE "CampaignPageSettings" ADD COLUMN "extraPriceCents" INTEGER NOT NULL DEFAULT 0;

-- Carry over a price an admin already set on a plan (the highest one), so extra pages stay on sale.
UPDATE "CampaignPageSettings"
SET "extraPriceCents" = COALESCE((
  SELECT MAX("limitInt") FROM "PlanFeatureEntitlement"
  WHERE "featureKey" IN ('card.campaign_pages.extra_price_cents', 'business.campaign_pages.extra_price_cents')
    AND "limitInt" > 0
), 0);

-- The per-plan price rows are no longer read.
DELETE FROM "PlanFeatureEntitlement"
WHERE "featureKey" IN ('card.campaign_pages.extra_price_cents', 'business.campaign_pages.extra_price_cents');
