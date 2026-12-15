-- New influencer plan rows: Wallet pass, Suggested collabs, Paired collaborations, Applications per month.
-- Launch plans get their launch values; any other influencer plan gets the Starter values so nothing it had is cut off.
INSERT INTO "PlanFeatureEntitlement" ("id", "planId", "featureKey", "enabled", "limitInt", "valueText", "createdAt", "updatedAt")
SELECT 'pfe_' || md5(p."id" || v.key), p."id", v.key, v.enabled,
       v.limit_int, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "EntitlementPlan" p
CROSS JOIN LATERAL (
  VALUES
    ('card.wallet_pass.enabled', p."code" IN ('PLUS', 'PRO'), NULL::INTEGER),
    ('collaboration.pairings.max', TRUE, CASE p."code" WHEN 'PLUS' THEN 3 WHEN 'PRO' THEN 5 ELSE 1 END),
    ('collaboration.peer.max', TRUE, CASE p."code" WHEN 'PLUS' THEN 3 WHEN 'PRO' THEN 10 ELSE 1 END),
    ('collaboration.applications.monthly', TRUE, CASE p."code" WHEN 'PLUS' THEN 30 WHEN 'PRO' THEN 100 ELSE 5 END)
) AS v(key, enabled, limit_int)
WHERE p."audience" = 'creator'
ON CONFLICT ("planId", "featureKey") DO NOTHING;
