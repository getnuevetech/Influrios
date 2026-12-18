-- Launch countries: each country is live, soon (sign up, no payments yet) or off (waitlist only).
ALTER TABLE "Country" ADD COLUMN IF NOT EXISTS "launchStatus" TEXT NOT NULL DEFAULT 'off';

-- Launch list (18 Dec 2026). Live on Stripe: US, Canada, Mexico, UK, France.
-- Coming soon until their gateway is ready: Kora (Nigeria, Ghana, Kenya, South Africa),
-- Airwallex with Smile ID (Cameroon, Morocco), Egypt (route open). Every other country stays off.
-- Admin changes these on Payment settings > Country routes > Launch countries.
INSERT INTO "Country" ("code", "name", "enabled", "currency", "locale", "launchStatus") VALUES
  ('US', 'United States', true, 'USD', 'en', 'live'),
  ('CA', 'Canada', true, 'CAD', 'en', 'live'),
  ('MX', 'Mexico', true, 'MXN', 'en', 'live'),
  ('GB', 'United Kingdom', true, 'GBP', 'en', 'live'),
  ('FR', 'France', true, 'EUR', 'en', 'live'),
  ('NG', 'Nigeria', true, 'NGN', 'en', 'soon'),
  ('GH', 'Ghana', true, 'GHS', 'en', 'soon'),
  ('KE', 'Kenya', true, 'KES', 'en', 'soon'),
  ('ZA', 'South Africa', true, 'ZAR', 'en', 'soon'),
  ('CM', 'Cameroon', true, 'XAF', 'en', 'soon'),
  ('MA', 'Morocco', true, 'MAD', 'en', 'soon'),
  ('EG', 'Egypt', true, 'EGP', 'en', 'soon')
ON CONFLICT ("code") DO UPDATE SET "launchStatus" = EXCLUDED."launchStatus";
