-- "Creator outreach" and "Influencer outreach" are the same campaign. Keep "Influencer outreach".
INSERT INTO "InvitationCampaign" ("id", "name", "active", "createdAt", "updatedAt")
SELECT 'camp_influencer_outreach', 'Influencer outreach', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "InvitationCampaign" WHERE "name" = 'Influencer outreach');

UPDATE "CreatorInvitation"
SET "campaignId" = (SELECT "id" FROM "InvitationCampaign" WHERE "name" = 'Influencer outreach' ORDER BY "createdAt" LIMIT 1)
WHERE "campaignId" IN (SELECT "id" FROM "InvitationCampaign" WHERE "name" = 'Creator outreach');

DELETE FROM "InvitationCampaign" WHERE "name" = 'Creator outreach';
