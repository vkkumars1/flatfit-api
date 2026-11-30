-- Saved discover filters (city / budget / deal-breaker) per profile.
ALTER TABLE "Profile" ADD COLUMN "filters" JSONB NOT NULL DEFAULT '{}';
