-- Boosts: boost packs as payment products, and a counter for bought boosts.
ALTER TYPE "Plan" ADD VALUE IF NOT EXISTS 'BOOSTS_2';
ALTER TYPE "Plan" ADD VALUE IF NOT EXISTS 'BOOSTS_4';
ALTER TYPE "Plan" ADD VALUE IF NOT EXISTS 'BOOSTS_8';
ALTER TABLE "User" ADD COLUMN "bonusBoosts" INTEGER NOT NULL DEFAULT 0;
