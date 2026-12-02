-- Public copy that promised more than the product does today (Admin review B2, CL1).
-- Each phrase is replaced only where the stored text still matches the original wording.
UPDATE "CmsSection" SET "payload" = replace("payload"::text, 'Exclusive collaboration opportunities with leading global brands.', 'Collaboration opportunities from businesses looking for influencers like you.')::jsonb
WHERE "payload"::text LIKE '%leading global brands%';

UPDATE "CmsSection" SET "payload" = replace("payload"::text, 'Partner with Innovative Brands That Value Influencers.', 'Partner with Brands That Value Influencers.')::jsonb
WHERE "payload"::text LIKE '%Partner with Innovative Brands That Value Influencers.%';

UPDATE "CmsSection" SET "payload" = replace("payload"::text, 'Partner with Innovative Brands That Value Creators.', 'Partner with Brands That Value Influencers.')::jsonb
WHERE "payload"::text LIKE '%Partner with Innovative Brands That Value Creators.%';

UPDATE "CmsSection" SET "payload" = replace("payload"::text, '"Join as a Creator"', '"Join as an Influencer"')::jsonb
WHERE "payload"::text LIKE '%"Join as a Creator"%';

UPDATE "CmsSection" SET "payload" = replace("payload"::text, 'get AI-powered suggestions,', 'get influencer suggestions,')::jsonb
WHERE "payload"::text LIKE '%get AI-powered suggestions,%';

UPDATE "CmsSection" SET "payload" = replace("payload"::text, 'get AI-powered influencer recommendations matched to your brief.', 'get influencer suggestions matched to your brief.')::jsonb
WHERE "payload"::text LIKE '%AI-powered influencer recommendations%';

UPDATE "CmsSection" SET "payload" = replace("payload"::text, 'Post a request or get AI suggestions.', 'Post a request or get influencer suggestions.')::jsonb
WHERE "payload"::text LIKE '%Post a request or get AI suggestions.%';

-- Agency is not offered right now, so its FAQ answers come off the public FAQ (they stay editable).
UPDATE "FaqEntry" SET "published" = false WHERE "audience" = 'agency' AND "published" = true;
