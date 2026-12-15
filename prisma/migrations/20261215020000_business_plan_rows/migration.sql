-- New business plan rows: Campaign briefs at once, Requests published per month.
-- Launch plans get their launch values; any other business plan gets the free values.
INSERT INTO "PlanFeatureEntitlement" ("id", "planId", "featureKey", "enabled", "limitInt", "valueText", "createdAt", "updatedAt")
SELECT 'pfe_' || md5(p."id" || v.key), p."id", v.key, TRUE, v.limit_int, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "EntitlementPlan" p
CROSS JOIN LATERAL (
  VALUES
    ('business.briefs.max', CASE p."code" WHEN 'BUSINESS_PRO' THEN 20 WHEN 'AGENCY' THEN 100 ELSE 1 END),
    ('business.openings.monthly', CASE p."code" WHEN 'BUSINESS_PRO' THEN 20 WHEN 'AGENCY' THEN 100 ELSE 1 END)
) AS v(key, limit_int)
WHERE p."audience" = 'business'
ON CONFLICT ("planId", "featureKey") DO NOTHING;
