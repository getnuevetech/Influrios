-- Automatic milestone approval had two switches (MarketplaceSettings.autoApprovalEnabled and
-- CollaborationLaunchGate.automaticMilestoneApprovalEnabled) and ran only when both were on.
-- Keep one: MarketplaceSettings.autoApprovalEnabled now carries the combined value it had.
ALTER TABLE "MarketplaceSettings" ALTER COLUMN "autoApprovalEnabled" SET DEFAULT false;
INSERT INTO "MarketplaceSettings" ("id", "autoApprovalEnabled", "updatedAt") VALUES ('default', false, CURRENT_TIMESTAMP) ON CONFLICT ("id") DO NOTHING;
UPDATE "MarketplaceSettings" SET "autoApprovalEnabled" = (
  "autoApprovalEnabled" AND COALESCE((SELECT "automaticMilestoneApprovalEnabled" FROM "CollaborationLaunchGate" WHERE "id" = 'default'), false)
);
