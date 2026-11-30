-- Swipe packs and timed Unlimited plans.
-- planExpiresAt: when an Unlimited plan ends (null = never, used for demo accounts).
-- bonusSwipes: extra swipes bought with a Swipe Pack.
ALTER TABLE "User" ADD COLUMN "planExpiresAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "bonusSwipes" INTEGER NOT NULL DEFAULT 0;
