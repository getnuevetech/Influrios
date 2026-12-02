-- Admin review fixes for stored settings.

-- Guest prompt: the site says influencers, not creators (only if the text was never edited).
UPDATE "GuestUsagePolicy"
SET "softCopy" = 'You are browsing as a guest. Create a free account to keep viewing influencers.'
WHERE "softCopy" = 'You are browsing as a guest. Create a free account to keep viewing creators.';

-- Short links never redirect to a raw IP address.
UPDATE "ShortLinkSettings"
SET "allowedHosts" = array_to_string(
  ARRAY(
    SELECT h FROM unnest(regexp_split_to_array("allowedHosts", '[[:space:],]+')) AS h
    WHERE h <> '' AND h !~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'
  ),
  E'\n'
);

-- Old SMTP test sends from October that failed on a mistyped host.
DELETE FROM "Job"
WHERE "kind" = 'mail_test' AND "status" = 'failed' AND "createdAt" < TIMESTAMP '2026-11-01';

-- Two AI features are not connected to any page yet; keep them off until they are.
UPDATE "AiFunctionRoute" SET "enabled" = false
WHERE "functionKey" IN ('business_creator_match', 'profile_draft_extraction');
