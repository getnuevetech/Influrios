-- Changes to an approved page wait for review: the owner's new time zone is kept aside until approval,
-- and every revision remembers the time zone its dates were entered in.
ALTER TABLE "CampaignPage" ADD COLUMN "draftTimeZone" TEXT;
ALTER TABLE "CampaignPageRevision" ADD COLUMN "timeZone" TEXT;
