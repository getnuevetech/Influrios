-- The retired sample workspace ("demo-business", Luminous Beauty) was removed earlier,
-- but its sample managed introduction stayed and showed up in Admin → Intelligence.
-- Remove it only while it is still the untouched sample: sample creators, sample brief,
-- workspace gone, and no intro fee taken.
DELETE FROM "ManagedIntro"
WHERE "businessId" = 'demo-business'
  AND "businessName" = 'Luminous Beauty'
  AND "briefTitle" = 'Clean Skincare Launch'
  AND "creatorSlug" IN ('sofia-martinez', 'amara-okonkwo')
  AND "status" <> 'paid'
  AND NOT EXISTS (SELECT 1 FROM "BusinessWorkspace" WHERE "id" = 'demo-business');
